import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openEmbedded, type Database } from "../db";
import { runs, type Run } from "../db/schema";
import { getRun, getSteps, saveRun } from "../runs";
import { parseClaudeCode } from "../trace/claude-code";
import { Redactor } from "../trace/redact";
import { buildHistory, buildTools } from "./conversation";
import { answerCall, claimFork, createFork, getFork, listForks, resumeFork, setForkPublic, stopFork } from "./forks";
import { forkStart, originalEnd } from "./point";
import { callKey, findRecorded, mayChangeFiles, type Recorded } from "./recording";
import { advanceFork, MAX_TURNS } from "./rerun";
import type { ForkRequest } from "./types";

const step = (kind: Recorded["kind"], extra: Partial<Recorded> = {}): Recorded => ({ kind, status: "ok", agentId: null, toolName: null, input: null, text: kind, ...extra });
const tool = (toolName: string, input: object, extra: Partial<Recorded> = {}) => step("tool", { toolName, input: JSON.stringify(input), ...extra });
const bash = (command: string, extra: Partial<Recorded> = {}) => tool("Bash", { command, description: "Run it" }, extra);
const edit = (text: string) => tool("Edit", { file_path: "/a.ts", new_string: text });

describe("where a fork starts", () => {
  const steps = [step("user"), step("thinking"), step("assistant"), bash("ls"), step("assistant"), step("user"), step("assistant")];

  it("redoes the whole turn, but keeps prompts and edited steps", () => {
    expect(forkStart(steps, { kind: "retry", step: 3 })).toBe(1);
    expect(forkStart(steps, { kind: "retry", step: 4 })).toBe(4);
    expect(forkStart(steps, { kind: "edit", step: 3 })).toBe(4);
    expect(forkStart(steps, { kind: "retry", step: 0 })).toBe(1);
  });

  it("compares with the original up to its next prompt", () => {
    expect(originalEnd(steps, 1)).toBe(5);
    expect(originalEnd(steps, 6)).toBe(7);
  });
});

describe("reusing recorded results", () => {
  const original = [step("user"), bash("npm test", { text: "1 failed", status: "error" }), edit("one"), bash("npm test", { text: "all pass" }), bash("npm test", { text: "all pass again" })];
  const rerun = (...steps: Recorded[]) => steps.map((item) => ({ ...item, recordedStep: null as number | null }));

  it("reuses a result only when every earlier change matches", () => {
    expect(findRecorded(original, 2, rerun(edit("one")), bash("npm test"))).toBe(3);
    expect(findRecorded(original, 2, rerun(edit("two")), bash("npm test"))).toBeNull();
    expect(findRecorded(original, 2, rerun(edit("one"), edit("two")), bash("npm test"))).toBeNull();
  });

  it("returns to the earlier result when nothing has changed yet", () => {
    expect(findRecorded(original, 2, [], bash("npm test"))).toBe(1);
  });

  it("walks through repeated calls in order", () => {
    const first = { ...bash("npm test"), recordedStep: 3 };
    expect(findRecorded(original, 2, [...rerun(edit("one")), first], bash("npm test"))).toBe(4);
  });

  it("ignores key order and command descriptions, and never matches a cut-off input", () => {
    expect(callKey(tool("Read", { a: 1, b: 2 }))).toBe(callKey(tool("Read", { b: 2, a: 1 })));
    expect(callKey(bash("ls"))).toBe(callKey(tool("Bash", { command: "ls", description: "Other" })));
    expect(callKey({ toolName: "Read", input: "{ cut" })).toBeNull();
  });

  it("treats anything unfamiliar as a change", () => {
    for (const safe of ["ls -la", "git diff", "npm test -- cart", "npx tsc --noEmit"]) expect(mayChangeFiles(bash(safe))).toBe(false);
    for (const risky of ["npm test && rm a", "npx eslint --fix", "npx jest -u", "cat a > b", "node x.js", "echo 1; npm test"]) expect(mayChangeFiles(bash(risky))).toBe(true);
  });
});

