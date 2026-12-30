"use client";

import { FastForward, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Investigation } from "@/lib/db/schema";
import type { StepPreview } from "@/lib/runs";
import type { Signal } from "@/lib/trace/types";
import { EvalLabel, type LabelControls } from "./eval-label";
import { ForkPanel, type ForkControls } from "./fork-panel";
import { InvestigationPanel } from "./investigation-panel";
import { StepDetail } from "./step-detail";
import { stepLabel, stepPreviewText } from "./step-text";
import { StripChart } from "./strip-chart";
import { Verdict } from "./verdict";

const PLAY_INTERVAL_MS = 700;
const SPEEDS = [1, 2, 4];

interface Props {
  runId: string;
  steps: StepPreview[];
  signals: Signal[];
  investigation: Investigation | null;
  initialStep: number;
  investigateAction: (() => Promise<void>) | null;
  label: LabelControls | null;
  fork: ForkControls;
}

export function RunView({ runId, steps, signals, investigation, initialStep, investigateAction, label, fork }: Props) {
  const [selected, setSelected] = useState(initialStep);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const list = useRef<HTMLOListElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
  const report = investigation?.report ?? null;
  const isPlaying = playing && selected < last;

  const select = useCallback((index: number) => {
    setPlaying(false);
    setSelected(index);
  }, []);

  const jump = useCallback(
    (index: number) => {
      select(index);
      player.current?.scrollIntoView({ block: "start" });
    },
    [select],
  );

  const togglePlay = useCallback(() => {
    if (isPlaying) return setPlaying(false);
    if (selected === last) setSelected(0);
    setPlaying(true);
  }, [isPlaying, selected, last]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || target.closest("input, textarea, select, summary, a")) return;
      if (event.key === " " && target.closest("button")) return;
      if (event.key === "ArrowLeft") select(Math.max(0, selected - 1));
      else if (event.key === "ArrowRight") select(Math.min(last, selected + 1));
      else if (event.key === " ") togglePlay();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [select, selected, last, togglePlay]);

  useEffect(() => {
    if (!isPlaying) return;
    const timer = setTimeout(() => setSelected((step) => Math.min(step + 1, last)), PLAY_INTERVAL_MS / speed);
    return () => clearTimeout(timer);
  }, [isPlaying, selected, last, speed]);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("step", String(selected));
    window.history.replaceState(window.history.state, "", url);

    const container = list.current;
    const row = container?.children[selected] as HTMLElement | undefined;
    if (!container || !row) return;
    const above = row.offsetTop < container.scrollTop;
    const below = row.offsetTop + row.offsetHeight > container.scrollTop + container.clientHeight;
    if (above || below) container.scrollTop = row.offsetTop - container.clientHeight / 3;
  }, [selected]);

  const nextTrouble = steps.find((step) => step.index > selected && (step.status === "error" || step.status === "denied"));

  return (
    <div className="replay" ref={player}>
      {report && <Verdict report={report} coveredSteps={investigation!.stepCount} stepCount={steps.length} onSelect={select} />}
      <section className="panel player" aria-label="Replay">
        <StripChart steps={steps} report={report} selected={selected} playing={isPlaying} onSelect={select} />
        <div className="controls">
          <button className="play" onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
            {isPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
          </button>
          <button onClick={() => select(selected - 1)} disabled={selected === 0} aria-label="Previous step"><SkipBack aria-hidden="true" /></button>
          <button onClick={() => select(selected + 1)} disabled={selected === last} aria-label="Next step"><SkipForward aria-hidden="true" /></button>
          <button onClick={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])} aria-label={`Playback speed ${speed}x`}>{speed}x</button>
          <input
            type="range"
            min={0}
            max={last}
            value={selected}
            onChange={(event) => select(Number(event.target.value))}
            aria-label="Step"
            aria-valuetext={`Step ${selected} of ${last}, ${stepLabel(steps[selected])}`}
          />
          <span className="position">{selected} / {last}</span>
          <button className="next-failure" onClick={() => nextTrouble && select(nextTrouble.index)} disabled={!nextTrouble}>
            <FastForward aria-hidden="true" />Next failure
          </button>
        </div>
      </section>

      <div className="workbench">
        <div className="findings">
          <section className="panel">
            <h2>Automatic checks</h2>
            {signals.length === 0 && <p>Nothing flagged. These checks look for known patterns, so a quiet run can still be wrong.</p>}
            <ul className="signals">
              {signals.map((signal, index) => (
                <li key={index}>
                  <span className={signal.severity === "fail" ? "trouble" : undefined}>{signal.title}</span>
                  <StepLinks steps={signal.steps} onSelect={jump} />
                </li>
              ))}
            </ul>
          </section>
          <InvestigationPanel investigation={investigation} flagged={signals.length > 0} action={investigateAction} onSelect={jump} />
          <ForkPanel runId={runId} steps={steps} selected={selected} controls={fork} />
          {label && <EvalLabel controls={label} selected={selected} />}
        </div>
        <section className="panel reader" aria-label="Recorded steps">
          <ol className="steps" ref={list} aria-label="Steps">
            {steps.map((step) => (
              <li key={step.index}>
                <button className={`step kind-${step.kind} ${step.status}`} aria-current={step.index === selected ? "step" : undefined} onClick={() => select(step.index)}>
                  <span className="step-index">{step.index}</span>
                  <span className="step-label">{stepLabel(step)}</span>
                  <span className="step-preview">{stepPreviewText(step)}</span>
                </button>
              </li>
            ))}
          </ol>
          <StepDetail key={selected} runId={runId} index={selected} />
        </section>
      </div>
    </div>
  );
}

const MAX_LINKS = 6;

function StepLinks({ steps, onSelect }: { steps: number[]; onSelect: (index: number) => void }) {
  return (
    <span className="step-links">
      {steps.slice(0, MAX_LINKS).map((index) => (
        <button key={index} className="link" onClick={() => onSelect(index)}>
          Step {index}
        </button>
      ))}
      {steps.length > MAX_LINKS && <span>and {steps.length - MAX_LINKS} more</span>}
    </span>
  );
}
