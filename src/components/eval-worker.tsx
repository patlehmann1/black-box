"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const TICK_MS = 3000;

/** Drives a running eval from the open page, so no single request has to outlive the host's time limit. */
export function EvalWorker({ evalId, finished, total }: { evalId: string; finished: number; total: number }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const response = await fetch(`/api/evals/${evalId}/work`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
        setFailed(!response.ok);
      } catch {
        setFailed(true);
      }
      if (stopped) return;
      router.refresh();
      timer = setTimeout(tick, TICK_MS);
    };
    timer = setTimeout(tick, 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [evalId, router]);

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
