"use client";

import { useState } from "react";
import type { Expected } from "@/lib/evals/score";
import { describeOutcomes, OUTCOME_LABELS, type Outcome } from "@/lib/investigator/report";
import { SubmitButton } from "./submit-button";
import { useFormAction } from "./use-form-action";

export interface LabelControls {
  expected: Expected | null;
  stale: boolean;
  save: (previous: string | null, form: FormData) => Promise<string | null>;
  remove: () => Promise<void>;
}

export function EvalLabel({ controls, selected }: { controls: LabelControls; selected: number }) {
  const { expected, stale, save, remove } = controls;
  const [editing, setEditing] = useState(false);

  return (
    <section className="panel eval-label">
      <h2>Eval label</h2>
      {!expected && !editing && <p>Write down the right answer for this run, and evals can check whether the investigator finds it.</p>}
      {expected && !editing && (
        <>
          {stale && <p className="trouble">The recording changed after you labeled it. Check the steps and save again to use it in evals.</p>}
          <dl>
            <dt>Outcome</dt>
            <dd>{describeOutcomes(expected.outcomes)}</dd>
            <dt>Went wrong at</dt>
            <dd>{expected.causeSteps.length ? `Step ${expected.causeSteps.join(" or ")}` : "Nothing went wrong"}</dd>
          </dl>
          {expected.note && <p>{expected.note}</p>}
        </>
      )}
      {editing ? (
        <LabelForm expected={expected} selected={selected} save={save} onDone={() => setEditing(false)} />
      ) : (
        <div className="button-row">
          <button onClick={() => setEditing(true)}>{expected ? "Edit label" : "Label this run"}</button>
          {expected && (
            <form action={remove}>
              <SubmitButton pending="Removing" confirm="Remove this label? Past eval scores stay as they are.">Remove</SubmitButton>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

function LabelForm({ expected, selected, save, onDone }: { expected: Expected | null; selected: number; save: LabelControls["save"]; onDone: () => void }) {
  const [outcomes, setOutcomes] = useState<Outcome[]>(expected?.outcomes ?? []);
  const [steps, setSteps] = useState(expected?.causeSteps.join(", ") ?? "");
  const [note, setNote] = useState(expected?.note ?? "");
  const { error, pending, onSubmit } = useFormAction(async (previous, form) => {
    const problem = await save(previous, form);
    if (!problem) onDone();
    return problem;
  });

  return (
    <form onSubmit={onSubmit}>
      <fieldset>
        <legend>How did it turn out? Pick every answer you would accept.</legend>
        {(Object.keys(OUTCOME_LABELS) as Outcome[]).map((outcome) => (
          <label key={outcome}>
            <input
              type="checkbox"
              name="outcomes"
              value={outcome}
              checked={outcomes.includes(outcome)}
              onChange={(event) => setOutcomes(event.target.checked ? [...outcomes, outcome] : outcomes.filter((other) => other !== outcome))}
            />
            {OUTCOME_LABELS[outcome]}
          </label>
        ))}
      </fieldset>
      <label htmlFor="cause-steps">Steps where it first went wrong</label>
      <div className="button-row">
        <input id="cause-steps" name="causeSteps" type="text" value={steps} onChange={(event) => setSteps(event.target.value)} placeholder="None" />
        <button type="button" onClick={() => setSteps(steps.trim() ? `${steps.trim().replace(/,$/, "")}, ${selected}` : String(selected))}>Add step {selected}</button>
      </div>
      <label htmlFor="label-note">What happened</label>
      <textarea id="label-note" name="note" rows={3} maxLength={2000} value={note} onChange={(event) => setNote(event.target.value)} />
      {error && <p className="trouble" role="alert">{error}</p>}
      <div className="button-row">
        <button disabled={pending}>{pending ? "Saving" : "Save label"}</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  );
}
