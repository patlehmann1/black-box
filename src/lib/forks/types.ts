import { z } from "zod";
import { EFFORTS, EVAL_MODELS } from "../evals/version";
import type { Step } from "../trace/types";

export const FORK_MODELS: Record<string, string> = {
  ...EVAL_MODELS,
  "claude-opus-5-5": "Opus 5.5",
  "claude-sonnet-5-5": "Sonnet 5.5",
  "claude-fable-5-2": "Fable 5.2",
};

/** What the person altered before the rerun. A retry alters nothing, which shows how much a run varies by chance. */
export type Change =
  | { kind: "retry"; step: number }
  | { kind: "instruction"; step: number; text: string }
  | { kind: "edit"; step: number; text: string; failed: boolean };

/** Who answers a tool call that the recording has no result for. */
export type NewCalls = "simulate" | "ask";

export type ForkStatus = "running" | "waiting" | "done" | "stopped" | "error" | "failed";

export type ResultSource = "recorded" | "simulated" | "person";

export type ForkStep = Pick<Step, "kind" | "status" | "agentId" | "toolName" | "input" | "text"> & {
  source: ResultSource | null;
  /** The original step whose result was reused. */
  recordedStep: number | null;
  /** What a simulated result made up, or null when it all follows from the recording. Missing on older forks. */
  invented?: string | null;
};

export interface PendingCall {
  id: string;
  name: string;
  input: unknown;
  /** Set when the person asks for this one call to be simulated. */
  simulate?: boolean;
  answer: { text: string; failed: boolean } | null;
}

const text = z.string().max(20_000);

export const forkRequestSchema = z
  .object({
    step: z.coerce.number().int().nonnegative(),
    kind: z.enum(["retry", "instruction", "edit"]),
    text: text.default(""),
    failed: z.literal("on").optional(),
    model: z.string().refine((model) => model in FORK_MODELS, "Pick a model from the list."),
    effort: z.enum(EFFORTS),
    newCalls: z.enum(["simulate", "ask"]),
  })
  .refine((request) => request.kind !== "instruction" || request.text.trim(), "Write the instruction first.");

export type ForkRequest = z.infer<typeof forkRequestSchema>;

export const answerSchema = z.object({ callId: z.string().min(1), text, failed: z.literal("on").optional() });