describe("rebuilding the conversation", () => {
  it("alternates roles, pairs every call with its result, and skips subagents", () => {
    const steps = [step("user"), step("thinking"), step("assistant"), bash("ls"), step("user", { agentId: "x" }), bash("pwd")];
    const messages = buildHistory(steps, 6, { kind: "instruction", step: 5, text: "Stop there." });
    expect(messages.map(({ role }) => role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(messages.at(-1)?.content).toMatchObject([{ type: "tool_result", tool_use_id: "step_5" }, { type: "text", text: "Stop there." }]);
    expect(JSON.stringify(messages)).not.toContain("thinking");
  });

  it("starts from the latest summary when the session was compacted", () => {
    const summary = step("system", { text: "This session is being continued from a previous conversation. We were fixing a test." });
    expect(buildHistory([step("user"), step("assistant"), summary], 3, { kind: "retry", step: 2 })).toHaveLength(1);
  });

  it("describes tools it doesn't know from how they were used", () => {
    expect(buildTools([tool("mcp__db__query", { sql: "select 1", limit: 5 })]).at(-1)).toMatchObject({ name: "mcp__db__query", input_schema: { properties: { sql: { type: "string" }, limit: { type: "number" } } } });
  });
});

describe("rerunning", () => {
  const payload = () => parseClaudeCode([readFileSync("fixtures/sample-failed.jsonl", "utf8")], new Redactor()).payload!;
  const request = (extra: Partial<ForkRequest> = {}): ForkRequest => ({ step: 4, kind: "instruction", text: "Check the time zone.", model: "claude-opus-5-6", effort: "low", newCalls: "simulate", ...extra });
  const say = (text: string) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });
  const callTools = (...calls: [name: string, input: object][]) => ({
    content: calls.map(([name, input]) => ({ type: "tool_use", id: `t${Math.random()}`, name, input })),
    stop_reason: "tool_use",
  });
  const simulated = (output: string, failed = false, invented = "") => say(JSON.stringify({ output, failed, invented }));

  let db: Database;
  let run: Run;
  beforeAll(async () => {
    db = await openEmbedded();
  });
  beforeEach(async () => {
    await db.delete(runs);
    run = (await getRun(db, (await saveRun(db, payload())).id, true))!;
  });

  async function start(extra?: Partial<ForkRequest>): Promise<string> {
    const made = await createFork(db, run, request(extra));
    if ("problem" in made) throw new Error(made.problem);
    return made.id;
  }

  async function work(id: string, replies: object[], workMs?: number) {
    const requests: Anthropic.MessageCreateParams[] = [];
    const client = new Anthropic({
      apiKey: "test",
      maxRetries: 0,
      fetch: async (_url, init) => {
        requests.push(JSON.parse(String(init?.body)));
        const reply = replies[requests.length - 1];
        if (!reply) return Response.json({ type: "error", error: { type: "api_error", message: "out of script" } }, { status: 500 });
        return Response.json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", usage: { input_tokens: 1000, output_tokens: 100 }, ...reply });
      },
    });
    const fork = await claimFork(db, id);
    if (fork) await advanceFork(db, run, fork, client, workMs);
    return { requests, fork: (await getFork(db, run.id, id, true))! };
  }

  it("reuses recorded results, simulates the rest, and finishes", async () => {
    const [recorded] = (await getSteps(db, run.id)).filter((item) => item.kind === "tool");
    const id = await start();
    const { fork, requests } = await work(id, [callTools([recorded.toolName!, JSON.parse(recorded.input!)]), callTools(["Read", { file_path: "/new.ts" }]), simulated("File does not exist.", true), say("Done.")]);
    expect(fork).toMatchObject({ status: "done", error: null, pending: [], leasedUntil: null });
    expect(fork.steps.map(({ source, status }) => [source, status])).toEqual([["recorded", "error"], ["simulated", "error"], [null, "ok"]]);
    expect(fork.steps[0].text).toBe(recorded.text);
    expect(fork.costUsd).toBeCloseTo(4 * 0.006);
    expect(JSON.stringify(requests[0].messages)).toContain("Check the time zone.");
    expect(requests[3].messages.slice(0, requests[1].messages.length)).toEqual(requests[1].messages);
  });

  it("marks what the simulator made up, even when it doesn't say so", async () => {
    const read = (file_path: string) => callTools(["Read", { file_path }]);
    const known = JSON.parse((await getSteps(db, run.id)).find((item) => item.toolName === "Read")!.input!).file_path;
    const { fork } = await work(await start(), [
      read("/a.ts"), simulated("export {}", false, "The contents of a.ts."),
      read("/b.ts"), simulated("export {}"),
      read("/c.ts"), simulated("File does not exist.", true),
      callTools(["Edit", { file_path: known, old_string: "a", new_string: "b" }]), simulated("The file has been updated."),
      read(known), simulated("export {}"),
      say("Done."),
    ]);
    expect(fork.steps.filter(({ kind }) => kind === "tool").map(({ invented }) => invented)).toEqual([
      "The contents of a.ts.", "The recording never shows this file's contents.", null, null, null,
    ]);
  });

  it("asks the person, then carries on with their answer", async () => {
    const id = await start({ newCalls: "ask" });
    const { fork } = await work(id, [callTools(["Read", { zebra: 1, file_path: "/new.ts" }], ["Read", { file_path: "/other.ts" }])]);
    expect(fork.status).toBe("waiting");
    expect(await claimFork(db, id)).toBeNull();
    expect(await answerCall(db, id, "wrong", { text: "", failed: false })).toBe(false);
    expect(await answerCall(db, id, fork.pending[0].id, { text: "PASSWORD=correcthorse", failed: false })).toBe(true);
    expect((await work(id, [])).fork.status).toBe("waiting");
    expect(await answerCall(db, id, fork.pending[1].id, null)).toBe(true);
    const finished = await work(id, [simulated("export {}"), say("Done.")]);
    expect(finished.fork.steps.map(({ source }) => source)).toEqual(["person", "simulated", null]);
    expect(finished.fork.steps[0].text).not.toContain("correcthorse");
    const [asked] = finished.requests[1].messages.at(-2)!.content as Anthropic.ToolUseBlockParam[];
    expect(JSON.stringify(asked.input)).toBe('{"zebra":1,"file_path":"/new.ts"}');
  });

  it("keeps finished work after an outage and resumes from there", async () => {
    const id = await start();
    const broken = await work(id, [callTools(["Read", { file_path: "/new.ts" }]), simulated("export {}")]);
    expect(broken.fork).toMatchObject({ status: "error", error: "The Anthropic API returned an error (500)." });
    await resumeFork(db, id);
    const { fork, requests } = await work(id, [say("Done.")]);
    expect(requests).toHaveLength(1);
    expect(fork.status).toBe("done");
    expect(fork.steps).toHaveLength(2);
  });

  it("hands over to the next request when its time is up, and to one worker at a time", async () => {
    const id = await start();
    const { fork } = await work(id, [callTools(["Read", { file_path: "/new.ts" }])], -1);
    expect(fork).toMatchObject({ status: "running", leasedUntil: null });
    expect(await claimFork(db, id)).toBeTruthy();
    expect(await claimFork(db, id)).toBeNull();
  });

  it("drops work that finishes after a stop, but counts its cost", async () => {
    const id = await start();
    const claimed = (await claimFork(db, id))!;
    await stopFork(db, id);
    const client = new Anthropic({ apiKey: "test", fetch: async () => Response.json({ id: "m", type: "message", role: "assistant", model: "claude-opus-5-6", usage: { input_tokens: 1000, output_tokens: 100 }, ...say("Late.") }) });
    await advanceFork(db, run, claimed, client);
    expect(await getFork(db, run.id, id, true)).toMatchObject({ status: "stopped", steps: [], costUsd: 0.006 });
  });

  it("stops an agent that never finishes", async () => {
    const id = await start({ step: 0, kind: "retry" });
    const call = callTools(["Read", { file_path: "/new.ts" }]);
    const { fork } = await work(id, Array.from({ length: MAX_TURNS * 2 }, (_, index) => (index % 2 ? simulated("export {}") : call)));
    expect(fork).toMatchObject({ status: "failed", error: `The rerun was cut off after ${MAX_TURNS} turns.` });
  });

  it("asks the person when the simulator gives nothing usable", async () => {
    const { fork } = await work(await start(), [callTools(["Read", { file_path: "/new.ts" }]), { content: [], stop_reason: "refusal" }]);
    expect(fork.status).toBe("waiting");
  });

  it("explains forks it can't make", async () => {
    const steps = await getSteps(db, run.id);
    const speech = steps.findIndex((item) => item.kind === "assistant");
    expect(await createFork(db, run, request({ step: 999 }))).toHaveProperty("problem");
    expect(await createFork(db, run, request({ kind: "edit", step: speech }))).toHaveProperty("problem");
    expect(await createFork(db, run, request({ kind: "edit", step: 0, text: steps[0].text }))).toHaveProperty("problem");
    expect(await createFork(db, run, request({ kind: "edit", step: 0, text: "Something else." }))).toHaveProperty("id");
  });

  it("hides forks from visitors until published, and drops them only when earlier steps change", async () => {
    const id = await start();
    expect(await getFork(db, run.id, id, false)).toBeNull();
    await setForkPublic(db, id, true);
    expect(await listForks(db, run.id, false)).toHaveLength(1);
    expect((await saveRun(db, payload())).removed).toBe(0);
    expect(await listForks(db, run.id, true)).toHaveLength(1);
    const changed = payload();
    changed.steps[0].text = "Something else.";
    expect((await saveRun(db, changed)).removed).toBe(1);
    expect(await listForks(db, run.id, true)).toEqual([]);
  });
});
