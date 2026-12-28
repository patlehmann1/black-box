import { Check, ChevronLeft, Globe, Lock, Trash2, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { deleteEvalAction, resumeEvalAction, setEvalPublicAction, stopEvalAction } from "@/app/actions";
import { Score } from "@/components/eval-score";
import { EvalWorker } from "@/components/eval-worker";
import { SubmitButton } from "@/components/submit-button";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getEval, listEvals, type EvalWithResults } from "@/lib/evals/evals";
import { bySet, grade, RUN_SETS, scoreboard, type Scoreboard } from "@/lib/evals/score";
import { versionDetail, versionLabel } from "@/lib/evals/version";
import { formatCost, formatDate, formatDuration, plural } from "@/lib/format";
import { describeOutcomes, OUTCOME_LABELS } from "@/lib/investigator/report";

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type Result = EvalWithResults["visible"][number];

export const metadata: Metadata = { title: "Eval" };

const passes = (result: Result) => grade(result.expected, result.report).passed;

export default async function EvalPage({ params, searchParams }: Props) {
  const owner = await isOwner();
  const db = await getDb();
  const evalRun = await getEval(db, (await params).id, owner);
  if (!evalRun) notFound();

  const others = (await listEvals(db, owner)).filter(({ id }) => id !== evalRun.id);
  const { vs } = await searchParams;
  const other = others.find(({ id }) => id === vs);
  const score = scoreboard(evalRun.results);
  const unfinished = score.waiting + score.running;
  const hidden = new Set(evalRun.results.map(({ runId }) => runId)).size - new Set(evalRun.visible.map(({ runId }) => runId)).size;
  const byRun = Map.groupBy(bySet(evalRun.visible).flatMap(({ items }) => items), ({ runId }) => runId);

  return (
    <>
      <header className="page-title">
        <div>
          <Link className="back" href="/evals"><ChevronLeft aria-hidden="true" />Evals</Link>
          <h1>{versionLabel(evalRun.version)}</h1>
          <p className="lede">{[versionDetail(evalRun.version), evalRun.trials > 1 && `${evalRun.trials} tries per run`, formatDate(evalRun.createdAt)].filter(Boolean).join(", ")}</p>
        </div>
        {owner && (
          <div className="run-actions">
            {score.waiting > 0 && <form action={stopEvalAction.bind(null, evalRun.id)}><SubmitButton pending="Stopping">Stop</SubmitButton></form>}
            {score.errors + score.skipped > 0 && (
              <form action={resumeEvalAction.bind(null, evalRun.id)}>
                <SubmitButton pending="Starting">{score.errors ? `Retry ${plural(score.errors + score.skipped, "investigation")}` : "Resume"}</SubmitButton>
              </form>
            )}
            <form action={setEvalPublicAction.bind(null, evalRun.id, !evalRun.isPublic)}>
              <SubmitButton pending="Saving" confirm={evalRun.isPublic ? undefined : "Publish these scores? Visitors will see the totals, plus the answers for runs you have already published."}>
                {evalRun.isPublic ? <><Lock aria-hidden="true" />Make private</> : <><Globe aria-hidden="true" />Publish</>}
              </SubmitButton>
            </form>
            <form action={deleteEvalAction.bind(null, evalRun.id)}>
              <SubmitButton pending="Deleting" confirm="Delete this eval and its results? The labels stay."><Trash2 aria-hidden="true" />Delete</SubmitButton>
            </form>
          </div>
        )}
      </header>

      {owner && unfinished > 0 && <EvalWorker evalId={evalRun.id} finished={evalRun.results.length - unfinished} total={evalRun.results.length} />}

      {bySet(evalRun.results).map(({ set, items }) => <SetScore key={set} title={`${RUN_SETS[set]}: ${new Set(items.map(({ runId }) => runId)).size}`} score={scoreboard(items)} instant={evalRun.version.kind === "rules"} />)}

      {evalRun.reimported > 0 && (
        <p className="trouble">{plural(evalRun.reimported, "recording")} {evalRun.reimported === 1 ? "was" : "were"} imported again after this eval started. If they changed, these answers may not match the steps you see now, and comparing with a newer eval isn&apos;t fair.</p>
      )}

      {others.length > 0 && (
        <section className="panel compare">
          <form>
            <label htmlFor="vs">Compare with</label>
            <select key={other?.id} id="vs" name="vs" defaultValue={other?.id ?? others[0].id}>
              {others.map((item) => <option key={item.id} value={item.id}>{versionLabel(item.version)}, {versionDetail(item.version)}, {formatDate(item.createdAt)}</option>)}
            </select>
            <button>Compare</button>
          </form>
          {other && <Comparison before={other} after={evalRun} />}
        </section>
      )}

      {hidden > 0 && <p className="lede">{plural(hidden, "tested run")} {hidden === 1 ? "is" : "are"} private and not listed here. The scores above include {hidden === 1 ? "it" : "them"}.</p>}

      <ol className="eval-cases">
        {[...byRun].map(([runId, tries]) => (
          <li key={runId} id={runId} className="panel">
            <div className="case-expected">
              <h2><Link href={`/runs/${runId}`}>{tries[0].title}</Link></h2>
              {tries[0].isSample && <p>Sample</p>}
              <h3>Right answer</h3>
              <p>
                {describeOutcomes(tries[0].expected.outcomes)}
                {tries[0].expected.causeSteps.map((step, index) => <span key={step}>{index ? " or " : ", at "}<StepLink runId={runId} step={step} /></span>)}
              </p>
              {tries[0].expected.note && <p>{tries[0].expected.note}</p>}
            </div>
            <ul>{tries.map((result) => <Answer key={result.id} result={result} showTry={tries.length > 1} />)}</ul>
          </li>
        ))}
      </ol>

      {owner && evalRun.version.kind === "model" && (
        <details className="panel prompt">
          <summary>The prompt this version used</summary>
          <pre>{evalRun.version.system}</pre>
        </details>
      )}
    </>
  );
}

