import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parseClaudeCode } from "../lib/trace/claude-code";
import { Redactor } from "../lib/trace/redact";
import type { RunPayload } from "../lib/trace/types";

const HELP = `Import Claude Code sessions into Black Box.

  npm run import -- [files or folders...] [options]

With no paths, imports your most recent sessions from ~/.claude/projects.
Secrets are stripped on this machine before anything is sent.

  --latest <n>       How many recent sessions to import (default 10)
  --project <text>   Only sessions whose project folder contains this text
  --redact <text>    Also strip this text. Repeat for several.
  --dry-run          Show what would be sent, and send nothing
  --out <file>       With --dry-run, write the exact payloads to a file
  --labels <file>    Attach eval labels from a JSON file, keyed by session id
  --sample           Mark the runs as made-up sample data
`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      latest: { type: "string", default: "10" },
      project: { type: "string" },
      redact: { type: "string", multiple: true, default: [] },
      "dry-run": { type: "boolean", default: false },
      out: { type: "string" },
      labels: { type: "string" },
      sample: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });
  if (values.help) return console.log(HELP);
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");

  const latest = Number(values.latest);
  if (!Number.isInteger(latest) || latest < 1) throw new Error("--latest must be a whole number above zero.");
  if (values.out && !values["dry-run"]) throw new Error("--out only works with --dry-run.");

  const baseUrl = new URL(process.env.BLACKBOX_URL || "http://127.0.0.1:3000");
  const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(baseUrl.hostname);
  if (baseUrl.protocol !== "https:" && !isLocal) throw new Error("BLACKBOX_URL must use https unless it is on this machine.");

  const files = positionals.length ? await expandPaths(positionals) : await findSessions(latest, values.project);
  if (!files.length) return console.log("No sessions found.");

  const labels = values.labels ? (JSON.parse(await readFile(values.labels, "utf8")) as Record<string, RunPayload["expected"]>) : {};
  const payloads: unknown[] = [];
  let failures = 0;
  for (const file of files) {
    const redactor = new Redactor(values.redact);
    const { payload, skippedLines } = parseClaudeCode(await readSession(file), redactor, values.sample);
    if (!payload) {
      console.log(`-  ${file}: no conversation in it, skipped`);
      continue;
    }
    payload.expected = labels[payload.externalId];
    const removed = Object.entries(redactor.counts).map(([label, count]) => `${count} ${label}`).join(", ") || "nothing";
    console.log(`\n${payload.title}\n   ${payload.steps.length} steps. Stripped: ${removed}.`);
    if (skippedLines) console.log(`   ${skippedLines} unreadable lines skipped.`);
    if (values["dry-run"]) {
      payloads.push(payload);
      continue;
    }
    const response = await fetch(new URL("/api/ingest", baseUrl), {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        ...(process.env.OWNER_TOKEN && { authorization: `Bearer ${process.env.OWNER_TOKEN}` }),
      },
      body: JSON.stringify(payload),
    }).catch((error: Error) => {
      throw new Error(`Could not reach ${baseUrl.origin}. Is the app running? (${error.message})`);
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; needsReview?: boolean; removed?: number; error?: string };
    if (!response.ok) {
      failures++;
      console.log(`   Not imported: ${body.error ?? `server answered ${response.status}`}`);
      continue;
    }
    console.log(`   ${body.needsReview ? "Needs review: " : "Imported: "}${new URL(`/runs/${body.id}`, baseUrl)}`);
    if (body.removed) console.log(`   Earlier steps changed. Investigations and forks removed: ${body.removed}.`);
  }

  if (values["dry-run"]) {
    if (values.out) await writeFile(values.out, JSON.stringify(payloads, null, 2), { mode: 0o600 });
    console.log(`\nDry run. Nothing was sent.${values.out ? ` Payloads written to ${values.out}.` : ""}`);
  }
  if (failures) process.exitCode = 1;
}

async function expandPaths(paths: string[]): Promise<string[]> {
  const files = await Promise.all(
    paths.map(async (path) => {
      const full = resolve(path);
      if (!(await stat(full)).isDirectory()) return [full];
      return (await readdir(full)).filter((name) => name.endsWith(".jsonl")).map((name) => join(full, name));
    }),
  );
  return files.flat();
}

async function findSessions(latest: number, project?: string): Promise<string[]> {
  const root = join(homedir(), ".claude", "projects");
  if (!existsSync(root)) return [];
  const folders = (await readdir(root, { withFileTypes: true })).filter(
    (entry) => entry.isDirectory() && (!project || entry.name.toLowerCase().includes(project.toLowerCase())),
  );
  const sessions = await Promise.all(
    folders.map(async (folder) => {
      const names = (await readdir(join(root, folder.name))).filter((name) => name.endsWith(".jsonl") && !name.startsWith("agent-"));
      return Promise.all(
        names.map(async (name) => {
          const path = join(root, folder.name, name);
          return { path, modified: (await stat(path)).mtimeMs };
        }),
      );
    }),
  );
  return sessions
    .flat()
    .sort((a, b) => b.modified - a.modified)
    .slice(0, latest)
    .map(({ path }) => path);
}

/** Subagent transcripts sit beside the session, in <session>/subagents. */
async function readSession(file: string): Promise<string[]> {
  const subagents = join(file.replace(/\.jsonl$/, ""), "subagents");
  const names = existsSync(subagents) ? (await readdir(subagents)).filter((name) => name.endsWith(".jsonl")) : [];
  return Promise.all([file, ...names.map((name) => join(subagents, name))].map((path) => readFile(path, "utf8")));
}

main().catch((error: Error) => {
  console.error(error.message);
  process.exitCode = 1;
});
