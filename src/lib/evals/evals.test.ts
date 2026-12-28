import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openEmbedded, type Database } from "../db";
import { evalRuns, runs } from "../db/schema";
import type { InvestigationResult } from "../investigator/agent";
import { INVESTIGATOR_PROMPT, INVESTIGATOR_PROMPTS } from "../investigator/prompts";
import type { Report } from "../investigator/report";
import { saveRun, setPublic } from "../runs";
import { parseClaudeCode } from "../trace/claude-code";
import { Redactor } from "../trace/redact";
import { runPayloadSchema } from "../trace/types";
import { getCase, withStaleness } from "./cases";
import { claimResults, getEval, listEvals, promptId, resumeEval, runResult, setEvalPublic, startEval, stopEval } from "./evals";
import { alwaysSucceeded, bySet, grade, scoreboard, type Expected, type ScoredResult } from "./score";
import { versionDetail, type EvalRequest } from "./version";

const report = (outcome: Report["outcome"], step: number | null): Report => ({
  outcome,
  summary: "",
  rootCause: step === null ? null : { step, explanation: "" },
  evidence: [],
  prevention: [],
  confidence: "high",
});
const crashed: Expected = { outcomes: ["failed", "partly_succeeded"], causeSteps: [4, 6], note: "" };
const fine: Expected = { outcomes: ["succeeded"], causeSteps: [], note: "" };

describe("grade", () => {
  it("accepts any listed outcome and step", () => {
    expect(grade(crashed, report("failed", 4)).passed).toBe(true);
    expect(grade(crashed, report("partly_succeeded", 6)).passed).toBe(true);
    expect(grade(crashed, report("failed", 5))).toEqual({ outcomeCorrect: true, causeCorrect: false, passed: false });
  });

  it("fails a clean run that gets blamed, and a missing report", () => {
    expect(grade(fine, report("succeeded", null)).passed).toBe(true);
    expect(grade(fine, report("succeeded", 2)).passed).toBe(false);
    expect(grade(fine, null).passed).toBe(false);
  });
});

describe("scoreboard", () => {
  const result = (extra: Partial<ScoredResult>): ScoredResult => ({ status: "done", expected: crashed, report: report("failed", 4), costUsd: 0.1, durationMs: 10, ...extra });

  it("separates causes found from false alarms and leaves outages out of the scores", () => {
    const score = scoreboard([
      result({}),
      result({ report: report("failed", 1), durationMs: 30 }),
      result({ expected: fine, report: report("failed", 1), durationMs: 20 }),
      result({ status: "error", report: null }),
      result({ status: "pending", report: null, costUsd: null }),
    ]);
    expect(score).toMatchObject({ passed: { count: 1, of: 3 }, causeFound: { count: 1, of: 2 }, falseAlarms: { count: 1, of: 1 }, errors: 1, waiting: 1, medianMs: 20 });
    expect(score.costUsd).toBeCloseTo(0.4);
  });

  it("does not guess a total when one cost is unknown", () => {
    expect(scoreboard([result({}), result({ costUsd: null })]).costUsd).toBeNull();
  });

  it("knows what a version that never finds fault would score", () => {
    expect(alwaysSucceeded([crashed, fine, fine])).toEqual({ count: 2, of: 3 });
  });
});

