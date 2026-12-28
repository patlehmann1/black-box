"use client";

import { useWorker } from "./use-worker";

export function ForkWorker({ forkId }: { forkId: string }) {
  const failed = useWorker(`/api/forks/${forkId}/work`);
  return (
    <p className="scanning fork-progress" role="status">
      The agent is working. Keep this page open, because it drives the rerun.
      {failed && <span className="trouble"> The last request failed. Trying again.</span>}
    </p>
  );
}
