import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openEmbedded, type Database } from "./db";
import { runs } from "./db/schema";
import { investigate } from "./investigator/agent";
import { finishInvestigation, getFailingTools, getRun, getRunFacts, getStepPreviews, getSteps, latestInvestigation, listProjects, listRuns, saveRun, setPublic, startInvestigation } from "./runs";
import { parseClaudeCode } from "./trace/claude-code";
import { Redactor } from "./trace/redact";

const payload = () => parseClaudeCode([readFileSync("fixtures/sample-failed.jsonl", "utf8")], new Redactor()).payload!;

let db: Database;
beforeAll(async () => {
  db = await openEmbedded();
});
beforeEach(async () => {
  await db.delete(runs);
});

describe("stored runs", () => {
  it("replaces a run on re-import and makes it private again", async () => {
    const first = await saveRun(db, payload());
    await setPublic(db, first.id, true);
    expect(await listRuns(db, { owner: false })).toHaveLength(1);

    const second = await saveRun(db, payload());
    expect(second.id).toBe(first.id);
    expect(await listRuns(db, { owner: false })).toHaveLength(0);
    expect(await getStepPreviews(db, first.id)).toHaveLength(payload().steps.length);
  });

  it("keeps an investigation when the session grew, and remembers how much it covered", async () => {
    const { id } = await saveRun(db, payload());
    const investigation = (await startInvestigation(db, id))!;
    const covered = payload().steps.length;

    expect((await saveRun(db, payload())).removed).toBe(0);
    const longer = payload();
    longer.steps.push({ ...longer.steps[0], text: "One more thing." });
    expect((await saveRun(db, longer)).removed).toBe(0);
    expect(await latestInvestigation(db, id)).toMatchObject({ id: investigation, stepCount: covered });
    expect(await getStepPreviews(db, id)).toHaveLength(covered + 1);
  });

  it("lets a call that was still running gain its result", async () => {
    const cutOff = payload();
    const call = cutOff.steps.findLastIndex((step) => step.kind === "tool");
    cutOff.steps = cutOff.steps.slice(0, call + 1);
    cutOff.steps[call] = { ...cutOff.steps[call], status: "no_result", text: "", durationMs: null };
    const { id } = await saveRun(db, cutOff);
    await startInvestigation(db, id);
    expect((await saveRun(db, payload())).removed).toBe(0);
  });

  it.each([
    ["text was redacted", (run: ReturnType<typeof payload>) => void (run.steps[0].text = "[redacted]")],
    ["a step was inserted", (run: ReturnType<typeof payload>) => void run.steps.splice(1, 0, run.steps[0])],
    ["the end is missing", (run: ReturnType<typeof payload>) => void run.steps.pop()],
  ])("removes an investigation when %s", async (_reason, change) => {
    const { id } = await saveRun(db, payload());
    await startInvestigation(db, id);
    const changed = payload();
    change(changed);
    expect((await saveRun(db, changed)).removed).toBe(1);
    expect(await latestInvestigation(db, id)).toBeNull();
  });

  it("hides private runs from visitors and treats search wildcards as text", async () => {
    const { id } = await saveRun(db, payload());
    expect(await getRun(db, id, false)).toBeNull();
    expect(await getRun(db, id, true)).toBeTruthy();
    expect(await getRun(db, "not-an-id", true)).toBeNull();
    expect(await listRuns(db, { owner: true, query: "due date", needsReview: true })).toHaveLength(1);
    expect(await listRuns(db, { owner: true, query: "%" })).toHaveLength(0);
  });

  it("filters by project, date, and finding", async () => {
    await saveRun(db, payload());
    const count = async (filter: object) => (await listRuns(db, { owner: true, ...filter })).length;
    expect(await count({ project: "invoice-service", finding: "check_left_failing" })).toBe(1);
    expect(await count({ project: "other" })).toBe(0);
    expect(await count({ finding: "loop" })).toBe(0);
    expect(await count({ since: new Date("2026-12-21T00:00:00Z") })).toBe(0);
  });

  it("keeps private runs out of every dashboard total", async () => {
    const { id } = await saveRun(db, payload());
    const visitor = { owner: false };
    expect(await getRunFacts(db, visitor)).toEqual([]);
    expect(await getFailingTools(db, visitor)).toEqual([]);
    expect(await listProjects(db, false)).toEqual([]);

    await setPublic(db, id, true);
    expect(await getRunFacts(db, visitor)).toHaveLength(1);
    expect(await getFailingTools(db, visitor)).toEqual([{ name: "Bash", calls: 3, failed: 3 }]);
    expect(await listProjects(db, false)).toEqual([{ name: "invoice-service", count: 1, needsReview: 1 }]);
  });

  it("does not count a model API error as a failed tool call", async () => {
    const run = payload();
    run.steps.push({ ...run.steps[1], kind: "assistant", status: "error", text: "API Error: 529" });
    await saveRun(db, run);
    expect((await getRunFacts(db, { owner: true }))[0].errorCount).toBe(3);
  });

  it("redacts again on the server", async () => {
    const run = payload();
    run.steps[0].text = "DB_PASSWORD=correcthorse";
    const { id } = await saveRun(db, run);
    expect((await getSteps(db, id))[0].text).not.toContain("correcthorse");
  });

  it("allows one investigation at a time", async () => {
    const { id } = await saveRun(db, payload());
    const first = await startInvestigation(db, id);
    expect(first).toBeTruthy();
    expect(await startInvestigation(db, id)).toBeNull();
    await finishInvestigation(db, first!, { report: null, trail: [], error: "No", outage: false, costUsd: 0 });
    expect(await latestInvestigation(db, id)).toMatchObject({ status: "failed", error: "No" });
    expect(await startInvestigation(db, id)).toBeTruthy();
  });
});

