"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatDuration, formatTokens } from "@/lib/format";
import type { Report } from "@/lib/investigator/report";
import type { StepPreview } from "@/lib/runs";
import { stepLabel } from "./step-text";

const GUTTER = 84;
const RIGHT = 16;
const CONTEXT = { top: 18, height: 76 };
const TIME = { top: 116, height: 52 };
const ROWS = { top: 186, height: 22 };

const EVENT_ROWS: { label: string; kinds: StepPreview["kind"][] }[] = [
  { label: "You", kinds: ["user"] },
  { label: "Agent", kinds: ["assistant", "thinking"] },
  { label: "Tools", kinds: ["tool"] },
  { label: "Harness", kinds: ["system"] },
];

const REPORT_ROW = ROWS.top + EVENT_ROWS.length * ROWS.height;

const SHORTEST_MS = 100;
const TIME_TICKS = [1_000, 60_000];

interface Props {
  steps: StepPreview[];
  report: Report | null;
  selected: number;
  playing: boolean;
  onSelect: (index: number) => void;
}

export function StripChart({ steps, report, selected, playing, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [hovered, setHovered] = useState<number | null>(null);

  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const height = REPORT_ROW + (report ? ROWS.height : 0) + 6;
  const cause = report?.rootCause?.step ?? null;
  const evidence = new Set(report?.evidence.map(({ step }) => step));
  const slot = (width - GUTTER - RIGHT) / steps.length;
  const center = (index: number) => GUTTER + (index + 0.5) * slot;

  const marks = useMemo(() => <Marks steps={steps} slot={slot} width={width} />, [steps, slot, width]);

  const stepAt = (event: PointerEvent<SVGSVGElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    return Math.min(steps.length - 1, Math.max(0, Math.floor((x - GUTTER) / slot)));
  };

  const shown = hovered === null ? null : steps[hovered];
  return (
    <div className="strip-chart" ref={container}>
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`Timeline of ${steps.length} steps showing context size, tool time, and who acted.${cause === null ? "" : ` The run went wrong at step ${cause}.`} The step list below has the same information.`}
        onPointerMove={(event) => {
          setHovered(stepAt(event));
          if (event.buttons === 1) onSelect(stepAt(event));
        }}
        onPointerLeave={() => setHovered(null)}
        onPointerDown={(event) => onSelect(stepAt(event))}
      >
        <rect className="selected-step" x={GUTTER + selected * slot} y={0} width={slot} height={height} />
        {marks}
        {playing && <rect className="unplayed" x={center(selected)} y={0} width={Math.max(0, width - RIGHT - center(selected))} height={height} />}
        {hovered !== null && <line className="crosshair" x1={center(hovered)} x2={center(hovered)} y1={4} y2={height} />}
        <g className={playing ? "playhead playing" : "playhead"} style={{ transform: `translateX(${center(selected)}px)` }}>
          <line y1={8} y2={height} />
          <path d="M-7 0H7V6L0 13L-7 6Z" />
        </g>
        {report && (
          <g>
            <text x={0} y={REPORT_ROW + 13}>Report</text>
            {[...evidence].filter((index) => index !== cause).map((index) => (
              <circle key={index} className="mark-evidence" cx={center(index)} cy={REPORT_ROW + 9} r={4} />
            ))}
            {cause !== null && <path className="mark-cause" d={`M${center(cause)} ${REPORT_ROW + 1}l8 8l-8 8l-8 -8Z`} />}
          </g>
        )}
      </svg>
      {shown && (
        <div className="tooltip" style={center(shown.index) > width / 2 ? { right: width - center(shown.index) + 10 } : { left: center(shown.index) + 10 }}>
          <strong>Step {shown.index}</strong> {stepLabel(shown)}
          {shown.durationMs !== null && <span>{formatDuration(shown.durationMs)}</span>}
          {shown.contextTokens !== null && <span>{formatTokens(shown.contextTokens)} tokens in context</span>}
          {shown.index === cause ? <span>Where it went wrong</span> : evidence.has(shown.index) && <span>Cited as evidence</span>}
        </div>
      )}
    </div>
  );
}

