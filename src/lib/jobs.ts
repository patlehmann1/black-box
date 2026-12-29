import { eq } from "drizzle-orm";
import type { Database } from "./db";
import { evalResults, forks } from "./db/schema";
import { runResult } from "./evals/evals";
import { advanceFork } from "./forks/rerun";
import { investigate } from "./investigator/agent";
import { finishInvestigation, getRun, getSteps } from "./runs";

/** Work that calls a model and outlives the request that started it. Ids only, because Cloudflare stores each job. */
export type Job = { kind: "investigation"; id: string; runId: string } | { kind: "eval"; id: string } | { kind: "fork"; id: string };

export async function runJob(db: Database, job: Job): Promise<void> {
  if (job.kind === "investigation") {
    const run = await getRun(db, job.runId, true);
    if (run) await finishInvestigation(db, job.id, await investigate(run, await getSteps(db, run.id)));
  } else if (job.kind === "eval") {
    const [result] = await db.select().from(evalResults).where(eq(evalResults.id, job.id));
    if (result?.status === "running") await runResult(db, result);
  } else {
    const [fork] = await db.select().from(forks).where(eq(forks.id, job.id));
    const run = fork?.status === "running" && (await getRun(db, fork.runId, true));
    if (run) await advanceFork(db, run, fork);
  }
}
