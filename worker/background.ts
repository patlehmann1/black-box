import { exports } from "cloudflare:workers";
import type { Job } from "@/lib/jobs";

/** Workers cancel anything still running 30 seconds after the response, so each job gets its own Workflow. */
export async function runInBackground(jobs: Job[]): Promise<void> {
  await Promise.all(jobs.map((job) => exports.BackgroundJob.create({ params: job })));
}
