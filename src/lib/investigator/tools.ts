import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { StoredStep } from "../db/schema";
import { findUngroundedClaims, reportSchema, type Report } from "./report";

const PAGE_SIZE = 100;
const PREVIEW_LENGTH = 160;
const MAX_MATCHES = 40;

export interface Desk {
  report: Report | null;
  trail: string[];
}

export function createTools(steps: StoredStep[], desk: Desk) {
  const last = steps.length - 1;

  return [
    betaZodTool({
      name: "list_steps",
      description: `List steps in order, one line each with a short preview. Returns up to ${PAGE_SIZE} steps from the given index.`,
      inputSchema: z.object({ from: z.number().int().min(0) }),
      run: async ({ from }) => {
        const page = steps.slice(from, from + PAGE_SIZE);
        if (!page.length) throw new Error(`The last step is ${last}.`);
        const end = from + page.length - 1;
        desk.trail.push(`Listed steps ${from} to ${end}`);
        const more = end < last ? `\nMore steps follow. Continue from ${end + 1}.` : "\nEnd of the run.";
        return page.map(describeStep).join("\n") + more;
      },
    }),
    betaZodTool({
      name: "read_step",
      description: "Read everything recorded for one step: tool input, output, status, and timing.",
      inputSchema: z.object({ index: z.number().int().min(0) }),
      run: async ({ index }) => {
        const step = steps[index];
        if (!step) throw new Error(`The last step is ${last}.`);
        desk.trail.push(`Read step ${index}`);
        return [
          describeStep(step),
          step.input && `<input>\n${step.input}\n</input>`,
          `<${step.kind === "tool" ? "output" : "text"}>\n${step.text}\n</${step.kind === "tool" ? "output" : "text"}>`,
        ]
          .filter(Boolean)
          .join("\n");
      },
    }),
    betaZodTool({
      name: "search_steps",
      description: "Find steps whose input or output contains the text. Case-insensitive, no wildcards.",
      inputSchema: z.object({ text: z.string().min(2) }),
      run: async ({ text }) => {
        const needle = text.toLowerCase();
        const matches = steps.filter((step) => `${step.input ?? ""}\n${step.text}`.toLowerCase().includes(needle));
        desk.trail.push(`Searched for "${text.slice(0, 80)}"`);
        if (!matches.length) return "No steps match.";
        const extra = matches.length > MAX_MATCHES ? `\n${matches.length - MAX_MATCHES} more matches not shown.` : "";
        return matches.slice(0, MAX_MATCHES).map(describeStep).join("\n") + extra;
      },
    }),
    betaZodTool({
      name: "submit_report",
      description: "File the finished report. Quotes are checked against the recording, and a report that fails is returned for correction.",
      inputSchema: reportSchema,
      run: async (report) => {
        const problems = findUngroundedClaims(report, steps);
        if (problems.length) {
          desk.trail.push("Report sent back: a citation did not match the recording");
          throw new Error(`Report not accepted.\n${problems.join("\n")}`);
        }
        desk.trail.push("Filed the report");
        desk.report = report;
        return "Report accepted.";
      },
    }),
  ];
}

export function describeStep(step: StoredStep): string {
  const who = step.agentId ? "subagent " : "";
  const what = step.kind === "tool" ? `tool ${step.toolName}` : step.kind;
  const status = step.status === "ok" ? "" : ` [${step.status}]`;
  const duration = step.durationMs === null ? "" : ` (${(step.durationMs / 1000).toFixed(1)}s)`;
  const preview = `${step.input ?? ""} ${step.kind === "tool" ? "=> " : ""}${step.text}`.replace(/\s+/g, " ").trim();
  return `#${step.index} ${who}${what}${status}${duration}: ${preview.slice(0, PREVIEW_LENGTH).toWellFormed()}`;
}
