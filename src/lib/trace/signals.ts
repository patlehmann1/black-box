import type { RunPayload, Signal, Step as FullStep } from "./types";

export type CheckedStep = Pick<FullStep, "kind" | "status" | "agentId" | "toolName" | "input" | "text">;

export const CHECK_COMMAND =
  /\b(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|build|lint|typecheck)|npx\s+(?:tsc|jest|vitest|eslint)|dotnet\s+(?:test|build)|pytest|go\s+(?:test|build)|cargo\s+(?:test|build|clippy)|make\s+(?:test|check))\b/;

const LOOP_LENGTH = 3;

/** Finds failure patterns that need no model. They point at where to look and do not claim a root cause. */
export function detectSignals(steps: CheckedStep[], endState: RunPayload["endState"]): Signal[] {
  const signals: Signal[] = [];
  const tools = steps.flatMap((step, index) => (step.kind === "tool" ? [{ step, index }] : []));

  const apiErrors = indexesOf(steps, (step) => step.kind === "assistant" && step.status === "error");
  if (apiErrors.length) {
    signals.push({
      code: "api_error",
      severity: endState === "api_error" ? "fail" : "warn",
      title: endState === "api_error" ? "Stopped by a model API error" : "Hit a model API error and carried on",
      steps: apiErrors,
    });
  }

  const latestCheck = new Map<string, { step: CheckedStep; index: number }>();
  for (const tool of tools) {
    const command = shellCommand(tool.step);
    if (command && CHECK_COMMAND.test(command)) latestCheck.set(command, tool);
  }
  const failingChecks = [...latestCheck.values()].filter(({ step }) => step.status === "error");
  if (failingChecks.length) {
    signals.push({
      code: "check_left_failing",
      severity: "fail",
      title: "Ended with a test, build, or lint command still failing",
      steps: failingChecks.map(({ index }) => index),
    });
  }

  const lastTool = tools.filter(({ step }) => !step.agentId).at(-1);
  if (lastTool?.step.status === "error" && !failingChecks.some(({ index }) => index === lastTool.index)) {
    signals.push({ code: "ended_on_failure", severity: "fail", title: "The last tool call failed", steps: [lastTool.index] });
  }

  const calls = new Map<string, { step: CheckedStep; index: number }[]>();
  for (const tool of tools) {
    const key = JSON.stringify([tool.step.agentId, tool.step.toolName, tool.step.input]);
    calls.set(key, [...(calls.get(key) ?? []), tool]);
  }
  for (const group of calls.values()) {
    const failures = group.filter(({ step }) => step.status === "error");
    const name = group[0].step.toolName;
    if (failures.length > 1) {
      signals.push({
        code: "repeated_failure",
        severity: "warn",
        title: `The same ${name} call failed ${failures.length} times`,
        steps: failures.map(({ index }) => index),
      });
    } else if (
      group.length >= LOOP_LENGTH &&
      group.every(({ step }) => step.status === "ok" && step.text === group[0].step.text)
    ) {
      signals.push({
        code: "loop",
        severity: "warn",
        title: `The same ${name} call returned the same result ${group.length} times`,
        steps: group.map(({ index }) => index),
      });
    }
  }

  const interruptions = indexesOf(
    steps,
    (step) => step.kind === "system" && step.text.startsWith("[Request interrupted by user"),
  );
  if (interruptions.length) {
    signals.push({ code: "interrupted", severity: "warn", title: "Interrupted by the user", steps: interruptions });
  }

  const denials = indexesOf(steps, (step) => step.status === "denied");
  if (denials.length) {
    signals.push({ code: "denied", severity: "warn", title: "A tool call was denied or stopped", steps: denials });
  }

  return signals.sort((a, b) => Number(b.severity === "fail") - Number(a.severity === "fail"));
}

function indexesOf(steps: CheckedStep[], matches: (step: CheckedStep) => boolean): number[] {
  return steps.flatMap((step, index) => (matches(step) ? [index] : []));
}

export function shellCommand(step: Pick<CheckedStep, "toolName" | "input">): string | null {
  if (!step.input || (step.toolName !== "Bash" && step.toolName !== "PowerShell")) return null;
  try {
    const command = (JSON.parse(step.input) as { command?: unknown }).command;
    return typeof command === "string" ? command.trim() : null;
  } catch {
    return null;
  }
}
