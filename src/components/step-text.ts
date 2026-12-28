import type { StepPreview } from "@/lib/runs";

const KIND_LABELS: Record<StepPreview["kind"], string> = {
  user: "You",
  assistant: "Agent",
  thinking: "Thinking",
  tool: "Tool",
  system: "Harness",
};

const STATUS_LABELS: Record<StepPreview["status"], string> = {
  ok: "",
  error: "failed",
  denied: "denied or stopped",
  no_result: "no result recorded",
};

type Labelled = Pick<StepPreview, "kind" | "status" | "agentId" | "toolName">;

export function stepLabel(step: Labelled): string {
  const name = step.kind === "tool" ? toolLabel(step.toolName ?? "Tool") : KIND_LABELS[step.kind];
  const status = STATUS_LABELS[step.status];
  return `${step.agentId ? "Subagent " : ""}${name}${status && `, ${status}`}`;
}

/** MCP tools are named mcp__server__tool. */
export function toolLabel(name: string): string {
  const [prefix, server, ...tool] = name.split("__");
  return prefix === "mcp" && tool.length ? `${tool.join("__")} (${server})` : name;
}

/** Tool previews are cut-off JSON, so pull out the first value instead of parsing. */
export function stepPreviewText(step: Pick<StepPreview, "kind" | "preview">): string {
  if (step.kind !== "tool") return step.preview;
  return step.preview
    .replace(/^\{\s*"[^"]+":\s*"?/, "")
    .split(/",?\n/)[0]
    .replace(/"?\s*\}$/, "")
    .replaceAll("\\n", " ")
    .replaceAll('\\"', '"');
}
