import { z } from "zod";

export const outcomeSchema = z.enum(["succeeded", "partly_succeeded", "failed", "unclear"]);
export type Outcome = z.infer<typeof outcomeSchema>;

export const OUTCOME_LABELS: Record<Outcome, string> = {
  succeeded: "Succeeded",
  partly_succeeded: "Partly succeeded",
  failed: "Failed",
  unclear: "Unclear",
};

export function describeOutcomes(outcomes: Outcome[]): string {
  const [first, ...rest] = outcomes.map((outcome) => OUTCOME_LABELS[outcome]);
  return [first, ...rest.map((label) => label.toLowerCase())].join(" or ");
}

const stepIndex = z.number().int().describe("Index of a recorded step");

export const reportSchema = z.object({
  outcome: outcomeSchema.describe("How the run turned out for the user"),
  summary: z.string().describe("Two or three plain sentences: what was asked, and how it turned out"),
  rootCause: z
    .object({
      step: stepIndex.describe("The step where the run first went wrong, not where the damage showed up"),
      explanation: z.string().describe("What went wrong there and how it led to the outcome"),
    })
    .nullable()
    .describe("Null when nothing went wrong or the recording does not show why"),
  evidence: z
    .array(
      z.object({
        step: stepIndex,
        quote: z.string().describe("Short exact quote copied from that step"),
        meaning: z.string().describe("What the quote shows"),
      }),
    )
    .describe("One to six quotes that support the outcome and root cause"),
  prevention: z.array(z.string()).describe("Up to three concrete changes that would prevent this, most useful first"),
  confidence: z.enum(["low", "medium", "high"]),
});

export type Report = z.infer<typeof reportSchema>;

export interface ReadableStep {
  index: number;
  input: string | null;
  text: string;
}

const normalize = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** Lists every claim in the report that the recording does not back up. */
export function findUngroundedClaims(report: Report, steps: ReadableStep[]): string[] {
  const problems: string[] = [];
  const byIndex = new Map(steps.map((step) => [step.index, step]));

  if (report.rootCause && !byIndex.has(report.rootCause.step)) {
    problems.push(`rootCause.step ${report.rootCause.step} does not exist.`);
  }
  if (report.evidence.length === 0) problems.push("evidence is empty. Quote at least one step.");
  for (const { step: index, quote } of report.evidence) {
    const step = byIndex.get(index);
    if (!step) {
      problems.push(`Evidence cites step ${index}, which does not exist.`);
      continue;
    }
    const wanted = normalize(quote);
    const found = [step.text, step.input ?? "", decodedInput(step.input)].some((text) => normalize(text).includes(wanted));
    if (!wanted || !found) problems.push(`The quote for step ${index} is not in that step: "${quote.slice(0, 120)}"`);
  }
  return problems;
}

/** Tool input is stored as JSON, where newlines and quotes are escaped. A model may quote the plain form. */
function decodedInput(input: string | null): string {
  if (!input) return "";
  try {
    return Object.values(JSON.parse(input) as object)
      .map((value) => (typeof value === "string" ? value : JSON.stringify(value)))
      .join("\n");
  } catch {
    return "";
  }
}
