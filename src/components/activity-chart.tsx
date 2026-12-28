"use client";

import { useState } from "react";
import { formatDay, plural } from "@/lib/format";
import type { Bucket } from "@/lib/overview";

const DAY_MS = 86_400_000;

function label({ start, days }: Bucket): string {
  const first = new Date(start);
  if (days === 1) return formatDay(first);
  return `${formatDay(first)} to ${formatDay(new Date(first.getTime() + (days - 1) * DAY_MS))}`;
}

export function ActivityChart({ buckets }: { buckets: Bucket[] }) {
  const [hovered, setHovered] = useState<number | null>(null);
  const peak = Math.max(2, ...buckets.map(({ clean, needsReview }) => clean + needsReview));
  const shown = hovered === null ? null : buckets[hovered];
  const position = hovered === null ? 0 : ((hovered + 0.5) / buckets.length) * 100;

  return (
    <div className="activity">
      <div className="activity-plot" onPointerLeave={() => setHovered(null)}>
        <span className="activity-peak">{peak}</span>
        <ul>
          {buckets.map((bucket, index) => (
            <li
              key={bucket.start}
              onPointerEnter={() => setHovered(index)}
              aria-label={`${label(bucket)}: ${bucket.clean} not flagged, ${bucket.needsReview} needing review`}
            >
              {bucket.needsReview > 0 && <i className="bar-fail" style={{ height: `${(bucket.needsReview / peak) * 100}%` }} />}
              {bucket.clean > 0 && <i className="bar-clean" style={{ height: `${(bucket.clean / peak) * 100}%` }} />}
            </li>
          ))}
        </ul>
        {shown && (
          <div className="tooltip" style={position > 50 ? { right: `${100 - position}%` } : { left: `${position}%` }}>
            <strong>{label(shown)}</strong>
            <span>{plural(shown.clean + shown.needsReview, "run")}</span>
            <span>{shown.needsReview} needing review</span>
          </div>
        )}
      </div>
      <div className="activity-axis" aria-hidden="true">
        <span>{label(buckets[0])}</span>
        <span>{label(buckets[buckets.length - 1])}</span>
      </div>
    </div>
  );
}
