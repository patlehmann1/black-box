"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Investigation } from "@/lib/db/schema";
import type { StepPreview } from "@/lib/runs";
import type { Signal } from "@/lib/trace/types";
import { InvestigationPanel } from "./investigation-panel";
import { StepDetail } from "./step-detail";
import { stepLabel, stepPreviewText } from "./step-text";
import { StripChart } from "./strip-chart";

const PLAY_INTERVAL_MS = 700;

interface Props {
  runId: string;
  steps: StepPreview[];
  signals: Signal[];
  investigation: Investigation | null;
  initialStep: number;
  investigateAction: (() => Promise<void>) | null;
}

export function RunView({ runId, steps, signals, investigation, initialStep, investigateAction }: Props) {
  const [selected, setSelected] = useState(initialStep);
  const [playing, setPlaying] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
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

  useEffect(() => {
    if (!isPlaying) return;
    const timer = setTimeout(() => setSelected((step) => Math.min(step + 1, last)), PLAY_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [isPlaying, selected, last]);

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
    <>
      <section className="findings">
        <div>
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
        </div>
        <InvestigationPanel investigation={investigation} action={investigateAction} onSelect={jump} />
      </section>

      <section className="replay" ref={player} aria-label="Replay">
        <StripChart steps={steps} selected={selected} onSelect={select} />
        <div className="controls">
          <button onClick={() => (isPlaying ? setPlaying(false) : (selected === last && setSelected(0), setPlaying(true)))}>
            {isPlaying ? "Pause" : "Play"}
          </button>
          <button onClick={() => select(selected - 1)} disabled={selected === 0}>Previous</button>
          <button onClick={() => select(selected + 1)} disabled={selected === last}>Next</button>
          <button onClick={() => nextTrouble && select(nextTrouble.index)} disabled={!nextTrouble}>Next failure</button>
          <input
            type="range"
            min={0}
            max={last}
            value={selected}
            onChange={(event) => select(Number(event.target.value))}
            aria-label="Step"
            aria-valuetext={`Step ${selected} of ${last}, ${stepLabel(steps[selected])}`}
          />
        </div>
        <div className="reader">
          <ol className="steps" ref={list} aria-label="Steps">
            {steps.map((step) => (
              <li key={step.index}>
                <button className={`step ${step.status}`} aria-current={step.index === selected ? "step" : undefined} onClick={() => select(step.index)}>
                  <span className="step-index">{step.index}</span>
                  <span className="step-label">{stepLabel(step)}</span>
                  <span className="step-preview">{stepPreviewText(step)}</span>
                </button>
              </li>
            ))}
          </ol>
          <StepDetail key={selected} runId={runId} index={selected} />
        </div>
      </section>
    </>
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
