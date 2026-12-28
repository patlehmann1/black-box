import type { Tally } from "@/lib/evals/score";

export function Score({ tally, bad }: { tally: Tally; bad?: boolean }) {
  if (!tally.of) return <span className="score">None yet</span>;
  return (
    <span className={bad && tally.count ? "score score-bad" : "score"}>
      <span><strong>{tally.count}</strong> of {tally.of}</span>
      <i><b style={{ width: `${(tally.count / tally.of) * 100}%` }} /></i>
    </span>
  );
}
