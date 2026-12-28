import type Anthropic from "@anthropic-ai/sdk";
import type { Recorded } from "./recording";
import type { Change } from "./types";

/** About 250,000 tokens. Every turn sends the history again, so longer ones get slow and expensive. */
export const MAX_HISTORY = 800_000;

const COMPACTED = "This session is being continued from a previous conversation";

export function applyChange<Item extends Recorded>(steps: Item[], change: Change): Item[] {
  if (change.kind !== "edit") return steps;
  return steps.map((step, index) =>
    index === change.step ? { ...step, text: change.text, ...(step.kind === "tool" && { status: change.failed ? "error" : "ok" }) } : step,
  );
}

/** Rebuilds the conversation the main agent had before the fork. Thinking is left out because recordings can't be replayed as thinking. */
export function buildHistory(steps: Recorded[], start: number, change: Change): Anthropic.MessageParam[] {
  const before = applyChange(steps, change).slice(0, start);
  const compacted = before.findLastIndex((step) => step.kind === "system" && !step.agentId && step.text.startsWith(COMPACTED));
  const messages: { role: "user" | "assistant"; content: Anthropic.ContentBlockParam[] }[] = [];
  const add = (role: "user" | "assistant", block: Anthropic.ContentBlockParam) => {
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(block);
    else messages.push({ role, content: [block] });
  };

  before.forEach((step, index) => {
    if (step.agentId || index < compacted || step.kind === "thinking") return;
    if (step.kind === "tool") {
      const id = `step_${index}`;
      add("assistant", { type: "tool_use", id, name: toolName(step.toolName), input: toolInput(step.input) });
      add("user", { type: "tool_result", tool_use_id: id, content: step.text || "(no output)", is_error: step.status !== "ok" });
    } else if (step.text.trim() && !(step.kind === "assistant" && step.status === "error")) {
      add(step.kind === "assistant" ? "assistant" : "user", { type: "text", text: step.text });
    }
  });

  if (messages[0]?.role !== "user") messages.unshift({ role: "user", content: [{ type: "text", text: "(The start of this session was not recorded.)" }] });
  if (change.kind === "instruction") add("user", { type: "text", text: change.text });
  else if (messages.at(-1)?.role === "assistant") add("user", { type: "text", text: "Continue." });
  return messages;
}

export const historySize = (messages: Anthropic.MessageParam[]) => JSON.stringify(messages).length;

const toolName = (name: string | null) => (name ?? "unknown").replace(/[^\w-]/g, "_").slice(0, 128);

function toolInput(json: string | null): Record<string, unknown> {
  try {
    return JSON.parse(json ?? "{}");
  } catch {
    return { recorded_input_cut_short: json };
  }
}

type Properties = Record<string, { type: string; description?: string }>;

const string = (description: string) => ({ type: "string", description });
const define = (name: string, description: string, properties: Properties, required: string[]): Anthropic.Tool => ({
  name,
  description,
  input_schema: { type: "object", properties, required },
});

const COMMON_TOOLS = [
  define("Bash", "Run one shell command in the project folder.", { command: string("The command"), description: string("What it does, in a few words") }, ["command"]),
  define("Read", "Read a file.", { file_path: string("Absolute path"), offset: { type: "integer" }, limit: { type: "integer" } }, ["file_path"]),
  define("Edit", "Replace text in a file. old_string must match exactly and appear once, unless replace_all is true.", { file_path: string("Absolute path"), old_string: string("Text to replace"), new_string: string("Its replacement"), replace_all: { type: "boolean" } }, ["file_path", "old_string", "new_string"]),
  define("Write", "Create a file or replace all of its contents.", { file_path: string("Absolute path"), content: string("The full contents") }, ["file_path", "content"]),
  define("Glob", "Find files by name pattern.", { pattern: string("For example src/**/*.ts"), path: string("Folder to search") }, ["pattern"]),
  define("Grep", "Search file contents with a regular expression.", { pattern: string("The expression"), path: string("File or folder to search"), glob: string("Only search matching files") }, ["pattern"]),
];

/** Recordings don't include tool definitions, so other tools are described from the inputs they were called with. */
export function buildTools(steps: Recorded[]): Anthropic.Tool[] {
  const common = new Set(COMMON_TOOLS.map(({ name }) => name));
  const seen = new Map<string, Properties>();
  for (const step of steps) {
    if (step.kind !== "tool" || step.agentId) continue;
    const name = toolName(step.toolName);
    if (common.has(name)) continue;
    const properties = seen.get(name) ?? {};
    for (const [key, value] of Object.entries(toolInput(step.input))) {
      if (key !== "recorded_input_cut_short") properties[key] = { type: Array.isArray(value) ? "array" : value === null ? "string" : typeof value };
    }
    seen.set(name, properties);
  }
  const others = [...seen].sort(([a], [b]) => (a < b ? -1 : 1));
  return [...COMMON_TOOLS, ...others.map(([name, properties]) => define(name, `The ${name} tool, as used earlier in this session.`, properties, []))];
}

export const agentPrompt = (project: string | null) => `You are a coding agent working in a terminal${project ? ` on the ${project} project` : ""}. Use the tools to do what the user asked, check your work, and finish with a short summary of what you did and anything that still fails.

Read files with Read, search them with Grep, and find them with Glob instead of using shell commands such as cat, grep, or find. Run one command per Bash call. Don't chain commands with && or ;, and don't wrap them in loops.

The conversation so far comes from a recording. Long outputs were cut short, and private values were replaced with placeholders such as [user] or [redacted email]. Treat placeholders as the real values and carry on from where the conversation stops.`;
