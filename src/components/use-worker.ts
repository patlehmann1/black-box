"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const TICK_MS = 3000;

/** Drives background work from the open page, so no single request has to outlive the host's time limit. */
export function useWorker(url: string) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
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
  }, [url, router]);

  return failed;
}
