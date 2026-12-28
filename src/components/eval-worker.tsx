"use client";

import { useWorker } from "./use-worker";

export function EvalWorker({ evalId, finished, total }: { evalId: string; finished: number; total: number }) {
  const failed = useWorker(`/api/evals/${evalId}/work`);
  return (
    <div className="eval-progress" role="status">
      <progress value={finished} max={total} aria-label="Investigations finished" />
      <p>
        {finished} of {total} finished. Keep this page open, because it starts each investigation.
        {failed && <span className="trouble"> The last request failed. Trying again.</span>}
      </p>
    </div>
  );
}
