import { basename } from "node:path";
import { contextSize, estimateCost, type TokenUsage } from "./pricing";
import type { Redactor } from "./redact";
import { MAX_TEXT, type RunPayload, type Step } from "./types";

interface Block {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

interface Row {
  type?: string;
  uuid?: string;
  timestamp?: string;
  sessionId?: string;
  cwd?: string;
  agentId?: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  isCompactSummary?: boolean;
  isApiErrorMessage?: boolean;
  toolDenialKind?: string;
  aiTitle?: string;
  message?: { id?: string; model?: string; content?: string | Block[]; usage?: TokenUsage };
}

const INTERRUPTED = "[Request interrupted by user";
const HARNESS_TEXT = /^\s*<(?:command-name|command-message|local-command|task-notification|system-reminder|wake|bash-input|bash-stdout)/;

export interface ParseResult {
  payload: RunPayload | null;
  skippedLines: number;
}

/**
 * Converts Claude Code transcript files (the session, then any subagent files) into one run.
 *
 * Claude Code writes one row per content block and repeats the whole message's usage on each,
 * so usage is attached to the first block of a message only.
 */
export function parseClaudeCode(files: string[], redactor: Redactor, isSample = false): ParseResult {
  const { rows, skippedLines } = readRows(files);
  const steps: Step[] = [];
  const toolSteps = new Map<string, Step>();
  const lastUsage = new Map<string, TokenUsage>();
  const pricedMessages = new Set<string>();
  let unpricedMessages = 0;
  let title = "";
  let project: string | null = null;

  for (const { message } of rows) {
    if (message?.id && message.usage) lastUsage.set(message.id, message.usage);
  }

  const clean = (text: string) => truncate(redactor.text(text));

  for (const row of rows) {
    if (row.type === "ai-title" && row.aiTitle) title = row.aiTitle;
    if (!row.message || !row.timestamp || Number.isNaN(Date.parse(row.timestamp))) continue;
    if (!project && row.cwd) project = basename(row.cwd.replaceAll("\\", "/"));

    const startedAt = new Date(row.timestamp).toISOString();
    const add = (step: Partial<Step> & Pick<Step, "kind">): Step => {
      const full: Step = {
        status: "ok",
        agentId: row.agentId ?? (row.isSidechain ? "subagent" : null),
        toolName: null,
        input: null,
        text: "",
        startedAt,
        durationMs: null,
        model: null,
        contextTokens: null,
        outputTokens: null,
        costUsd: null,
        ...step,
      };
      steps.push(full);
      return full;
    };
    const blocks: Block[] =
      typeof row.message.content === "string" ? [{ type: "text", text: row.message.content }] : (row.message.content ?? []);

    if (row.type === "user") {
      for (const block of blocks) {
        if (block.type === "tool_result") {
          const step = toolSteps.get(block.tool_use_id ?? "");
          if (!step) continue;
          step.text = clean(resultText(block.content));
          step.status = row.toolDenialKind ? "denied" : block.is_error ? "error" : "ok";
          step.durationMs = Math.max(0, Date.parse(startedAt) - Date.parse(step.startedAt));
        } else if (block.type === "text" && block.text) {
          const fromHarness =
            row.isMeta || row.isCompactSummary || block.text.startsWith(INTERRUPTED) || HARNESS_TEXT.test(block.text);
          add({ kind: fromHarness ? "system" : "user", text: clean(block.text) });
        } else if (block.type === "image" || block.type === "document") {
          add({ kind: "user", text: `[${block.type} not recorded]` });
        }
      }
      continue;
    }

    if (row.type !== "assistant") continue;
    const { id, model } = row.message;
    for (const block of blocks) {
      let step: Step | undefined;
      if (block.type === "tool_use") {
        step = add({
          kind: "tool",
          status: "no_result",
          toolName: block.name ?? "unknown",
          input: truncate(JSON.stringify(redactor.value(block.input ?? {}), null, 2)),
        });
        if (block.id) toolSteps.set(block.id, step);
      } else if (block.type === "text" && block.text?.trim()) {
        step = add({ kind: "assistant", status: row.isApiErrorMessage ? "error" : "ok", text: clean(block.text) });
      } else if (block.type === "thinking" && block.thinking?.trim()) {
        step = add({ kind: "thinking", text: clean(block.thinking) });
      }
      if (!step || !model || model === "<synthetic>") continue;
      step.model = model;
      const usage = id && !pricedMessages.has(id) ? lastUsage.get(id) : undefined;
      if (!id || !usage) continue;
      pricedMessages.add(id);
      step.contextTokens = contextSize(usage);
      step.outputTokens = usage.output_tokens ?? 0;
      step.costUsd = estimateCost(model, usage);
      if (step.costUsd === null) unpricedMessages++;
    }
  }

  const externalId = rows.find((row) => row.sessionId)?.sessionId;
  if (!externalId || !steps.some((step) => step.kind !== "system")) return { payload: null, skippedLines };

  steps.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  const firstPrompt = steps.find((step) => step.kind === "user")?.text;
  return {
    skippedLines,
    payload: {
      source: "claude-code",
      externalId,
      title: sanitize(redactor.text(title || firstPrompt || "Untitled run")).replace(/\s+/g, " ").trim().slice(0, 200).toWellFormed() || "Untitled run",
      project: project && redactor.text(project).slice(0, 200),
      endState: endState(steps),
      unpricedMessages,
      isSample,
      steps,
    },
  };
}

function readRows(files: string[]): { rows: Row[]; skippedLines: number } {
  const rows: Row[] = [];
  const seen = new Set<string>();
  let skippedLines = 0;
  for (const file of files) {
    for (const line of file.split("\n")) {
      if (!line.trim()) continue;
      let row: Row;
      try {
        row = JSON.parse(line);
      } catch {
        skippedLines++;
        continue;
      }
      if (!row || typeof row !== "object") continue;
      if (row.uuid) {
        if (seen.has(row.uuid)) continue;
        seen.add(row.uuid);
      }
      rows.push(row);
    }
  }
  return { rows, skippedLines };
}

function endState(steps: Step[]): RunPayload["endState"] {
  const last = steps.filter((step) => !step.agentId).at(-1);
  if (last?.text.startsWith(INTERRUPTED)) return "interrupted";
  if (last?.kind === "assistant" && last.status === "error") return "api_error";
  return "finished";
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: Block) => (part.type === "text" ? (part.text ?? "") : `[${part.type} not recorded]`))
    .join("\n");
}

/** Postgres text columns reject NUL characters, and slicing can split a surrogate pair. */
function sanitize(text: string): string {
  return text.replaceAll("\u0000", "").toWellFormed();
}

function truncate(text: string): string {
  if (text.length <= MAX_TEXT) return sanitize(text);
  const half = MAX_TEXT / 2;
  const dropped = text.length - MAX_TEXT;
  return sanitize(`${text.slice(0, half)}\n[... ${dropped} characters not recorded ...]\n${text.slice(-half)}`);
}
