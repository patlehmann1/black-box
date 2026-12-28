import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Database } from "../db";
import { evalResults, evalRuns, runs, type EvalResult, type Run, type StoredStep } from "../db/schema";
import { investigate, type InvestigationResult } from "../investigator/agent";
import type { Report } from "../investigator/report";
import { createTools } from "../investigator/tools";
import { getSteps } from "../runs";
import type { Signal } from "../trace/types";
import { listCases, withStaleness } from "./cases";
import type { EvalRequest, Version } from "./version";

const CONCURRENCY = 3;
const STALE_MS = 10 * 60_000;
export const EVAL_LIST_LIMIT = 20;

/** Covers the tools too, since changing what a tool says changes the investigator as much as its prompt does. */
export function promptId(system: string): string {
  const tools = createTools([], { report: null, trail: [] });
  return createHash("sha256").update(JSON.stringify([system, tools])).digest("hex").slice(0, 6);
}

/** What the checks that need no model would have reported. The bar every model version has to clear. */
export function reportFromRules(signals: Signal[]): Report {
  const failure = signals.find((signal) => signal.severity === "fail");
  return {
    outcome: failure ? "failed" : "succeeded",
    summary: failure ? failure.title : "No failure pattern matched.",
    rootCause: failure ? { step: failure.steps[0], explanation: failure.title } : null,
    evidence: [],
    prevention: [],
    confidence: "low",
  };
}

/** Returns null when there is nothing to test. Model versions are only queued here, because they take minutes and cost money. */
export async function startEval(db: Database, request: EvalRequest): Promise<string | null> {
  const cases = (await listCases(db)).map((found) => withStaleness(found)).filter((found) => !found.stale && (request.runs === "both" || found.isSample === (request.runs === "samples")));
  if (!cases.length) return null;

  const version: Version =
    request.kind === "rules"
      ? { kind: "rules" }
      : {
          kind: "model",
          model: request.model,
          effort: request.effort,
          system: request.system,
          promptId: promptId(request.system),
        };
  const trials = request.kind === "rules" ? 1 : request.trials;

  return db.transaction(async (tx) => {
    const [{ id }] = await tx.insert(evalRuns).values({ version, trials }).returning({ id: evalRuns.id });
    const signals = new Map(
      (await tx.select({ id: runs.id, signals: runs.signals }).from(runs).where(inArray(runs.id, cases.map(({ runId }) => runId)))).map((run) => [run.id, run.signals]),
    );
    await tx.insert(evalResults).values(
      cases.flatMap(({ runId, expected }) =>
        Array.from({ length: trials }, (_, trial) => ({
          evalRunId: id,
          runId,
          trial,
          expected,
          ...(version.kind === "rules" && { status: "done" as const, report: reportFromRules(signals.get(runId) ?? []), costUsd: 0 }),
        })),
      ),
    );
    return id;
  });
}

/** Locks the eval run first, so two open tabs cannot start more investigations than the limit between them. */
export async function claimResults(db: Database, evalRunId: string): Promise<EvalResult[]> {
  return db.transaction(async (tx) => {
    const [evalRun] = await tx.select({ id: evalRuns.id }).from(evalRuns).where(eq(evalRuns.id, evalRunId)).for("update");
    if (!evalRun) return [];
    const inThisRun = eq(evalResults.evalRunId, evalRunId);
    await tx
      .update(evalResults)
      .set({ status: "pending" })
      .where(and(inThisRun, eq(evalResults.status, "running"), lt(evalResults.startedAt, new Date(Date.now() - STALE_MS))));
    const running = await tx.$count(evalResults, and(inThisRun, eq(evalResults.status, "running")));
    if (running >= CONCURRENCY) return [];
    const next = await tx
      .select({ id: evalResults.id })
      .from(evalResults)
      .where(and(inThisRun, eq(evalResults.status, "pending")))
      .orderBy(asc(evalResults.trial), asc(evalResults.runId))
      .limit(CONCURRENCY - running);
    if (!next.length) return [];
    return tx
      .update(evalResults)
      .set({ status: "running", startedAt: new Date() })
      .where(inArray(evalResults.id, next.map(({ id }) => id)))
      .returning();
  });
}

