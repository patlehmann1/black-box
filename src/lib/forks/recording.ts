import { createHash } from "node:crypto";
import type { Step } from "../trace/types";
import { CHECK_COMMAND, shellCommand } from "../trace/signals";

export type Call = Pick<Step, "toolName" | "input" | "status">;

const READ_ONLY_TOOLS = new Set(["Read", "Grep", "Glob", "LS", "WebFetch", "WebSearch", "TodoWrite", "ToolSearch", "BashOutput"]);
const READ_ONLY_COMMAND = /^(?:cat|ls|head|tail|grep|rg|wc|pwd|git\s+(?:status|diff|log|show))\b/;
const SHELL_SYNTAX = /[;&|<>`$()\n]/;
const WRITE_FLAG = /\s--?(?:fix|write|update\S*|output\S*|w|u|o)\b/;

function parse(input: string | null): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(input ?? "");
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Two calls with the same key ask for the same thing. Null when the recorded input was cut short. */
export function callKey(call: Pick<Call, "toolName" | "input">): string | null {
  const input = parse(call.input);
  if (!input) return null;
  const command = shellCommand(call);
  return JSON.stringify(command === null ? [call.toolName, sorted(input)] : [call.toolName, command]);
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== "object") return value;
  return Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, item]) => [key, sorted(item)]);
}

/** Anything not known to be harmless counts as a change, so doubt costs a reused result and never a wrong one. */
export function mayChangeFiles(call: Call): boolean {
  if (call.status === "denied") return false;
  if (READ_ONLY_TOOLS.has(call.toolName ?? "")) return false;
  const command = shellCommand(call);
  if (command === null || SHELL_SYNTAX.test(command) || WRITE_FLAG.test(command)) return true;
  return !READ_ONLY_COMMAND.test(command) && command.search(CHECK_COMMAND) !== 0;
}

/** Stands for every change made so far, in order. Equal values mean the project should look the same. */
export function applyCall(state: string, call: Call): string {
  if (!mayChangeFiles(call)) return state;
  return createHash("sha256").update(`${state}\n${callKey(call) ?? `${call.toolName}\n${call.input}`}`).digest("hex");
}

export type Recorded = Pick<Step, "kind" | "status" | "agentId" | "toolName" | "input" | "text">;

/**
 * Finds a recorded result that still holds for a call the rerun makes.
 *
 * The same call is not enough. A test run recorded after one fix says nothing about a different fix,
 * so every change made before the call has to match too.
 */
export function findRecorded(original: Recorded[], start: number, rerun: (Call & { recordedStep: number | null })[], call: Pick<Call, "toolName" | "input">): number | null {
  const wanted = callKey(call);
  if (!wanted) return null;

  const replayed = (steps: Recorded[]) => steps.filter((step) => step.kind === "tool").reduce(applyCall, "");
  const now = rerun.reduce(applyCall, replayed(original.slice(0, start)));
  const used = new Set(rerun.map((step) => step.recordedStep));

  let state = "";
  const matches: number[] = [];
  original.forEach((step, index) => {
    if (step.kind !== "tool") return;
    if (state === now && !step.agentId && step.status !== "no_result" && callKey(step) === wanted) matches.push(index);
    state = applyCall(state, step);
  });
  return matches.find((index) => index >= start && !used.has(index)) ?? matches.at(-1) ?? null;
}
