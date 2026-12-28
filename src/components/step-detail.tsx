"use client";

import { useEffect, useState } from "react";
import type { StoredStep } from "@/lib/db/schema";
import { formatCost, formatDuration } from "@/lib/format";
import { stepLabel } from "./step-text";

type Loaded = Omit<StoredStep, "startedAt"> & { startedAt: string };

export function StepDetail({ runId, index }: { runId: string; index: number }) {
  const [step, setStep] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/runs/${runId}/steps/${index}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Step request failed with ${response.status}`);
        setStep(await response.json());
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [runId, index]);

  if (failed) return <div className="detail"><p>This step didn&apos;t load. Select it again to retry.</p></div>;
  if (!step) return <div className="detail" aria-busy="true" />;

  const facts = [
    `${step.startedAt.slice(11, 19)} UTC`,
    step.durationMs !== null && `${formatDuration(step.durationMs)}, including any wait for approval`,
    step.contextTokens !== null && `${step.contextTokens.toLocaleString("en-US")} tokens in context`,
    step.outputTokens !== null && `${step.outputTokens.toLocaleString("en-US")} tokens written`,
    step.costUsd !== null && formatCost(step.costUsd),
  ].filter(Boolean);

  return (
    <article className="detail">
      <h3 className={step.status === "error" || step.status === "denied" ? "trouble" : undefined}>
        Step {step.index}: {stepLabel(step)}
      </h3>
      <p className="detail-facts">{facts.join(" / ")}</p>
      {step.input && (
        <>
          <h4>Input</h4>
          <ToolInput json={step.input} />
          <h4>Output</h4>
        </>
      )}
      <pre>{step.text || (step.kind === "tool" ? "No output" : "")}</pre>
    </article>
  );
}

function ToolInput({ json }: { json: string }) {
  let fields: [string, unknown][] | null = null;
  try {
    fields = Object.entries(JSON.parse(json) as object);
  } catch {
    // Long inputs are cut short when recorded and no longer parse.
  }
  if (!fields) return <pre>{json}</pre>;
  return (
    <dl className="tool-input">
      {fields.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd><pre>{typeof value === "string" ? value : JSON.stringify(value, null, 2)}</pre></dd>
        </div>
      ))}
    </dl>
  );
}
