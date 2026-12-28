import { z } from "zod";
import { promptName } from "../investigator/prompts";

/** What was tested: the checks that need no model, or the investigator with a given model, effort, and prompt. */
export type Version =
  | { kind: "rules" }
  | { kind: "model"; model: string; effort: Effort; system: string; promptId: string };

export const EVAL_MODELS = {
  "claude-opus-5-6": "Opus 5.6",
  "claude-sonnet-5-6": "Sonnet 5.6",
  "claude-haiku-5-5": "Haiku 5.5",
} as const;

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export const TRIALS = [1, 3] as const;

const runs = z.enum(["real", "samples", "both"]);

export const evalRequestSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rules"), runs }),
  z.object({
    kind: z.literal("model"),
    runs,
    model: z.enum(Object.keys(EVAL_MODELS) as [keyof typeof EVAL_MODELS]),
    effort: z.enum(EFFORTS),
    trials: z.coerce.number().refine((value) => TRIALS.some((trials) => trials === value)),
    system: z.string().trim().min(1, "The prompt is empty.").max(20_000),
  }),
]);

export type EvalRequest = z.infer<typeof evalRequestSchema>;

export function versionLabel(version: Version): string {
  if (version.kind === "rules") return "Automatic checks";
  const model = EVAL_MODELS[version.model as keyof typeof EVAL_MODELS] ?? version.model;
  return `${model}, ${version.effort} effort`;
}

export function versionDetail(version: Version): string {
  if (version.kind === "rules") return "Baseline, no model";
  return `${promptName(version.system)} (${version.promptId})`;
}
