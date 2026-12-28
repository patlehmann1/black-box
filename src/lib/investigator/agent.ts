import Anthropic from "@anthropic-ai/sdk";
import type { Run, StoredStep } from "../db/schema";
import { estimateCost } from "../trace/pricing";
import type { Effort } from "../evals/version";
import { describeError } from "../model-errors";
import { INVESTIGATOR_PROMPT } from "./prompts";
import type { Report } from "./report";
import { createTools, type Desk } from "./tools";

export const INVESTIGATOR_MODEL = "claude-opus-5-6";

const MAX_TURNS = 30;
const TIME_LIMIT_MS = 4.5 * 60_000;

export interface InvestigatorConfig {
  model: string;
  effort: Effort;
  system: string;
  /** Lets another model answer when this one declines. Evals turn it off so a score belongs to one model. */
  fallback: boolean;
}

export const DEFAULT_INVESTIGATOR: InvestigatorConfig = {
  model: INVESTIGATOR_MODEL,
  effort: "medium",
  system: INVESTIGATOR_PROMPT,
  fallback: true,
};

export interface InvestigationResult {
  report: Report | null;
  trail: string[];
  error: string | null;
  /** True when the API or server failed, so the result says nothing about the investigator. */
  outage: boolean;
  costUsd: number | null;
}

export async function investigate(run: Run, steps: StoredStep[], config = DEFAULT_INVESTIGATOR, client?: Anthropic): Promise<InvestigationResult> {
  const desk: Desk = { report: null, trail: [] };
  let costUsd: number | null = 0;
  let reminded = false;
  let error: string | null = null;
  let outage = false;

  const signals = run.signals.map((signal) => `- ${signal.title} (steps ${signal.steps.slice(0, 20).join(", ")})`).join("\n");

  try {
    const runner = (client ?? new Anthropic()).beta.messages.toolRunner(
      {
        model: config.model,
        max_tokens: 16_000,
        max_iterations: MAX_TURNS,
        thread: false,
        ...(config.fallback && { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" }),
        cache_control: { type: "ephemeral" },
        output_config: { effort: config.effort },
        system: config.system,
        tools: createTools(steps, desk),
        messages: [
          {
            role: "user",
            content: `Investigate this run. It has ${steps.length} steps, numbered 0 to ${steps.length - 1}.\n\n<title>${run.title}</title>\n\nAutomatic checks flagged:\n${signals || "Nothing."}`,
          },
        ],
      },
      { signal: AbortSignal.timeout(TIME_LIMIT_MS) },
    );

    for await (const message of runner) {
      const cost = estimateCost(message.model, message.usage);
      costUsd = cost === null || costUsd === null ? null : costUsd + cost;

      if (message.stop_reason === "refusal") {
        error = "The model declined to investigate this run.";
        break;
      }
      if (message.stop_reason === "max_tokens") {
        error = "The model ran out of room before finishing.";
        break;
      }
      if (message.stop_reason === "tool_use") {
        await runner.generateToolResponse();
        if (desk.report) break;
      } else if (!reminded) {
        reminded = true;
        runner.pushMessages(
          { role: "assistant", content: message.content },
          { role: "user", content: "File your findings with submit_report." },
        );
      }
    }
    if (!desk.report) error ??= "The investigator stopped without filing a report.";
  } catch (cause) {
    error = describeError(cause);
    outage = !(cause instanceof Anthropic.APIUserAbortError);
  }

  return { report: desk.report, trail: desk.trail, error: desk.report ? null : error, outage: !desk.report && outage, costUsd };
}
