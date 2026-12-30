import { and, asc, desc, eq, gte, ilike, isNotNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "./db";
import { forks, investigations, runs, steps, type Investigation, type Run, type StoredStep } from "./db/schema";
import { saveCase } from "./evals/cases";
import { INVESTIGATOR_MODEL, type InvestigationResult } from "./investigator/agent";
import type { RunFacts } from "./overview";
import { Redactor } from "./trace/redact";
import { detectSignals } from "./trace/signals";
import type { RunPayload, Signal, Step } from "./trace/types";

const INSERT_BATCH = 500;
export const LIST_LIMIT = 200;
const STALE_INVESTIGATION_MS = 10 * 60_000;

const TAPE_CODES: Record<Step["kind"], string> = { user: "u", assistant: "a", thinking: "a", tool: "t", system: "s" };

export function summarize(payload: RunPayload) {
  const signals = detectSignals(payload.steps, payload.endState);
  const times = payload.steps.map((step) => Date.parse(step.startedAt) + (step.durationMs ?? 0));
  const sum = (pick: (step: Step) => number | null) => payload.steps.reduce((total, step) => total + (pick(step) ?? 0), 0);
  const failed = (step: Step) => step.status === "error" || step.status === "denied";
  return {
    source: payload.source,
    externalId: payload.externalId,
    title: payload.title,
    project: payload.project,
    endState: payload.endState,
    unpricedMessages: payload.unpricedMessages,
    isSample: payload.isSample,
    models: [...new Set(payload.steps.flatMap((step) => step.model ?? []))],
    startedAt: new Date(payload.steps[0].startedAt),
    endedAt: new Date(times.reduce((latest, time) => Math.max(latest, time), 0)),
    stepCount: payload.steps.length,
    toolCount: payload.steps.filter((step) => step.kind === "tool").length,
    errorCount: payload.steps.filter((step) => step.kind === "tool" && step.status === "error").length,
    outputTokens: sum((step) => step.outputTokens),
    peakContext: payload.steps.reduce((peak, step) => Math.max(peak, step.contextTokens ?? 0), 0),
    costUsd: sum((step) => step.costUsd),
    signals,
    needsReview: signals.some((signal) => signal.severity === "fail"),
    tape: payload.steps.map((step) => (failed(step) ? "x" : TAPE_CODES[step.kind])).join(""),
  };
}

/** The importer already redacts. This second pass covers clients that forgot to. */
function redactAgain(payload: RunPayload): RunPayload {
  const redactor = new Redactor();
  return {
    ...payload,
    title: redactor.text(payload.title),
    expected: payload.expected && { ...payload.expected, note: redactor.text(payload.expected.note) },
    steps: payload.steps.map((step) => ({
      ...step,
      text: redactor.text(step.text),
      input: step.input && redactor.text(step.input),
    })),
  };
}

/** Ignores times and costs, which don't affect what a report or fork says. A call with no result yet may gain one. */
function isSameStep(before: StoredStep, after: Step | undefined): boolean {
  return (
    after !== undefined &&
    before.kind === after.kind &&
    before.agentId === after.agentId &&
    before.toolName === after.toolName &&
    before.input === after.input &&
    (before.status === "no_result" || (before.status === after.status && before.text === after.text))
  );
}

/**
 * Re-importing replaces the recording and makes the run private again, since the new steps were never reviewed.
 *
 * Investigations and forks survive if the session only grew. If earlier steps changed, their step numbers may be
 * wrong, and they may still quote text that the new import redacts, so they are removed.
 */
export async function saveRun(db: Database, input: RunPayload): Promise<{ id: string; needsReview: boolean; removed: number }> {
  const payload = redactAgain(input);
  const summary = summarize(payload);
  return db.transaction(async (tx) => {
    const [{ id }] = await tx
      .insert(runs)
      .values(summary)
      .onConflictDoUpdate({
        target: [runs.source, runs.externalId],
        set: { ...summary, isPublic: false, importedAt: new Date() },
      })
      .returning({ id: runs.id });
    const earlier = await getSteps(tx, id);
    let removed = 0;
    if (!earlier.every((step, index) => isSameStep(step, payload.steps[index]))) {
      const reports = await tx.delete(investigations).where(eq(investigations.runId, id)).returning({ id: investigations.id });
      const reruns = await tx.delete(forks).where(eq(forks.runId, id)).returning({ id: forks.id });
      removed = reports.length + reruns.length;
    }
    await tx.delete(steps).where(eq(steps.runId, id));
    for (let start = 0; start < payload.steps.length; start += INSERT_BATCH) {
      await tx.insert(steps).values(
        payload.steps.slice(start, start + INSERT_BATCH).map((step, offset) => ({
          ...step,
          runId: id,
          index: start + offset,
          startedAt: new Date(step.startedAt),
        })),
      );
    }
    if (payload.expected) await saveCase(tx, id, summary.tape, payload.expected);
    return { id, needsReview: summary.needsReview, removed };
  });
}

export interface RunScope {
  owner: boolean;
  query?: string;
  project?: string;
  since?: Date | null;
}

export interface RunFilter extends RunScope {
  needsReview?: boolean;
  finding?: Signal["code"];
}

function inScope({ owner, query, project, since }: RunScope) {
  const pattern = query && `%${query.replace(/[\\%_]/g, "\\$&")}%`;
  return and(
    owner ? undefined : eq(runs.isPublic, true),
    project ? eq(runs.project, project) : undefined,
    since ? gte(runs.startedAt, since) : undefined,
    pattern ? or(ilike(runs.title, pattern), ilike(runs.project, pattern)) : undefined,
  );
}

export async function listRuns(db: Database, { needsReview, finding, ...scope }: RunFilter): Promise<Run[]> {
  return db
    .select()
    .from(runs)
    .where(
      and(
        inScope(scope),
        needsReview ? eq(runs.needsReview, true) : undefined,
        finding ? sql`${runs.signals} @> ${JSON.stringify([{ code: finding }])}::jsonb` : undefined,
      ),
    )
    .orderBy(desc(runs.startedAt))
    .limit(LIST_LIMIT);
}

export async function getRunFacts(db: Database, scope: RunScope): Promise<RunFacts[]> {
  return db
    .select({
      startedAt: runs.startedAt,
      needsReview: runs.needsReview,
      signals: runs.signals,
      toolCount: runs.toolCount,
      errorCount: runs.errorCount,
      costUsd: runs.costUsd,
    })
    .from(runs)
    .where(inScope(scope));
}

const TOOL_LIMIT = 5;

export async function getFailingTools(db: Database, scope: RunScope) {
  const failed = sql<number>`(count(*) filter (where ${steps.status} = 'error'))::int`;
  return db
    .select({ name: sql<string>`${steps.toolName}`, calls: sql<number>`count(*)::int`, failed })
    .from(steps)
    .innerJoin(runs, eq(steps.runId, runs.id))
    .where(and(inScope(scope), eq(steps.kind, "tool")))
    .groupBy(steps.toolName)
    .having(sql`${failed} > 0`)
    .orderBy(desc(failed))
    .limit(TOOL_LIMIT);
}

export async function listProjects(db: Database, owner: boolean) {
  const count = sql<number>`count(*)::int`;
  return db
    .select({ name: sql<string>`${runs.project}`, count, needsReview: sql<number>`(count(*) filter (where ${runs.needsReview}))::int` })
    .from(runs)
    .where(and(inScope({ owner }), isNotNull(runs.project)))
    .groupBy(runs.project)
    .orderBy(desc(count), asc(runs.project));
}

export async function getRun(db: Database, id: string, owner: boolean): Promise<Run | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const [run] = await db.select().from(runs).where(eq(runs.id, id));
  return run && (owner || run.isPublic) ? run : null;
}