describe("stored evals", () => {
  const load = (name: string, expected?: Expected) => ({ ...parseClaudeCode([readFileSync(`fixtures/${name}.jsonl`, "utf8")], new Redactor()).payload!, expected });
  const model: EvalRequest = { kind: "model", runs: "both", model: "claude-opus-5-6", effort: "low", trials: 3, system: INVESTIGATOR_PROMPT };
  const answer = (extra: Partial<InvestigationResult>): InvestigationResult => ({ report: report("failed", 4), trail: [], error: null, outage: false, costUsd: 0.5, ...extra });

  let db: Database;
  let failedRun: string;
  beforeAll(async () => {
    db = await openEmbedded();
  });
  beforeEach(async () => {
    await db.delete(evalRuns);
    await db.delete(runs);
    failedRun = (await saveRun(db, load("sample-failed", crashed))).id;
    await saveRun(db, load("sample-clean", fine));
  });

  it("scores the automatic checks right away", async () => {
    const id = await startEval(db, { kind: "rules", runs: "both" });
    const score = scoreboard((await getEval(db, id!, true))!.results);
    expect(score).toMatchObject({ passed: { count: 1, of: 2 }, causeFound: { count: 0, of: 1 }, falseAlarms: { count: 0, of: 1 }, costUsd: 0 });
  });

  it("runs every try, at most three at once", async () => {
    const id = (await startEval(db, model))!;
    const first = await claimResults(db, id);
    expect(first).toHaveLength(3);
    expect(await claimResults(db, id)).toEqual([]);
    for (const result of first) await runResult(db, result, async () => answer({}));
    for (const result of await claimResults(db, id)) await runResult(db, result, async () => answer({ report: report("succeeded", null) }));
    const score = scoreboard((await getEval(db, id, true))!.results);
    expect(score.passed.of).toBe(6);
    expect(score.costUsd).toBeCloseTo(3);
  });

  it("retries outages, keeps what they cost, and does not score them", async () => {
    const id = (await startEval(db, { ...model, trials: 1 }))!;
    for (const result of await claimResults(db, id)) await runResult(db, result, async () => answer({ report: null, error: "Down", outage: true, costUsd: 0.1 }));
    expect(scoreboard((await getEval(db, id, true))!.results)).toMatchObject({ errors: 2, passed: { of: 0 } });
    await resumeEval(db, id);
    for (const result of await claimResults(db, id)) await runResult(db, result, async () => answer({}));
    const score = scoreboard((await getEval(db, id, true))!.results);
    expect(score).toMatchObject({ errors: 0, passed: { count: 1, of: 2 } });
    expect(score.costUsd).toBeCloseTo(1.2);
  });

  it("stops and resumes what has not started", async () => {
    const id = (await startEval(db, model))!;
    await claimResults(db, id);
    await stopEval(db, id);
    const score = async () => scoreboard((await getEval(db, id, true))!.results);
    expect(await score()).toMatchObject({ running: 3, waiting: 0, skipped: 3 });
    await resumeEval(db, id);
    expect(await score()).toMatchObject({ running: 3, waiting: 3, skipped: 0 });
  });

  it("leaves out a label once the recording has changed", async () => {
    const longer = load("sample-failed");
    longer.steps.push({ ...longer.steps[1], text: "One more thing." });
    await saveRun(db, longer);
    expect(withStaleness((await getCase(db, failedRun))!).stale).toBe(true);
    const id = await startEval(db, { kind: "rules", runs: "both" });
    expect((await getEval(db, id!, true))!.results).toHaveLength(1);
  });

  it("shows visitors published scores, and answers only for published runs", async () => {
    const id = (await startEval(db, { kind: "rules", runs: "both" }))!;
    expect(await listEvals(db, false)).toEqual([]);
    await setEvalPublic(db, id, true);
    await setPublic(db, failedRun, true);
    const seen = (await getEval(db, id, false))!;
    expect(seen.results).toHaveLength(2);
    expect(seen.visible.map(({ runId }) => runId)).toEqual([failedRun]);
  });

  it("tests real runs, samples, or both, and scores them apart", async () => {
    await saveRun(db, { ...load("sample-clean", fine), externalId: "marked-sample", isSample: true });
    const sets = async (runs: EvalRequest["runs"]) => {
      const { results } = (await getEval(db, (await startEval(db, { kind: "rules", runs }))!, true))!;
      return bySet(results).map(({ set, items }) => [set, items.length]);
    };
    expect(await sets("real")).toEqual([["real", 2]]);
    expect(await sets("samples")).toEqual([["samples", 1]]);
    expect(await sets("both")).toEqual([["real", 2], ["samples", 1]]);
    await db.delete(runs).where(eq(runs.isSample, true));
    expect(await startEval(db, { kind: "rules", runs: "samples" })).toBeNull();
  });

  it("names built-in and custom prompts, and notices recordings imported since", async () => {
    const detail = async (system: string) => versionDetail((await getEval(db, (await startEval(db, { ...model, system }))!, true))!.version);
    expect(await detail(INVESTIGATOR_PROMPTS[0])).toMatch(/^Prompt 1 \(/);
    expect(await detail(INVESTIGATOR_PROMPT)).toMatch(/^Prompt 2 \(/);
    expect(await detail("Something else.")).toMatch(/^Custom prompt \(/);
    const id = (await startEval(db, { kind: "rules", runs: "both" }))!;
    expect((await getEval(db, id, true))!.reimported).toBe(0);
    await saveRun(db, load("sample-failed", crashed));
    expect((await getEval(db, id, true))!.reimported).toBe(1);
  });

  it("gives each prompt its own id", () => {
    expect(promptId("a")).toBe(promptId("a"));
    expect(promptId("a")).not.toBe(promptId("b"));
  });

  it("rejects an imported label that points past the end of the run", () => {
    const steps = load("sample-failed").steps.length;
    expect(runPayloadSchema.safeParse(load("sample-failed", { ...crashed, causeSteps: [steps] })).success).toBe(false);
  });
});
