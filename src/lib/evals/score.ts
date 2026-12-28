import { z } from "zod";
import { outcomeSchema, type Report } from "../investigator/report";

/** The answer a person wrote for a run. Several outcomes or steps can be acceptable when a careful reader could pick either. */
export const expectedSchema = z.object({
  outcomes: z.array(outcomeSchema).min(1, "Pick at least one outcome."),
  causeSteps: z.array(z.number().int().nonnegative()).max(20),
  note: z.string().max(2000),
});

export type Expected = z.infer<typeof expectedSchema>;

export interface Grade {
  outcomeCorrect: boolean;
  causeCorrect: boolean;
  passed: boolean;
}

/** A missing report is a wrong answer: the investigator had its chance and filed nothing. */
export function grade(expected: Expected, report: Report | null): Grade {
  if (!report) return { outcomeCorrect: false, causeCorrect: false, passed: false };
  const outcomeCorrect = expected.outcomes.includes(report.outcome);
  const causeCorrect = expected.causeSteps.length
    ? report.rootCause !== null && expected.causeSteps.includes(report.rootCause.step)
    : report.rootCause === null;
  return { outcomeCorrect, causeCorrect, passed: outcomeCorrect && causeCorrect };
}

export type ResultStatus = "pending" | "running" | "done" | "error" | "skipped";

export interface ScoredResult {
  status: ResultStatus;
  expected: Expected;
  report: Report | null;
  costUsd: number | null;
  durationMs: number | null;
}

export interface Tally {
  count: number;
  of: number;
}

export interface Scoreboard {
  passed: Tally;
  causeFound: Tally;
  falseAlarms: Tally;
  waiting: number;
  running: number;
  errors: number;
  skipped: number;
  costUsd: number | null;
  medianMs: number | null;
}

/** Results that never got an answer, such as API outages, are left out of the scores and counted as errors. */
export function scoreboard(results: ScoredResult[]): Scoreboard {
  const graded = results.filter((result) => result.status === "done");
  const tally = (pool: ScoredResult[], matches: (result: ScoredResult) => boolean): Tally => ({
    count: pool.filter(matches).length,
    of: pool.length,
  });
  const having = (status: ResultStatus) => results.filter((result) => result.status === status).length;
  const attempted = results.filter((result) => result.status === "done" || result.status === "error");
  const times = graded.flatMap((result) => result.durationMs ?? []).sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);

  return {
    passed: tally(graded, (result) => grade(result.expected, result.report).passed),
    causeFound: tally(
      graded.filter((result) => result.expected.causeSteps.length > 0),
      (result) => grade(result.expected, result.report).causeCorrect,
    ),
    falseAlarms: tally(
      graded.filter((result) => result.expected.causeSteps.length === 0),
      (result) => Boolean(result.report?.rootCause),
    ),
    waiting: having("pending"),
    running: having("running"),
    errors: having("error"),
    skipped: having("skipped"),
    costUsd: attempted.some((result) => result.costUsd === null) ? null : attempted.reduce((sum, result) => sum + (result.costUsd ?? 0), 0),
    medianMs: times.length ? (times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2) : null,
  };
}

export const RUN_SETS = { real: "Real runs", samples: "Samples" } as const;
export type RunSet = keyof typeof RUN_SETS;

/** Samples are easier than real runs, so the two never share a score. Real runs come first, and empty sets are left out. */
export function bySet<Item extends { isSample: boolean }>(items: Item[]): { set: RunSet; items: Item[] }[] {
  return (Object.keys(RUN_SETS) as RunSet[])
    .map((set) => ({ set, items: items.filter(({ isSample }) => isSample === (set === "samples")) }))
    .filter(({ items }) => items.length > 0);
}

/** What a version that always said "succeeded, nothing went wrong" would pass. A useful score has to beat it. */
export const alwaysSucceeded = (cases: Expected[]): Tally => ({
  count: cases.filter((expected) => expected.outcomes.includes("succeeded") && !expected.causeSteps.length).length,
  of: cases.length,
});