function SetScore({ title, score, instant }: { title: string; score: Scoreboard; instant: boolean }) {
  return (
    <section className="set-score">
      <h2>{title}</h2>
      <dl className="stats eval-stats">
        <div><dt>Passed</dt><dd><Score tally={score.passed} /></dd></div>
        <div><dt>Causes found</dt><dd><Score tally={score.causeFound} /></dd></div>
        <div><dt>False alarms</dt><dd><Score tally={score.falseAlarms} bad /></dd></div>
        <div><dt>Typical time</dt><dd><strong>{instant ? "Instant" : score.medianMs === null ? "None yet" : formatDuration(score.medianMs)}</strong></dd></div>
        <div><dt>Cost</dt><dd><strong>{score.costUsd === null ? "Unknown" : formatCost(score.costUsd)}</strong></dd></div>
      </dl>
    </section>
  );
}

const StepLink = ({ runId, step }: { runId: string; step: number }) => <Link href={`/runs/${runId}?step=${step}`}>step {step}</Link>;

const WAITING: Partial<Record<Result["status"], string>> = {
  pending: "Waiting to start",
  running: "Investigating now",
  skipped: "Skipped",
};

function Answer({ result, showTry }: { result: Result; showTry: boolean }) {
  const { report } = result;
  const { outcomeCorrect, causeCorrect, passed } = grade(result.expected, report);
  const misses = [!outcomeCorrect && "wrong outcome", !causeCorrect && (result.expected.causeSteps.length ? "missed the cause" : "false alarm")].filter(Boolean).join(", ");
  const waiting = WAITING[result.status];
  return (
    <li>
      <h3>{showTry ? `Try ${result.trial + 1}` : "Its answer"}</h3>
      {waiting && <p>{waiting}</p>}
      {result.status === "error" && <p className="trouble">Not scored. {result.error}</p>}
      {result.status === "done" && (
        <>
          <p className={passed ? "mark mark-pass" : "mark mark-miss"}>
            {passed ? <><Check aria-hidden="true" />Pass</> : <><X aria-hidden="true" />Miss: {report ? misses : "no report"}</>}
          </p>
          {!report && <p>{result.error}</p>}
          {report && (
            <>
              <p>{OUTCOME_LABELS[report.outcome]}{report.rootCause && <>, at <StepLink runId={result.runId} step={report.rootCause.step} /></>}</p>
              <p>{report.rootCause?.explanation ?? report.summary}</p>
            </>
          )}
          {result.durationMs !== null && <p className="answer-cost">{formatDuration(result.durationMs)}{result.costUsd !== null && `, ${formatCost(result.costUsd)}`}</p>}
        </>
      )}
    </li>
  );
}

function Comparison({ before, after }: { before: EvalWithResults; after: EvalWithResults }) {
  const share = (results: Result[], runId: string) => {
    const graded = results.filter((result) => result.runId === runId && result.status === "done");
    return graded.length ? graded.filter(passes).length / graded.length : null;
  };
  const shared = [...new Map(after.visible.map(({ runId, title }) => [runId, title]))].flatMap(([runId, title]) => {
    const [was, now] = [share(before.visible, runId), share(after.visible, runId)];
    return was === null || now === null ? [] : [{ runId, title, change: now - was }];
  });
  if (!shared.length) return <p className="lede">These two evals have no scored runs in common, so there is nothing to compare.</p>;
  const better = shared.filter(({ change }) => change > 0);
  const worse = shared.filter(({ change }) => change < 0);
  return (
    <div className="comparison">
      <CaseList title="Better here" cases={better} />
      <CaseList title="Worse here" cases={worse} />
      <p>{shared.length - better.length - worse.length} of {plural(shared.length, "shared run")} scored the same. With few runs or one try each, a small difference can be luck.</p>
    </div>
  );
}

function CaseList({ title, cases }: { title: string; cases: { runId: string; title: string }[] }) {
  return (
    <div>
      <h3>{title}: {cases.length}</h3>
      <ul>{cases.map((found) => <li key={found.runId}><a href={`#${found.runId}`}>{found.title}</a></li>)}</ul>
    </div>
  );
}
