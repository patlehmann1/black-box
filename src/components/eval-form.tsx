"use client";

import { useState } from "react";
import { startEvalAction } from "@/app/actions";
import { plural } from "@/lib/format";
import { RUN_SETS, type RunSet } from "@/lib/evals/score";
import { EFFORTS, EVAL_MODELS, TRIALS } from "@/lib/evals/version";
import { INVESTIGATOR_PROMPT, INVESTIGATOR_PROMPTS, promptName } from "@/lib/investigator/prompts";
import { useFormAction } from "./use-form-action";

export function EvalForm({ counts }: { counts: Record<RunSet, number> }) {
  const { error, pending, onSubmit } = useFormAction(startEvalAction);
  const [kind, setKind] = useState("model");
  const [runs, setRuns] = useState<RunSet | "both">(counts.real ? "real" : "samples");
  const [model, setModel] = useState("claude-opus-5-6");
  const [effort, setEffort] = useState("medium");
  const [trials, setTrials] = useState("1");
  const [system, setSystem] = useState(INVESTIGATOR_PROMPT);
  const investigations = (runs === "both" ? counts.real + counts.samples : counts[runs]) * Number(trials);

  return (
    <form onSubmit={onSubmit} className="eval-form">
      <label htmlFor="eval-kind">Test</label>
      <select id="eval-kind" name="kind" value={kind} onChange={(event) => setKind(event.target.value)}>
        <option value="model">The investigator</option>
        <option value="rules">Automatic checks (free baseline)</option>
      </select>
      <label htmlFor="eval-runs">Runs</label>
      <select id="eval-runs" name="runs" value={runs} onChange={(event) => setRuns(event.target.value as RunSet | "both")}>
        <option value="real">{RUN_SETS.real} ({counts.real})</option>
        <option value="samples">{RUN_SETS.samples} ({counts.samples})</option>
        <option value="both">Both, scored separately ({counts.real + counts.samples})</option>
      </select>
      {kind === "model" && (
        <>
          <label htmlFor="eval-model">Model</label>
          <select id="eval-model" name="model" value={model} onChange={(event) => setModel(event.target.value)}>
            {Object.entries(EVAL_MODELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
          <label htmlFor="eval-effort">Effort</label>
          <select id="eval-effort" name="effort" value={effort} onChange={(event) => setEffort(event.target.value)}>
            {EFFORTS.map((level) => <option key={level}>{level}</option>)}
          </select>
          <label htmlFor="eval-trials">Tries per run</label>
          <select id="eval-trials" name="trials" value={trials} onChange={(event) => setTrials(event.target.value)}>
            {TRIALS.map((count) => <option key={count}>{count}</option>)}
          </select>
          <label htmlFor="eval-prompt">Prompt</label>
          <select id="eval-prompt" value={system} onChange={(event) => setSystem(event.target.value)}>
            {INVESTIGATOR_PROMPTS.toReversed().map((prompt) => <option key={prompt} value={prompt}>{promptName(prompt)}{prompt === INVESTIGATOR_PROMPT && " (current)"}</option>)}
            {!INVESTIGATOR_PROMPTS.includes(system) && <option value={system}>Custom prompt</option>}
          </select>
          <details>
            <summary>Read or edit the prompt</summary>
            <textarea name="system" aria-label="Investigator prompt" rows={14} value={system} onChange={(event) => setSystem(event.target.value)} />
          </details>
          <p>{plural(investigations, "investigation")}. Each one sends a labeled run to the Anthropic API and uses your API credit.</p>
        </>
      )}
      {error && <p className="trouble" role="alert">{error}</p>}
      <button className="primary" disabled={pending}>{pending ? "Starting" : "Run eval"}</button>
    </form>
  );
}
