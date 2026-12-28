import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { deleteRunAction, investigateAction, setPublicAction } from "@/app/actions";
import { RunView } from "@/components/run-view";
import { SubmitButton } from "@/components/submit-button";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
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

  const [steps, investigation] = await Promise.all([getStepPreviews(db, run.id), latestInvestigation(db, run.id)]);
  const requested = Number((await searchParams).step);
  const initialStep = Number.isInteger(requested) && requested >= 0 && requested < steps.length ? requested : (run.signals[0]?.steps[0] ?? 0);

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
      <div className="page-title">
        <div>
          <h1>{run.title}</h1>
          <p>{[run.isSample && "Sample data, not a real session", run.project].filter(Boolean).join(", ")}</p>
        </div>
        {owner && (
          <div className="run-actions">
            <form action={setPublicAction.bind(null, run.id, !run.isPublic)}>
              <SubmitButton
                pending="Saving"
                confirm={run.isPublic ? undefined : "Publish this run? Anyone with access to the site can read every step. Automatic redaction can miss things, so read it through first."}
              >
                {run.isPublic ? "Make private" : "Publish"}
              </SubmitButton>
            </form>
            <form action={deleteRunAction.bind(null, run.id)}>
              <SubmitButton pending="Deleting" confirm="Delete this run and its investigations from Black Box?">
                Delete
              </SubmitButton>
            </form>
          </div>
        )}
      </div>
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
      />
    </>
  );
}
