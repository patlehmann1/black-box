import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../db";
import { forks, type Fork, type Run } from "../db/schema";
import { getSteps } from "../runs";
import { Redactor } from "../trace/redact";
import { buildHistory, historySize, MAX_HISTORY } from "./conversation";
import { canEdit, forkStart } from "./point";
import type { Change, ForkRequest, ForkStep, PendingCall } from "./types";

const LEASE_MS = 6 * 60_000;

/** Returns the new fork's id, or the reason it can't be made. */
export async function createFork(db: Database, run: Run, request: ForkRequest): Promise<{ id: string } | { problem: string }> {
  const steps = await getSteps(db, run.id);
  const target = steps[request.step];
  if (!target) return { problem: "That step isn't in this run." };
  if (target.agentId) return { problem: "Subagent steps can't be forked yet. Pick a step from the main agent." };
  if (request.kind === "edit" && !canEdit(target)) return { problem: "Only prompts and tool results can be edited." };

  const text = new Redactor().text(request.text);
  if (request.kind === "edit" && target.kind === "user" && !text.trim()) return { problem: "The prompt is empty." };
  if (request.kind === "edit" && text === target.text && (request.failed === "on") === (target.kind === "tool" && target.status !== "ok")) {
    return { problem: "Change something first, or pick \"Nothing, just try again\"." };
  }
  const change: Change =
    request.kind === "retry"
      ? { kind: "retry", step: request.step }
      : request.kind === "instruction"
        ? { kind: "instruction", step: request.step, text }
        : { kind: "edit", step: request.step, text, failed: request.failed === "on" };

  const start = forkStart(steps, change);
  if (historySize(buildHistory(steps, start, change)) > MAX_HISTORY) {
    return { problem: "There is too much history before this step to send again. Fork from an earlier step." };
  }
  const { model, effort, newCalls } = request;
  const [{ id }] = await db.insert(forks).values({ runId: run.id, change, start, model, effort, newCalls }).returning({ id: forks.id });
  return { id };
}

export async function getFork(db: Database, runId: string, id: string, owner: boolean): Promise<Fork | null> {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const [fork] = await db.select().from(forks).where(and(eq(forks.id, id), eq(forks.runId, runId)));
  return fork && (owner || fork.isPublic) ? fork : null;
}

export async function listForks(db: Database, runId: string, owner: boolean) {
  return db
    .select({ id: forks.id, change: forks.change, model: forks.model, status: forks.status, createdAt: forks.createdAt })
    .from(forks)
    .where(and(eq(forks.runId, runId), owner ? undefined : eq(forks.isPublic, true)))
    .orderBy(desc(forks.createdAt));
}

export type ForkSummary = Awaited<ReturnType<typeof listForks>>[number];

/** Gives one worker the fork for a few minutes. Returns null while another worker holds it or there is nothing to do. */
export async function claimFork(db: Database, id: string): Promise<Fork | null> {
  const now = new Date();
  const [fork] = await db
    .update(forks)
    .set({ leasedUntil: new Date(now.getTime() + LEASE_MS) })
    .where(and(eq(forks.id, id), eq(forks.status, "running"), or(isNull(forks.leasedUntil), lt(forks.leasedUntil, now))))
    .returning();
  return fork ?? null;
}

export type Progress = Partial<Pick<Fork, "status" | "messages" | "steps" | "pending" | "error" | "leasedUntil">>;

/** Returns false when the fork was stopped or handed to another worker, so the caller should quit. */
export async function saveProgress(db: Database, { id, leasedUntil }: Fork, progress: Progress): Promise<boolean> {
  const saved = await db
    .update(forks)
    .set(storable(progress))
    .where(and(eq(forks.id, id), eq(forks.status, "running"), eq(forks.leasedUntil, leasedUntil!)))
    .returning({ id: forks.id });
  return saved.length > 0;
}

/** Counted apart from progress, because a stopped fork still pays for the call that was under way. */
export async function addCost(db: Database, id: string, costUsd: number | null): Promise<void> {
  await db.update(forks).set({ costUsd: sql`${forks.costUsd} + ${costUsd}::double precision` }).where(eq(forks.id, id));
}

/** Postgres can't store NUL characters or half of a surrogate pair. */
function storable(progress: Progress): Progress {
  const clean = <Value>(value: Value): Value =>
    value && JSON.parse(JSON.stringify(value, (_key, item) => (typeof item === "string" ? item.replaceAll("\u0000", "").toWellFormed() : item)));
  const { messages, steps, pending } = progress;
  return { ...progress, ...(messages && { messages: clean(messages) }), ...(steps && { steps: clean(steps) }), ...(pending && { pending: clean(pending) }) };
}

export const answerStep = (call: PendingCall, text: string, failed: boolean, source: ForkStep["source"], extra: Partial<Pick<ForkStep, "recordedStep" | "invented">> = {}): ForkStep => ({
  kind: "tool",
  status: failed ? "error" : "ok",
  agentId: null,
  toolName: call.name,
  input: JSON.stringify(call.input, null, 2),
  text,
  source,
  recordedStep: null,
  ...extra,
});

/** Null `answer` hands the call to the simulator. Returns false when that call is no longer waiting. */
export async function answerCall(db: Database, id: string, callId: string, answer: { text: string; failed: boolean } | null): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [fork] = await tx.select().from(forks).where(eq(forks.id, id)).for("update");
    const call = fork?.pending.find((pending) => !pending.answer);
    if (fork?.status !== "waiting" || call?.id !== callId) return false;
    const cleaned = answer && { ...answer, text: new Redactor().text(answer.text) };
    const pending = fork.pending.map((item) => (item.id === callId ? { ...item, answer: cleaned, simulate: !cleaned } : item));
    const steps = cleaned ? [...fork.steps, answerStep(call, cleaned.text, cleaned.failed, "person")] : fork.steps;
    await tx.update(forks).set({ ...storable({ pending, steps }), status: "running", error: null, leasedUntil: null }).where(eq(forks.id, id));
    return true;
  });
}

export async function stopFork(db: Database, id: string): Promise<void> {
  await db.update(forks).set({ status: "stopped", leasedUntil: null }).where(and(eq(forks.id, id), inArray(forks.status, ["running", "waiting"])));
}

export async function resumeFork(db: Database, id: string): Promise<void> {
  await db.update(forks).set({ status: "running", error: null, leasedUntil: null }).where(and(eq(forks.id, id), inArray(forks.status, ["stopped", "error"])));
}

export async function setForkPublic(db: Database, id: string, isPublic: boolean): Promise<void> {
  await db.update(forks).set({ isPublic }).where(eq(forks.id, id));
}

export async function deleteFork(db: Database, id: string): Promise<void> {
  await db.delete(forks).where(eq(forks.id, id));
}