function Marks({ steps, slot, width }: { steps: StepPreview[]; slot: number; width: number }) {
  const peak = steps.reduce((most, step) => Math.max(most, step.contextTokens ?? 0), 0);
  const longest = steps.reduce((most, step) => Math.max(most, step.durationMs ?? 0), 1_000);
  const markWidth = Math.max(1, Math.min(10, slot - 2));
  const blockWidth = slot > 4 ? slot - 2 : Math.max(1, slot);
  const left = (index: number) => GUTTER + (index + 0.5) * slot - markWidth / 2;
  const right = width - RIGHT;

  const contextFloor = CONTEXT.top + CONTEXT.height;
  let line = "";
  let level = contextFloor;
  for (const step of steps) {
    // Subagents have their own context, which would make the main agent's line jump.
    if (step.contextTokens !== null && !step.agentId && peak) level = contextFloor - (step.contextTokens / peak) * CONTEXT.height;
    line += `${line ? "L" : "M"}${GUTTER + step.index * slot} ${level}L${GUTTER + (step.index + 1) * slot} ${level}`;
  }
  const area = `${line}L${right} ${contextFloor}L${GUTTER} ${contextFloor}Z`;

  const timeFloor = TIME.top + TIME.height;
  // Rounded because server and browser logarithms can differ in the last digit, which breaks hydration.
  const timeHeight = (ms: number) =>
    Math.max(2, Math.round((Math.log(Math.max(ms, SHORTEST_MS) / SHORTEST_MS) / Math.log(longest / SHORTEST_MS)) * TIME.height * 10) / 10);

  return (
    <>
      <defs>
        <linearGradient id="context-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--ink)" stopOpacity="0.28" />
          <stop offset="1" stopColor="var(--ink)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <text x={0} y={CONTEXT.top + 10}>Context</text>
      <text x={0} y={CONTEXT.top + 26} className="scale">{formatTokens(peak)} max</text>
      <line className="grid" x1={GUTTER} x2={right} y1={CONTEXT.top} y2={CONTEXT.top} />
      <line className="grid" x1={GUTTER} x2={right} y1={contextFloor} y2={contextFloor} />
      <path fill="url(#context-fill)" d={area} />
      <path className="context-line" d={line} />

      <text x={0} y={TIME.top + 10}>Tool time</text>
      <text x={0} y={TIME.top + 26} className="scale">log scale</text>
      {TIME_TICKS.filter((tick) => tick <= longest).map((tick) => (
        <g key={tick}>
          <line className="grid" x1={GUTTER} x2={right} y1={timeFloor - timeHeight(tick)} y2={timeFloor - timeHeight(tick)} />
          <text className="scale" x={right} y={timeFloor - timeHeight(tick) - 3} textAnchor="end">{formatTick(tick)}</text>
        </g>
      ))}
      <line className="grid" x1={GUTTER} x2={right} y1={timeFloor} y2={timeFloor} />

      {EVENT_ROWS.map((row, index) => (
        <g key={row.label}>
          <text x={0} y={ROWS.top + index * ROWS.height + 13}>{row.label}</text>
          <rect className="lane" x={GUTTER} y={ROWS.top + index * ROWS.height} width={right - GUTTER} height={ROWS.height - 4} />
        </g>
      ))}

      {steps.map((step) => {
        const trouble = step.status === "error" || step.status === "denied";
        const row = EVENT_ROWS.findIndex(({ kinds }) => kinds.includes(step.kind));
        const y = ROWS.top + row * ROWS.height;
        return (
          <g key={step.index} className={trouble ? "mark-trouble" : `mark-${step.kind}`}>
            {step.durationMs !== null && (
              <rect x={left(step.index)} y={timeFloor - timeHeight(step.durationMs)} width={markWidth} height={timeHeight(step.durationMs)} rx={Math.min(2, markWidth / 3)} />
            )}
            <rect x={GUTTER + step.index * slot + (slot - blockWidth) / 2} y={trouble ? y - 3 : y + 3} width={blockWidth} height={trouble ? 24 : 12} rx={Math.min(3, blockWidth / 3)} />
          </g>
        );
      })}
    </>
  );
}

const formatTick = (ms: number) => (ms < 60_000 ? `${ms / 1000} s` : `${ms / 60_000} min`);
