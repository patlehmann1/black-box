import { after } from "next/server";
import { getDb } from "./db";
import { runJob, type Job } from "./jobs";

/** The Cloudflare build swaps this file for worker/background.ts. */
export async function runInBackground(jobs: Job[]): Promise<void> {
  after(async () => {
    const db = await getDb();
    await Promise.all(jobs.map((job) => runJob(db, job)));
  });
}
