import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import handler from "vinext/server/fetch-handler";
import { runJob, type Job } from "@/lib/jobs";
import { getDb } from "./db";

export class BackgroundJob extends WorkflowEntrypoint<unknown, Job> {
  async run(event: WorkflowEvent<Job>, step: WorkflowStep) {
    // No retries, because each attempt pays for model calls. The app already lets the owner try again.
    await step.do("run", { retries: { limit: 0, delay: 0 }, timeout: "10 minutes" }, async () => runJob(await getDb(), event.payload));
  }
}

export default handler;
