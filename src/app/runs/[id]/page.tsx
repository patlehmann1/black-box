import { ChevronLeft, Globe, Lock, Trash2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createForkAction, deleteRunAction, investigateAction, removeLabelAction, saveLabelAction, setPublicAction } from "@/app/actions";
import { RunStatus } from "@/components/run-status";
import { RunView } from "@/components/run-view";
import { SubmitButton } from "@/components/submit-button";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getCase, withStaleness } from "@/lib/evals/cases";
import { listForks } from "@/lib/forks/forks";
import { FORK_MODELS } from "@/lib/forks/types";
import { formatCost, formatDate, formatDuration, formatTokens, plural } from "@/lib/format";
import { getRun, getStepPreviews, latestInvestigation } from "@/lib/runs";

/** Investigations finish after the response, so the function needs time to run them. */
export const maxDuration = 300;

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const run = await getRun(await getDb(), (await params).id, await isOwner());
  return { title: run?.title ?? "Not found", robots: { index: false } };
}

export default async function RunPage({ params, searchParams }: Props) {
  const owner = await isOwner();
  const db = await getDb();
  const run = await getRun(db, (await params).id, owner);
  if (!run) notFound();

  const [steps, investigation, forks, evalCase] = await Promise.all([getStepPreviews(db, run.id), latestInvestigation(db, run.id), listForks(db, run.id, owner), owner ? getCase(db, run.id) : null]);
  const requested = Number((await searchParams).step);
  const initialStep = Number.isInteger(requested) && requested >= 0 && requested < steps.length ? requested : (investigation?.report?.rootCause?.step ?? run.signals[0]?.steps[0] ?? 0);

  const facts = [
    ["Started", formatDate(run.startedAt)],
    ["Length", formatDuration(run.endedAt.getTime() - run.startedAt.getTime())],
    ["Tool calls", `${run.toolCount.toLocaleString("en-US")} (${run.errorCount} failed)`],
    ["Largest context", `${formatTokens(run.peakContext)} tokens`],
    ["Cost at API prices", `${formatCost(run.costUsd)}${run.unpricedMessages ? ` plus ${plural(run.unpricedMessages, "message")} with no known price` : ""}`],
    ["Model", run.models.join(", ") || "Not recorded"],
  ];

  return (
    <>
      <header className="page-title">
        <div>
          <Link className="back" href={run.project ? `/?project=${encodeURIComponent(run.project)}` : "/"}><ChevronLeft aria-hidden="true" />{run.project ?? "All runs"}</Link>
          <h1>{run.title}</h1>
          <p className="run-meta"><RunStatus run={run} />{run.isSample && <span>Sample data, not a real session</span>}</p>
        </div>
        {owner && (
          <div className="run-actions">
            <form action={setPublicAction.bind(null, run.id, !run.isPublic)}>
              <SubmitButton
                pending="Saving"
                confirm={run.isPublic ? undefined : "Publish this run? Anyone with access to the site can read every step. Automatic redaction can miss things, so read it through first."}
              >
                {run.isPublic ? <><Lock aria-hidden="true" />Make private</> : <><Globe aria-hidden="true" />Publish</>}
              </SubmitButton>
            </form>
            <form action={deleteRunAction.bind(null, run.id)}>
              <SubmitButton pending="Deleting" confirm="Delete this run from Black Box? Its investigations, forks, label, and eval results go with it.">
                <Trash2 aria-hidden="true" />Delete
              </SubmitButton>
            </form>
          </div>
        )}
      </header>
      <dl className="facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <RunView
        runId={run.id}
        steps={steps}
        signals={run.signals}
        investigation={investigation}
        initialStep={initialStep}
        investigateAction={owner ? investigateAction.bind(null, run.id) : null}
        fork={{
          forks,
          defaultModel: run.models.find((model) => model in FORK_MODELS) ?? null,
          create: owner ? createForkAction.bind(null, run.id) : null,
        }}
        label={owner ? {
          expected: evalCase?.expected ?? null,
          stale: evalCase ? withStaleness(evalCase).stale : false,
          save: saveLabelAction.bind(null, run.id),
          remove: removeLabelAction.bind(null, run.id),
        } : null}
      />
    </>
  );
}
