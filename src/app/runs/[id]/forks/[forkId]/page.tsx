import { ChevronLeft, Globe, Lock, Trash2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { answerCallAction, deleteForkAction, resumeForkAction, setForkPublicAction, simulateCallAction, stopForkAction } from "@/app/actions";
import { ForkAnswer } from "@/components/fork-answer";
import { describeChange, FORK_STATUS } from "@/components/fork-text";
import { ForkWorker } from "@/components/fork-worker";
import { stepLabel, stepPreviewText, toolLabel } from "@/components/step-text";
import { SubmitButton } from "@/components/submit-button";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { applyChange } from "@/lib/forks/conversation";
import { getFork } from "@/lib/forks/forks";
import { originalEnd } from "@/lib/forks/point";
import type { Recorded } from "@/lib/forks/recording";
import { FORK_MODELS, type ForkStep, type ResultSource } from "@/lib/forks/types";
import { formatCost, plural } from "@/lib/format";
import { getRun, getSteps } from "@/lib/runs";
import { detectSignals } from "@/lib/trace/signals";

const SHOWN_STEPS = 100;

interface Props {
  params: Promise<{ id: string; forkId: string }>;
}

export const metadata: Metadata = { title: "Fork", robots: { index: false } };

export default async function ForkPage({ params }: Props) {
  const { id, forkId } = await params;
  const owner = await isOwner();
  const db = await getDb();
  const run = await getRun(db, id, owner);
  const fork = run && (await getFork(db, run.id, forkId, owner));
  if (!fork) notFound();

  const recorded = await getSteps(db, run.id);
  const { change, start } = fork;
  const end = originalEnd(recorded, start);
  const before = applyChange(recorded, change).slice(0, start);
  const newFindings = (steps: Recorded[], endState = run.endState) =>
    detectSignals(steps, endState).filter((signal) => signal.steps.some((step) => step >= start));
  const waitingCall = fork.status === "waiting" ? fork.pending.find((call) => !call.answer) : undefined;
  const count = (source: ResultSource) => fork.steps.filter((step) => step.source === source).length;
  const simulated = count("simulated");
  const invented = fork.steps.filter((step) => step.invented).length;
  const sources = [count("recorded") && `${count("recorded")} recorded`, simulated && `${simulated} simulated`, count("person") && `${count("person")} written by hand`].filter(Boolean);
  const active = fork.status === "running" || fork.status === "waiting";

  return (
    <>
      <header className="page-title">
        <div>
          <Link className="back" href={`/runs/${run.id}?step=${change.step}`}><ChevronLeft aria-hidden="true" />{run.title}</Link>
          <h1>{describeChange(change)}</h1>
          <p className="lede">{FORK_MODELS[fork.model] ?? fork.model}, {fork.effort} effort{run.models.length > 0 && !run.models.includes(fork.model) && `. The original used ${run.models.map((model) => FORK_MODELS[model] ?? model).join(", ")}.`}</p>
        </div>
        {owner && (
          <div className="run-actions">
            {active && <form action={stopForkAction.bind(null, run.id, fork.id)}><SubmitButton pending="Stopping">Stop</SubmitButton></form>}
            {(fork.status === "stopped" || fork.status === "error") && <form action={resumeForkAction.bind(null, run.id, fork.id)}><SubmitButton pending="Starting">Resume</SubmitButton></form>}
            <form action={setForkPublicAction.bind(null, run.id, fork.id, !fork.isPublic)}>
              <SubmitButton
                pending="Saving"
                confirm={fork.isPublic ? undefined : run.isPublic ? "Publish this fork? Visitors can read every step of the rerun." : "Publish this fork? The original run is still private, so visitors won't see the fork until you publish that too."}
              >
                {fork.isPublic ? <><Lock aria-hidden="true" />Make private</> : <><Globe aria-hidden="true" />Publish</>}
              </SubmitButton>
            </form>
            <form action={deleteForkAction.bind(null, run.id, fork.id)}>
              <SubmitButton pending="Deleting" confirm="Delete this fork? The original run stays."><Trash2 aria-hidden="true" />Delete</SubmitButton>
            </form>
          </div>
        )}
      </header>

      <dl className="facts">
        <div><dt>Status</dt><dd>{FORK_STATUS[fork.status]}</dd></div>
        <div><dt>Tool results</dt><dd>{sources.join(", ") || "None yet"}</dd></div>
        <div><dt>Cost</dt><dd>{fork.costUsd === null ? "Unknown" : formatCost(fork.costUsd)}</dd></div>
      </dl>

      {owner && fork.status === "running" && <ForkWorker forkId={fork.id} />}
      {fork.error && <p className="trouble fork-progress">{fork.error}</p>}
      {owner && waitingCall && (
        <ForkAnswer
          key={waitingCall.id}
          callId={waitingCall.id}
          tool={toolLabel(waitingCall.name)}
          input={JSON.stringify(waitingCall.input, null, 2)}
          answer={answerCallAction.bind(null, run.id, fork.id)}
          simulate={simulateCallAction.bind(null, run.id, fork.id, waitingCall.id)}
        />
      )}

      {change.kind !== "retry" && (
        <section className="panel fork-change">
          <h2>{change.kind === "instruction" ? "The instruction" : `Step ${change.step} now says`}</h2>
          <pre>{change.text || "(no output)"}</pre>
          {change.kind === "edit" && <details><summary>What it said before</summary><pre>{recorded[change.step].text || "(no output)"}</pre></details>}
        </section>
      )}

      <div className="fork-compare">
        <section aria-labelledby="original-heading">
          <h2 id="original-heading">Original</h2>
          <Findings signals={newFindings(recorded.slice(0, end), end === recorded.length ? run.endState : "finished")} />
          <ol className="fork-steps">
            {recorded.slice(start, Math.min(end, start + SHOWN_STEPS)).map((step) => (
              <StepRow key={step.index} step={step} note={<Link href={`/runs/${run.id}?step=${step.index}`}>Step {step.index}</Link>} />
            ))}
          </ol>
          {end === start && <p>The original ended here.</p>}
          {end - start > SHOWN_STEPS && <p>{plural(end - start - SHOWN_STEPS, "more step")} in the original.</p>}
          {end < recorded.length && <p>The original went on after its next prompt, at step {end}. The rerun doesn&apos;t receive that prompt.</p>}
        </section>
        <section aria-labelledby="rerun-heading">
          <h2 id="rerun-heading">Rerun</h2>
          <Findings signals={active ? null : newFindings([...before, ...fork.steps], "finished")} />
          {simulated > 0 && (
            <div className="fork-caution">
              <p>A model simulated {plural(simulated, "result")} here. Treat this as a lead to try for real, not proof that the change works.</p>
              {invented > 0 && <p className="trouble">{invented === 1 ? "One of them includes" : `${invented} of them include`} details that aren&apos;t in the recording. The agent treated those as real, so check them before you trust its conclusions.</p>}
            </div>
          )}
          <ol className="fork-steps">{fork.steps.map((step, index) => <StepRow key={index} step={step} note={<Source step={step} runId={run.id} />} invented={step.invented} />)}</ol>
          {!fork.steps.length && <p>{active ? "Nothing yet." : "It stopped before doing anything."}</p>}
        </section>
      </div>
    </>
  );
}

function Findings({ signals }: { signals: ReturnType<typeof detectSignals> | null }) {
  if (!signals) return <p className="fork-findings">Automatic checks run when it finishes.</p>;
  if (!signals.length) return <p className="fork-findings">Automatic checks found nothing.</p>;
  return (
    <ul className="fork-findings">
      {signals.map((signal, index) => <li key={index} className={signal.severity === "fail" ? "trouble" : undefined}>{signal.title}</li>)}
    </ul>
  );
}

function Source({ step, runId }: { step: ForkStep; runId: string }) {
  if (step.source === "recorded") return <Link href={`/runs/${runId}?step=${step.recordedStep}`}>Result from step {step.recordedStep}</Link>;
  if (step.source === "simulated") return <span className={step.invented ? "trouble" : "source-simulated"}>{step.invented ? "Simulated, partly invented" : "Simulated"}</span>;
  return step.source === "person" ? "Written by hand" : null;
}

function StepRow({ step, note, invented }: { step: Recorded; note: React.ReactNode; invented?: string | null }) {
  const preview = stepPreviewText({ kind: step.kind, preview: ((step.kind === "tool" ? step.input : step.text) ?? "").slice(0, 200) });
  return (
    <li className={`fork-step kind-${step.kind} ${step.status}`}>
      <div className="fork-step-head"><span className="step-label">{stepLabel(step)}</span><span>{note}</span></div>
      {invented && <p className="fork-invented">{invented}</p>}
      {step.kind === "assistant" || step.kind === "thinking" ? (
        <p>{step.text}</p>
      ) : (
        <details>
          <summary>{preview || "Details"}</summary>
          {step.input && <pre>{step.input}</pre>}
          <pre>{step.text || "No output"}</pre>
        </details>
      )}
    </li>
  );
}