describe("investigate", () => {
  const report = (quote: string) => ({
    outcome: "failed",
    summary: "The date test was not fixed properly.",
    rootCause: { step: 4, explanation: "It blamed addDays instead of the time zone." },
    evidence: [{ step: 2, quote, meaning: "The run was in a US time zone." }],
    prevention: ["Test in more than one time zone."],
    confidence: "high",
  });
  const call = (name: string, input: object) => ({ content: [{ type: "tool_use", id: `t-${name}-${Math.random()}`, name, input }], stop_reason: "tool_use" });

  /** Plays back scripted model replies through the real SDK and tool runner. */
  async function run(replies: { content: object[]; stop_reason: string }[]) {
    const requests: { messages: { role: string; content: unknown }[] }[] = [];
    const client = new Anthropic({
      apiKey: "test",
      maxRetries: 0,
      fetch: async (_url, init) => {
        requests.push(JSON.parse(String(init?.body)));
        const reply = replies[requests.length - 1];
        if (!reply) return Response.json({ type: "error", error: { type: "api_error", message: "out of script" } }, { status: 500 });
        return Response.json({ id: `m${requests.length}`, type: "message", role: "assistant", model: "claude-opus-5-6", usage: { input_tokens: 1000, output_tokens: 100 }, ...reply });
      },
    });
    const { id } = await saveRun(db, payload());
    const result = await investigate((await getRun(db, id, true))!, await getSteps(db, id), undefined, client);
    return { result, requests };
  }

  it("reads steps, files a report, and stops without another model call", async () => {
    const { result, requests } = await run([
      call("list_steps", { from: 0 }),
      call("read_step", { index: 2 }),
      call("submit_report", report("TZ=America/New_York")),
    ]);
    expect(result.error).toBeNull();
    expect(result.report?.rootCause?.step).toBe(4);
    expect(requests).toHaveLength(3);
    expect(result.trail).toHaveLength(3);
    expect(result.costUsd).toBeCloseTo(3 * 0.006);
  });

  it("sends back a report whose quote is not in the recording", async () => {
    const { result, requests } = await run([call("submit_report", report("invented quote")), call("submit_report", report("TZ=America/New_York"))]);
    expect(JSON.stringify(requests[1].messages.at(-1))).toContain("is not in that step");
    expect(result.report).toBeTruthy();
  });

  it("reminds the model once, then gives up", async () => {
    const text = { content: [{ type: "text", text: "It failed." }], stop_reason: "end_turn" };
    const { result, requests } = await run([text, text]);
    expect(requests).toHaveLength(2);
    expect(result).toMatchObject({ report: null, error: "The investigator stopped without filing a report." });
  });

  it("reports API failures in plain words", async () => {
    expect((await run([])).result.error).toBe("The Anthropic API returned an error (500).");
  });
});
