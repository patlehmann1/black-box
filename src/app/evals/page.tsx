import { Check, CircleDashed, TriangleAlert, X } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EvalForm } from "@/components/eval-form";
import { Score } from "@/components/eval-score";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listCases, withStaleness } from "@/lib/evals/cases";
import { EVAL_LIST_LIMIT, listEvals, type EvalWithResults } from "@/lib/evals/evals";
import { alwaysSucceeded, grade, scoreboard, type Expected } from "@/lib/evals/score";
import { versionDetail, versionLabel } from "@/lib/evals/version";
import { formatCost, formatDate, formatDuration, plural } from "@/lib/format";
import { INVESTIGATOR_PROMPT } from "@/lib/investigator/agent";
import { describeOutcomes } from "@/lib/investigator/report";

const COLUMNS = 6;

export const metadata: Metadata = { title: "Evals" };

export default async function EvalsPage() {
  const owner = await isOwner();
  const db = await getDb();
  const [evals, allCases] = await Promise.all([listEvals(db, owner), owner ? listCases(db) : []]);
  const cases = allCases.map((found) => withStaleness(found));
  const ready = cases.filter((found) => !found.stale);

  if (!owner && !evals.length) return <div className="empty"><h1>No evals yet</h1><p>No scores have been published here so far.</p></div>;

  const baseline = alwaysSucceeded(ready.map(({ expected }) => expected));
  const columns = evals.slice(0, COLUMNS);
  const rows = matrixRows(columns, owner ? cases : []);

  return (
    <>
      <header className="page-title">
        <div>
          <h1>Investigator evals</h1>
          <p className="lede">Every version investigates the same labeled runs. A pass means it named the right outcome and the step where things first went wrong, or saw that nothing did.</p>
        </div>
      </header>

      <div className={owner ? "eval-top" : undefined}>
        <section className="panel flush">
          <h2>Versions</h2>
          {evals.length === 0 && (
            <p>
              {ready.length > 0
                ? "No scores yet. Start with the automatic checks. They're free, and they show the score a model has to beat."
                : "Nothing to test yet. Open a run and choose \"Label this run\", or load labeled samples with npm run sample."}
            </p>
          )}
          {evals.length > 0 && (
            <div className="scroll">
              <table className="versions">
                <thead>
                  <tr>
                    <th scope="col">Version</th>
                    <th scope="col">Passed</th>
                    <th scope="col">Causes found</th>
                    <th scope="col">False alarms</th>
                    <th scope="col" className="number">Typical time</th>
                    <th scope="col" className="number">Cost</th>
                  </tr>
                </thead>
                <tbody>{evals.map((evalRun) => <VersionRow key={evalRun.id} evalRun={evalRun} owner={owner} />)}</tbody>
              </table>
            </div>
          )}
          {evals.length > 0 && owner && baseline.of > 0 && (
            <p className="footnote">For scale, always answering &quot;succeeded&quot; would pass {baseline.count} of today&apos;s {baseline.of} labeled runs.</p>
          )}
          {evals.length === EVAL_LIST_LIMIT && <p className="footnote">Showing the latest {EVAL_LIST_LIMIT}.</p>}
        </section>
        {owner && (
          <section className="panel">
            <h2>Test a version</h2>
            <p>{plural(ready.length, "labeled run")} ready{cases.length > ready.length && `, ${cases.length - ready.length} to relabel`}</p>
            <EvalForm caseCount={ready.length} prompt={INVESTIGATOR_PROMPT} />
          </section>
        )}
      </div>

      {rows.length > 0 && (
        <section className="panel flush">
          <h2>Run by run</h2>
          <div className="scroll">
            <table className="matrix">
              <thead>
                <tr>
                  <th scope="col">Labeled run</th>
                  {columns.map((evalRun) => (
                    <th key={evalRun.id} scope="col"><Link href={`/evals/${evalRun.id}`}>{versionLabel(evalRun.version)}</Link></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.runId}>
                    <th scope="row">
                      <Link href={`/runs/${row.runId}`}>{row.title}</Link>
                      <p>{describeExpected(row.expected)}{row.stale && <span className="trouble"> Needs a new label.</span>}</p>
                    </th>
                    {columns.map((evalRun) => <Cell key={evalRun.id} evalRun={evalRun} runId={row.runId} />)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

function describeExpected({ outcomes, causeSteps }: Expected): string {
  const outcome = describeOutcomes(outcomes);
  return causeSteps.length ? `${outcome} at step ${causeSteps.join(" or ")}` : outcome;
}

interface MatrixRow {
  runId: string;
  title: string;
  expected: Expected;
  stale: boolean;
}

/** Labeled runs, plus runs that were tested earlier and have since lost their label. Runs with a cause come first. */
function matrixRows(columns: EvalWithResults[], cases: MatrixRow[]): MatrixRow[] {
  const rows = new Map<string, MatrixRow>(cases.map((found) => [found.runId, found]));
  for (const { runId, title, expected } of columns.flatMap(({ visible }) => visible)) {
    if (!rows.has(runId)) rows.set(runId, { runId, title, expected, stale: false });
  }
  return [...rows.values()].sort((a, b) => Number(b.expected.causeSteps.length > 0) - Number(a.expected.causeSteps.length > 0) || a.title.localeCompare(b.title));
}

function VersionRow({ evalRun, owner }: { evalRun: EvalWithResults; owner: boolean }) {
  const score = scoreboard(evalRun.results);
  const unfinished = score.waiting + score.running;
  const notes = [
    versionDetail(evalRun.version),
    evalRun.trials > 1 && `${evalRun.trials} tries per run`,
    formatDate(evalRun.createdAt),
    unfinished > 0 && `${unfinished} still to do`,
    score.errors > 0 && plural(score.errors, "error"),
    score.skipped > 0 && `${score.skipped} skipped`,
    owner && evalRun.isPublic && "Public",
  ];
  return (
    <tr>
      <th scope="row" className="run-name">
        <Link href={`/evals/${evalRun.id}`}>{versionLabel(evalRun.version)}</Link>
        <p>{notes.filter(Boolean).join(", ")}</p>
      </th>
      <td><Score tally={score.passed} /></td>
      <td><Score tally={score.causeFound} /></td>
      <td><Score tally={score.falseAlarms} bad /></td>
      <td className="number">{evalRun.version.kind === "rules" ? "Instant" : score.medianMs === null ? "None yet" : formatDuration(score.medianMs)}</td>
      <td className="number">{score.costUsd === null ? "Unknown" : formatCost(score.costUsd)}</td>
    </tr>
  );
}

function Cell({ evalRun, runId }: { evalRun: EvalWithResults; runId: string }) {
  const tries = evalRun.visible.filter((result) => result.runId === runId);
  const graded = tries.filter((result) => result.status === "done");
  if (!tries.length) return <td><span className="mark">Not tested</span></td>;
  if (!graded.length) {
    const failed = tries.some((result) => result.status === "error");
    const skipped = tries.every((result) => result.status === "skipped");
    return <td><span className="mark">{failed ? <TriangleAlert aria-hidden="true" /> : <CircleDashed aria-hidden="true" />}{failed ? "Error" : skipped ? "Skipped" : "No answer yet"}</span></td>;
  }
  const passed = graded.filter((result) => grade(result.expected, result.report).passed).length;
  const all = passed === graded.length;
  return (
    <td>
      <Link href={`/evals/${evalRun.id}#${runId}`} className={all ? "mark mark-pass" : "mark mark-miss"}>
        {all ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
        {graded.length > 1 ? `${passed} of ${graded.length}` : all ? "Pass" : "Miss"}
      </Link>
    </td>
  );
}