type Investigate = (run: Run, steps: StoredStep[], version: Extract<Version, { kind: "model" }>) => Promise<InvestigationResult>;

const investigateAs: Investigate = (run, steps, { model, effort, system }) => investigate(run, steps, { model, effort, system, fallback: false });

export async function runResult(db: Database, result: EvalResult, ask: Investigate = investigateAs): Promise<void> {
  const [[evalRun], [run], steps] = await Promise.all([
    db.select().from(evalRuns).where(eq(evalRuns.id, result.evalRunId)),
    db.select().from(runs).where(eq(runs.id, result.runId)),
    getSteps(db, result.runId),
  ]);
  if (!evalRun || evalRun.version.kind !== "model" || !run) return;

  const started = Date.now();
  const answer = await ask(run, steps, evalRun.version);
  const spentBefore = result.costUsd ?? 0;
  await db
    .update(evalResults)
    .set({
      status: answer.outage ? "error" : "done",
      report: answer.report,
      error: answer.error,
      costUsd: answer.costUsd === null ? null : spentBefore + answer.costUsd,
      durationMs: Date.now() - started,
    })
    .where(and(eq(evalResults.id, result.id), eq(evalResults.status, "running"), eq(evalResults.startedAt, result.startedAt!)));
}

export async function stopEval(db: Database, id: string): Promise<void> {
  await db.update(evalResults).set({ status: "skipped" }).where(and(eq(evalResults.evalRunId, id), eq(evalResults.status, "pending")));
}

export async function resumeEval(db: Database, id: string): Promise<void> {
  await db
    .update(evalResults)
    .set({ status: "pending", error: null })
    .where(and(eq(evalResults.evalRunId, id), inArray(evalResults.status, ["error", "skipped"])));
}

export async function setEvalPublic(db: Database, id: string, isPublic: boolean): Promise<void> {
  await db.update(evalRuns).set({ isPublic }).where(eq(evalRuns.id, id));
}

export async function deleteEval(db: Database, id: string): Promise<void> {
  await db.delete(evalRuns).where(eq(evalRuns.id, id));
}

/** Every result counts toward the scores. Only results on runs this viewer may open are listed as `visible`. */
export async function listEvals(db: Database, owner: boolean, id?: string) {
  const found = await db
    .select()
    .from(evalRuns)
    .where(and(owner ? undefined : eq(evalRuns.isPublic, true), id ? eq(evalRuns.id, id) : undefined))
    .orderBy(desc(evalRuns.createdAt))
    .limit(EVAL_LIST_LIMIT);
  if (!found.length) return [];
  const rows = await db
    .select({ result: evalResults, title: runs.title, runIsPublic: runs.isPublic, importedAt: runs.importedAt, isSample: runs.isSample })
    .from(evalResults)
    .innerJoin(runs, eq(runs.id, evalResults.runId))
    .where(inArray(evalResults.evalRunId, found.map((evalRun) => evalRun.id)))
    .orderBy(asc(runs.title), asc(evalResults.trial));
  return found.map((evalRun) => {
    const results = rows.filter(({ result }) => result.evalRunId === evalRun.id);
    return {
      ...evalRun,
      results: results.map(({ result, isSample }) => ({ ...result, isSample })),
      reimported: new Set(results.filter(({ importedAt }) => importedAt > evalRun.createdAt).map(({ result }) => result.runId)).size,
      visible: results.filter(({ runIsPublic }) => owner || runIsPublic).map(({ result, title, isSample }) => ({ ...result, title, isSample })),
    };
  });
}

export type EvalWithResults = Awaited<ReturnType<typeof listEvals>>[number];

export async function getEval(db: Database, id: string, owner: boolean): Promise<EvalWithResults | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  return (await listEvals(db, owner, id))[0] ?? null;
}

export async function hasPublicEvals(db: Database): Promise<boolean> {
  const [row] = await db.select({ found: sql`1` }).from(evalRuns).where(eq(evalRuns.isPublic, true)).limit(1);
  return Boolean(row);
}
