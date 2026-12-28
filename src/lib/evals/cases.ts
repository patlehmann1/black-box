import { asc, eq } from "drizzle-orm";
import type { Database } from "../db";
import { evalCases, runs } from "../db/schema";
import type { Expected } from "./score";

type Writer = Pick<Database, "insert">;

export async function saveCase(db: Writer, runId: string, tape: string, expected: Expected): Promise<void> {
  const values = { expected, tape, updatedAt: new Date() };
  await db.insert(evalCases).values({ runId, ...values }).onConflictDoUpdate({ target: evalCases.runId, set: values });
}

export async function deleteCase(db: Database, runId: string): Promise<void> {
  await db.delete(evalCases).where(eq(evalCases.runId, runId));
}

export async function getCase(db: Database, runId: string) {
  const [found] = await selectCases(db).where(eq(evalCases.runId, runId));
  return found ?? null;
}

export async function listCases(db: Database) {
  return selectCases(db).orderBy(asc(runs.title));
}

export const withStaleness = <Case extends { tape: string; currentTape: string }>(found: Case) => ({ ...found, stale: found.tape !== found.currentTape });

function selectCases(db: Database) {
  return db
    .select({ runId: evalCases.runId, title: runs.title, isSample: runs.isSample, expected: evalCases.expected, tape: evalCases.tape, currentTape: runs.tape })
    .from(evalCases)
    .innerJoin(runs, eq(runs.id, evalCases.runId))
    .$dynamic();
}
