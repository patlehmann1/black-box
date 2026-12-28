import { z } from "zod";
import { expectedSchema } from "../evals/score";

export const MAX_TEXT = 8_000;

export const stepSchema = z.object({
  kind: z.enum(["user", "assistant", "thinking", "tool", "system"]),
  status: z.enum(["ok", "error", "denied", "no_result"]),
  agentId: z.string().max(200).nullable(),
  toolName: z.string().max(300).nullable(),
  input: z.string().max(MAX_TEXT + 100).nullable(),
  text: z.string().max(MAX_TEXT + 100),
  startedAt: z.iso.datetime(),
  durationMs: z.number().int().nonnegative().nullable(),
  model: z.string().max(200).nullable(),
  contextTokens: z.number().int().nonnegative().nullable(),
  outputTokens: z.number().int().nonnegative().nullable(),
  costUsd: z.number().nonnegative().nullable(),
});

export const runPayloadSchema = z.object({
  source: z.literal("claude-code"),
  externalId: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  project: z.string().max(200).nullable(),
  endState: z.enum(["finished", "interrupted", "api_error"]),
  unpricedMessages: z.number().int().nonnegative(),
  isSample: z.boolean().default(false),
  steps: z.array(stepSchema).min(1).max(20_000),
  expected: expectedSchema.optional(),
}).refine((run) => (run.expected?.causeSteps ?? []).every((step) => step < run.steps.length), "The label names a step that does not exist.");

export type Step = z.infer<typeof stepSchema>;
export type RunPayload = z.infer<typeof runPayloadSchema>;

export interface Signal {
  code: "api_error" | "check_left_failing" | "ended_on_failure" | "repeated_failure" | "loop" | "interrupted" | "denied";
  severity: "fail" | "warn";
  title: string;
  steps: number[];
}
