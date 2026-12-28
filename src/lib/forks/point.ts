import type { Step } from "../trace/types";
import type { Change } from "./types";

type Placed = Pick<Step, "kind" | "agentId">;

const isAgentTurn = (step: Placed) => step.kind === "assistant" || step.kind === "thinking";

/**
 * The first step the rerun replaces.
 *
 * Prompts and edited steps stay in the conversation, so the rerun starts after them. Otherwise the agent
 * redoes the step, starting from the beginning of that turn, because the API can't continue half a reply.
 */
export function forkStart(steps: Placed[], { kind, step }: Pick<Change, "kind" | "step">): number {
  const target = steps[step];
  if (kind === "edit" || target.kind === "user" || target.kind === "system") return step + 1;
  let start = step;
  for (let index = step - 1; index >= 0; index--) {
    if (steps[index].agentId) continue;
    if (!isAgentTurn(steps[index])) break;
    start = index;
  }
  return start;
}

/** Where the original stops being comparable: the next prompt, which the rerun never receives. */
export function originalEnd(steps: Placed[], start: number): number {
  const next = steps.findIndex((step, index) => index >= start && step.kind === "user" && !step.agentId);
  return next === -1 ? steps.length : next;
}

export const canEdit = (step: Placed) => step.kind === "user" || step.kind === "tool";