const PREVIEW_LENGTH = 200;

export async function getStepPreviews(db: Database, runId: string) {
  return db
    .select({
      index: steps.index,
      kind: steps.kind,
      status: steps.status,
      agentId: steps.agentId,
      toolName: steps.toolName,
      startedAt: steps.startedAt,
      durationMs: steps.durationMs,
      contextTokens: steps.contextTokens,
      preview: sql<string>`left(case when ${steps.kind} = 'tool' then coalesce(${steps.input}, '') else ${steps.text} end, ${sql.raw(String(PREVIEW_LENGTH))})`,
    })
    .from(steps)
    .where(eq(steps.runId, runId))
    .orderBy(asc(steps.index));
}

export type StepPreview = Awaited<ReturnType<typeof getStepPreviews>>[number];

export async function getStep(db: Database, runId: string, index: number): Promise<StoredStep | null> {
  const [step] = await db.select().from(steps).where(and(eq(steps.runId, runId), eq(steps.index, index)));
  return step ?? null;
}

export async function getSteps(db: Database, runId: string): Promise<StoredStep[]> {
  return db.select().from(steps).where(eq(steps.runId, runId)).orderBy(asc(steps.index));
}

export async function setPublic(db: Database, id: string, isPublic: boolean): Promise<void> {
  await db.update(runs).set({ isPublic }).where(eq(runs.id, id));
}

export async function deleteRun(db: Database, id: string): Promise<void> {
  await db.delete(runs).where(eq(runs.id, id));
}

export async function latestInvestigation(db: Database, runId: string): Promise<Investigation | null> {
  const [row] = await db
    .select()
    .from(investigations)
    .where(eq(investigations.runId, runId))
    .orderBy(desc(investigations.createdAt))
    .limit(1);
  if (row?.status === "running" && Date.now() - row.createdAt.getTime() > STALE_INVESTIGATION_MS) {
    return { ...row, status: "failed", error: "The investigation was cut off before it finished." };
  }
  return row ?? null;
}

/** Returns null when an investigation of this run is already going. */
export async function startInvestigation(db: Database, runId: string): Promise<string | null> {
  await db
    .update(investigations)
    .set({ status: "failed", error: "The investigation was cut off before it finished.", finishedAt: new Date() })
    .where(
      and(
        eq(investigations.runId, runId),
        eq(investigations.status, "running"),
        lt(investigations.createdAt, new Date(Date.now() - STALE_INVESTIGATION_MS)),
      ),
    );
  const [row] = await db
    .insert(investigations)
    .values({ runId, status: "running", model: INVESTIGATOR_MODEL, stepCount: sql`(select ${runs.stepCount} from ${runs} where ${runs.id} = ${runId})` })
    .onConflictDoNothing()
    .returning({ id: investigations.id });
  return row?.id ?? null;
}

export async function finishInvestigation(db: Database, id: string, result: InvestigationResult): Promise<void> {
  await db
    .update(investigations)
    .set({ report: result.report, trail: result.trail, error: result.error, costUsd: result.costUsd, status: result.report ? "done" : "failed", finishedAt: new Date() })
    .where(eq(investigations.id, id));
}
