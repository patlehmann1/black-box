"use client";

import { GitFork } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { StoredStep } from "@/lib/db/schema";
import { EFFORTS } from "@/lib/evals/version";
import type { ForkSummary } from "@/lib/forks/forks";
import { canEdit, forkStart } from "@/lib/forks/point";
import { FORK_MODELS, type Change } from "@/lib/forks/types";
import type { StepPreview } from "@/lib/runs";
import { describeChange, FORK_STATUS } from "./fork-text";
import { stepLabel } from "./step-text";
import { useFormAction } from "./use-form-action";

export interface ForkControls {
  forks: ForkSummary[];
  /** The original's model, when it can be used for a rerun. */
  defaultModel: string | null;
  create: ((previous: string | null, form: FormData) => Promise<string | null>) | null;
}

export function ForkPanel({ runId, steps, selected, controls }: { runId: string; steps: StepPreview[]; selected: number; controls: ForkControls }) {
  const { forks, create } = controls;
  const [forkFrom, setForkFrom] = useState<number | null>(null);
  if (!create && !forks.length) return null;

  return (
    <section className="panel fork-panel">
      <h2>Fork and rerun</h2>
      {forks.length > 0 && (
        <ul className="fork-list">
          {forks.map((fork) => (
            <li key={fork.id}>
              <Link href={`/runs/${runId}/forks/${fork.id}`}>{describeChange(fork.change)}</Link>
              <span>{FORK_MODELS[fork.model] ?? fork.model}, {FORK_STATUS[fork.status].toLowerCase()}</span>
            </li>
          ))}
        </ul>
      )}
      {create && forkFrom === null && (
        <>
          {!forks.length && <p>Go back to any step, change something, and see what the agent does instead. No real commands run.</p>}
          {steps[selected].agentId ? (
            <p>Subagent steps can&apos;t be forked yet. Pick a step from the main agent.</p>
          ) : (
            <button onClick={() => setForkFrom(selected)}><GitFork aria-hidden="true" />Fork from step {selected}</button>
          )}
        </>
      )}
      {create && forkFrom !== null && (
        <ForkForm key={forkFrom} runId={runId} steps={steps} from={forkFrom} defaultModel={controls.defaultModel} create={create} onCancel={() => setForkFrom(null)} />
      )}
    </section>
  );
}

interface FormProps {
  runId: string;
  steps: StepPreview[];
  from: number;
  defaultModel: string | null;
  create: NonNullable<ForkControls["create"]>;
  onCancel: () => void;
}

function ForkForm({ runId, steps, from, defaultModel, create, onCancel }: FormProps) {
  const step = steps[from];
  const isTool = step.kind === "tool";
  const { error, pending, onSubmit } = useFormAction(create);
  const [kind, setKind] = useState<Change["kind"]>(canEdit(step) ? "edit" : "instruction");
  const [instruction, setInstruction] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const [failed, setFailed] = useState(isTool && step.status !== "ok");
  const [loadError, setLoadError] = useState(false);
  const [model, setModel] = useState(defaultModel ?? "claude-opus-5-6");
  const [effort, setEffort] = useState("medium");
  const [newCalls, setNewCalls] = useState("simulate");

  useEffect(() => {
    if (!canEdit(step)) return;
    const controller = new AbortController();
    fetch(`/api/runs/${runId}/steps/${step.index}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Step request failed with ${response.status}`);
        setEdited(((await response.json()) as StoredStep).text);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError(true);
      });
    return () => controller.abort();
  }, [runId, step]);

  const start = forkStart(steps, { kind, step: from });
  const history = steps.slice(0, start).findLast((earlier) => earlier.contextTokens !== null && !earlier.agentId)?.contextTokens;

  return (
    <form onSubmit={onSubmit} className="fork-form">
      <p>From step {from}: {stepLabel(step)}</p>
      <input type="hidden" name="step" value={from} />
      <label htmlFor="fork-kind">What changes</label>
      <select id="fork-kind" name="kind" value={kind} onChange={(event) => setKind(event.target.value as Change["kind"])}>
        {canEdit(step) && <option value="edit">{isTool ? "What this tool returned" : "This prompt"}</option>}
        <option value="instruction">Add an instruction here</option>
        <option value="retry">Nothing, just try again</option>
      </select>
      {kind === "edit" && (
        <>
          <label htmlFor="fork-edit">{isTool ? "New result" : "New prompt"}</label>
          <textarea id="fork-edit" name="text" rows={8} maxLength={20_000} disabled={edited === null} value={edited ?? ""} placeholder={loadError ? "" : "Loading"} onChange={(event) => setEdited(event.target.value)} />
          {loadError && <p className="trouble">This step didn&apos;t load. Cancel and try again.</p>}
          {isTool && <label className="check"><input type="checkbox" name="failed" checked={failed} onChange={(event) => setFailed(event.target.checked)} />The call failed</label>}
        </>
      )}
      {kind === "instruction" && (
        <>
          <label htmlFor="fork-instruction">Instruction</label>
          <textarea id="fork-instruction" name="text" rows={4} maxLength={20_000} value={instruction} onChange={(event) => setInstruction(event.target.value)} />
        </>
      )}
      <label htmlFor="fork-model">Model</label>
      <select id="fork-model" name="model" value={model} onChange={(event) => setModel(event.target.value)}>
        {Object.entries(FORK_MODELS).map(([id, label]) => <option key={id} value={id}>{label}{id === defaultModel ? " (original)" : ""}</option>)}
      </select>
      <label htmlFor="fork-effort">Effort</label>
      <select id="fork-effort" name="effort" value={effort} onChange={(event) => setEffort(event.target.value)}>
        {EFFORTS.map((level) => <option key={level}>{level}</option>)}
      </select>
      <label htmlFor="fork-calls">When it makes a new call</label>
      <select id="fork-calls" name="newCalls" value={newCalls} onChange={(event) => setNewCalls(event.target.value)}>
        <option value="simulate">Simulate the result</option>
        <option value="ask">Ask me for the result</option>
      </select>
      <p>
        The rerun replaces everything from step {start} on. It sends the earlier steps to the Anthropic API and uses your API credit.
        {history ? ` The original had about ${history.toLocaleString("en-US")} tokens in context by then, and each turn sends the history again.` : ""}
      </p>
      {error && <p className="trouble" role="alert">{error}</p>}
      <div className="button-row">
        <button className="primary" disabled={pending || (kind === "edit" && edited === null)}>{pending ? "Starting" : "Rerun"}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
