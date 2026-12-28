import { describe, expect, it } from "vitest";
import { bucketRuns, daysBack, summarizeRuns, type RunFacts } from "./overview";

const now = Date.parse("2026-12-28T15:00:00Z");
const run = (startedAt: string, needsReview = false): RunFacts => ({
  startedAt: new Date(startedAt),
  needsReview,
  signals: needsReview ? [1, 2].map((step) => ({ code: "api_error", severity: "fail", title: "Stopped", steps: [step] })) : [],
  toolCount: 4,
  errorCount: 1,
  costUsd: 0.5,
});
const counted = (runs: RunFacts[], since: Date | null) => bucketRuns(runs, since, now).reduce((sum, bucket) => sum + bucket.clean + bucket.needsReview, 0);

describe("bucketRuns", () => {
  it("gives a seven-day window seven columns ending today", () => {
    const buckets = bucketRuns([run("2026-12-28T01:00:00Z"), run("2026-12-22T00:00:00Z", true)], daysBack(7, now), now);
    expect(buckets).toHaveLength(7);
    expect(buckets[0]).toMatchObject({ start: "2026-12-22T00:00:00.000Z", needsReview: 1 });
    expect(buckets[6].clean).toBe(1);
  });

  it.each(["2026-12-20T05:00:00Z", "2026-08-01T05:00:00Z", "2024-01-01T05:00:00Z", "2015-01-01T05:00:00Z"])("keeps every run when the history starts at %s", (oldest) => {
    const runs = [run(oldest), run("2026-12-28T14:00:00Z")];
    expect(counted(runs, null)).toBe(2);
    expect(bucketRuns(runs, null, now).length).toBeLessThanOrEqual(45);
  });

  it("still draws a window when there are no runs", () => {
    expect(bucketRuns([], null, now)).toHaveLength(14);
  });
});

describe("summarizeRuns", () => {
  it("counts a finding once per run", () => {
    const summary = summarizeRuns([run("2026-12-28T01:00:00Z", true), run("2026-12-27T01:00:00Z", true), run("2026-12-26T01:00:00Z")]);
    expect(summary).toMatchObject({ runCount: 3, needsReview: 2, toolCount: 12, errorCount: 3, costUsd: 1.5 });
    expect(summary.findings).toEqual([{ code: "api_error", count: 2 }]);
  });
});
