import { CircleCheck, CircleDot, TriangleAlert } from "lucide-react";
import type { Run } from "@/lib/db/schema";

export function RunStatus({ run }: { run: Pick<Run, "needsReview" | "signals"> }) {
  if (run.needsReview) return <span className="status status-fail"><TriangleAlert aria-hidden="true" />Needs review</span>;
  if (run.signals.length) return <span className="status status-warn"><CircleDot aria-hidden="true" />Has notes</span>;
  return <span className="status status-ok"><CircleCheck aria-hidden="true" />Nothing flagged</span>;
}
