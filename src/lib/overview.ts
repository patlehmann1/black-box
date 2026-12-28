import type { Signal } from "./trace/types";

const DAY_MS = 86_400_000;
const FEWEST_DAYS = 14;
const MOST_COLUMNS = 45;

export const FINDING_LABELS: Record<Signal["code"], string> = {
  check_left_failing: "Check left failing",
  ended_on_failure: "Last tool call failed",
  api_error: "Model API error",
  repeated_failure: "Repeated failure",
  loop: "Loop",
  interrupted: "Interrupted",
  denied: "Tool denied or stopped",
};

export interface RunFacts {
  startedAt: Date;
  needsReview: boolean;
  signals: Signal[];
  toolCount: number;
  errorCount: number;
  costUsd: number;
}

export interface Bucket {
  start: string;
  days: number;
  clean: number;
  needsReview: number;
}

export const isFindingCode = (value: string | undefined): value is Signal["code"] => value !== undefined && Object.hasOwn(FINDING_LABELS, value);

const startOfDay = (time: number) => Math.floor(time / DAY_MS) * DAY_MS;

/** The start of a window of whole UTC days that ends with today. */
export const daysBack = (days: number, now = Date.now()) => new Date(startOfDay(now) - (days - 1) * DAY_MS);

/** Counts runs per column. Columns widen from days to weeks to months so a long history still fits. */
export function bucketRuns(runs: RunFacts[], since: Date | null, now = Date.now()): Bucket[] {
  const today = startOfDay(now);
  const newest = runs.reduce((latest, run) => Math.max(latest, startOfDay(run.startedAt.getTime())), today);
  const oldest = runs.reduce((earliest, run) => Math.min(earliest, startOfDay(run.startedAt.getTime())), newest - (FEWEST_DAYS - 1) * DAY_MS);
  const first = since ? since.getTime() : oldest;
  const span = Math.round((newest - first) / DAY_MS) + 1;
  const days = [1, 7, 30].find((size) => span / size <= MOST_COLUMNS) ?? Math.ceil(span / MOST_COLUMNS);
  const count = Math.ceil(span / days);
  const start = newest - (count * days - 1) * DAY_MS;

  const buckets = Array.from({ length: count }, (_, index) => ({
    start: new Date(start + index * days * DAY_MS).toISOString(),
    days,
    clean: 0,
    needsReview: 0,
  }));
  for (const run of runs) {
    const bucket = buckets[Math.floor((run.startedAt.getTime() - start) / (days * DAY_MS))];
    if (bucket) bucket[run.needsReview ? "needsReview" : "clean"]++;
  }
  return buckets;
}

export function summarizeRuns(runs: RunFacts[]) {
  const total = (pick: (run: RunFacts) => number) => runs.reduce((sum, run) => sum + pick(run), 0);
  const findings = new Map<Signal["code"], number>();
  for (const run of runs) {
    for (const code of new Set(run.signals.map((signal) => signal.code))) findings.set(code, (findings.get(code) ?? 0) + 1);
  }
  return {
    runCount: runs.length,
    needsReview: runs.filter((run) => run.needsReview).length,
    toolCount: total((run) => run.toolCount),
    errorCount: total((run) => run.errorCount),
    costUsd: total((run) => run.costUsd),
    findings: [...findings].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count),
  };
}
