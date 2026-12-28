"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { formatDuration, formatTokens } from "@/lib/format";
import type { StepPreview } from "@/lib/runs";
import { stepLabel } from "./step-text";

const GUTTER = 72;
const RIGHT = 12;
const CONTEXT = { top: 14, height: 64 };
const TIME = { top: 98, height: 48 };
const ROWS = { top: 164, height: 18 };
const HEIGHT = ROWS.top + ROWS.height * 4 + 6;

const EVENT_ROWS: { label: string; kinds: StepPreview["kind"][] }[] = [
  { label: "You", kinds: ["user"] },
  { label: "Agent", kinds: ["assistant", "thinking"] },
  { label: "Tools", kinds: ["tool"] },
  { label: "Harness", kinds: ["system"] },
];

const SHORTEST_MS = 100;
const TIME_TICKS = [1_000, 60_000];

interface Props {
  steps: StepPreview[];
  selected: number;
  onSelect: (index: number) => void;
}

export function StripChart({ steps, selected, onSelect }: Props) {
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
        height={HEIGHT}
        role="img"
        aria-label={`Timeline of ${steps.length} steps showing context size, tool time, and who acted. The step list below has the same information.`}
        onPointerMove={(event) => {
          setHovered(stepAt(event));
          if (event.buttons === 1) onSelect(stepAt(event));
        }}
        onPointerLeave={() => setHovered(null)}
        onPointerDown={(event) => onSelect(stepAt(event))}
      >
        {marks}
        {hovered !== null && <line className="crosshair" x1={center(hovered)} x2={center(hovered)} y1={4} y2={HEIGHT} />}
        <g className="playhead" transform={`translate(${center(selected)} 0)`}>
          <line y1={6} y2={HEIGHT} />
          <path d="M-6 0H6L0 9Z" />
        </g>
      </svg>
      {shown && (
        <div className="tooltip" style={center(shown.index) > width / 2 ? { right: width - center(shown.index) + 10 } : { left: center(shown.index) + 10 }}>
          <strong>Step {shown.index}</strong> {stepLabel(shown)}
          {shown.durationMs !== null && <span>{formatDuration(shown.durationMs)}</span>}
          {shown.contextTokens !== null && <span>{formatTokens(shown.contextTokens)} tokens in context</span>}
        </div>
      )}
    </div>
  );
}

function Marks({ steps, slot, width }: { steps: StepPreview[]; slot: number; width: number }) {
  const peak = steps.reduce((most, step) => Math.max(most, step.contextTokens ?? 0), 0);
  const longest = steps.reduce((most, step) => Math.max(most, step.durationMs ?? 0), 1_000);
  const markWidth = Math.max(1, Math.min(8, slot - 2));
  const left = (index: number) => GUTTER + (index + 0.5) * slot - markWidth / 2;
  const right = width - RIGHT;

  const contextFloor = CONTEXT.top + CONTEXT.height;
  let area = `M${GUTTER} ${contextFloor}`;
  let level = contextFloor;
  for (const step of steps) {
    // Subagents have their own context, which would make the main agent's line jump.
    if (step.contextTokens !== null && !step.agentId && peak) level = contextFloor - (step.contextTokens / peak) * CONTEXT.height;
    area += `L${GUTTER + step.index * slot} ${level}L${GUTTER + (step.index + 1) * slot} ${level}`;
  }
  area += `L${right} ${contextFloor}Z`;

  const timeFloor = TIME.top + TIME.height;
  // Rounded because server and browser logarithms can differ in the last digit, which breaks hydration.
  const timeHeight = (ms: number) =>
    Math.max(2, Math.round((Math.log(Math.max(ms, SHORTEST_MS) / SHORTEST_MS) / Math.log(longest / SHORTEST_MS)) * TIME.height * 10) / 10);

  return (
    <>
      <text x={0} y={CONTEXT.top + 10}>Context</text>
      <text x={0} y={CONTEXT.top + 26} className="scale">{formatTokens(peak)} max</text>
      <line className="grid" x1={GUTTER} x2={right} y1={CONTEXT.top} y2={CONTEXT.top} />
      <line className="grid" x1={GUTTER} x2={right} y1={contextFloor} y2={contextFloor} />
      <path className="context-area" d={area} />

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
        <text key={row.label} x={0} y={ROWS.top + index * ROWS.height + 12}>{row.label}</text>
      ))}

      {steps.map((step) => {
        const trouble = step.status === "error" || step.status === "denied";
        const row = EVENT_ROWS.findIndex(({ kinds }) => kinds.includes(step.kind));
        const y = ROWS.top + row * ROWS.height;
        return (
          <g key={step.index} className={trouble ? "mark-trouble" : "mark"}>
            {step.durationMs !== null && (
              <rect x={left(step.index)} y={timeFloor - timeHeight(step.durationMs)} width={markWidth} height={timeHeight(step.durationMs)} />
            )}
            <rect x={left(step.index)} y={trouble ? y : y + 4} width={markWidth} height={trouble ? 16 : 8} />
          </g>
        );
      })}
    </>
  );
}

const formatTick = (ms: number) => (ms < 60_000 ? `${ms / 1000} s` : `${ms / 60_000} min`);
