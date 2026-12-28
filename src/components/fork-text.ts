import type { Change, ForkStatus } from "@/lib/forks/types";

export function describeChange(change: Change): string {
  if (change.kind === "retry") return `Retry from step ${change.step}`;
  if (change.kind === "instruction") return `New instruction at step ${change.step}`;
  return `Edited step ${change.step}`;
}

export const FORK_STATUS: Record<ForkStatus, string> = {
  running: "Running",
  waiting: "Needs your answer",
  done: "Finished",
  stopped: "Stopped",
  error: "Interrupted",
  failed: "Cut short",
};
