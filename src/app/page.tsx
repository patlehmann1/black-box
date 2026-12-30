import { Search, X } from "lucide-react";
import Link from "next/link";
import { ActivityChart } from "@/components/activity-chart";
import { RunStatus } from "@/components/run-status";
import { toolLabel } from "@/components/step-text";
import { Tape } from "@/components/tape";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { Run } from "@/lib/db/schema";
import { formatCost, formatDate, formatDuration, formatPercent, plural } from "@/lib/format";
import { bucketRuns, daysBack, FINDING_LABELS, isFindingCode, summarizeRuns } from "@/lib/overview";
import { getFailingTools, getRunFacts, LIST_LIMIT, listRuns } from "@/lib/runs";

const RANGES = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "", label: "All time" },
];

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

type Params = Partial<Record<"q" | "project" | "range" | "review" | "finding", string>>;

function hrefFor(params: Params): string {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
  return query.size ? `/?${query}` : "/";
}

export default async function OverviewPage({ searchParams }: Props) {
  const raw = await searchParams;
  const read = (name: string) => (typeof raw[name] === "string" ? raw[name].trim().slice(0, 200) : "");
  const range = RANGES.find(({ value }) => value === read("range"))?.value ?? "";
  const findingParam = read("finding");
  const finding = isFindingCode(findingParam) ? findingParam : undefined;
  const params: Params = { q: read("q"), project: read("project"), range, review: read("review") === "1" ? "1" : "", finding };

  const owner = await isOwner();
  const db = await getDb();
  const since = range ? daysBack(Number(range)) : null;
  const scope = { owner, query: params.q, project: params.project, since };
  const [facts, tools, runs] = await Promise.all([
    getRunFacts(db, scope),
    getFailingTools(db, scope),
    listRuns(db, { ...scope, needsReview: params.review === "1", finding }),
  ]);
  const summary = summarizeRuns(facts);
  const filtered = Object.values(params).some(Boolean);

  if (!facts.length && !filtered) return <FirstRun owner={owner} />;

  return (
    <>
      {!owner && !filtered && <Welcome runs={runs} />}
      <header className="page-title">
        <h1>{params.project || "All runs"}</h1>
        <div className="filters">
          <form role="search">
            {(["project", "range", "review", "finding"] as const).map((name) => params[name] && <input key={name} type="hidden" name={name} value={params[name]} />)}
            <Search aria-hidden="true" />
            <input key={params.q} type="search" name="q" defaultValue={params.q} placeholder="Search title or project" aria-label="Search by title or project" />
          </form>
          <div className="segments" role="group" aria-label="Date range">
            {RANGES.map(({ value, label }) => (
              <Link key={label} href={hrefFor({ ...params, range: value })} aria-current={range === value ? "true" : undefined}>{label}</Link>
            ))}
          </div>
        </div>
      </header>

      <dl className="stats">
        <Stat label="Runs" value={summary.runCount.toLocaleString("en-US")} />
        <Stat label="Need review" value={summary.needsReview.toLocaleString("en-US")} note={`${formatPercent(summary.needsReview, summary.runCount)} of runs`} alert={summary.needsReview > 0} />
        <Stat label="Failed tool calls" value={formatPercent(summary.errorCount, summary.toolCount)} note={`${summary.errorCount.toLocaleString("en-US")} of ${summary.toolCount.toLocaleString("en-US")}`} />
        <Stat label="Cost at API prices" value={formatCost(summary.costUsd)} note="Estimate" />
      </dl>

      <div className="panels">
        <section className="panel">
          <h2>Runs over time</h2>
          <p className="legend"><span className="key-clean">Not flagged</span><span className="key-fail">Needs review</span></p>
          <ActivityChart buckets={bucketRuns(facts, since)} />
        </section>
        <section className="panel">
          <h2>Common findings</h2>
          {summary.findings.length === 0 && <p>Nothing flagged in these runs.</p>}
          <ul className="ranking">
            {summary.findings.map(({ code, count }) => (
              <li key={code}>
                <Link href={`${hrefFor({ ...params, review: "", finding: finding === code ? "" : code })}#runs`} aria-current={finding === code ? "true" : undefined}>
                  <Ranked label={FINDING_LABELS[code]} value={plural(count, "run")} share={count / summary.findings[0].count} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
        <section className="panel">
          <h2>Tools that fail most</h2>
          {tools.length === 0 && <p>No failed tool calls in these runs.</p>}
          <ul className="ranking">
            {tools.map((tool) => (
              <li key={tool.name}>
                <Ranked label={toolLabel(tool.name)} value={`${tool.failed} of ${tool.calls}`} share={tool.failed / tools[0].failed} />
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="panel runs" id="runs">
        <div className="runs-head">
          <div className="segments" role="group" aria-label="Status">
            <Link href={hrefFor({ ...params, review: "" })} aria-current={params.review ? undefined : "true"}>All</Link>
            <Link href={hrefFor({ ...params, review: "1" })} aria-current={params.review ? "true" : undefined}>Needs review</Link>
          </div>
          {finding && <Link className="chip" href={hrefFor({ ...params, finding: "" })}>{FINDING_LABELS[finding]}<X aria-label="Clear this filter" /></Link>}
          <p>{runs.length === LIST_LIMIT ? `Latest ${LIST_LIMIT} runs` : plural(runs.length, "run")}</p>
        </div>
        {runs.length === 0 && <p className="no-match">No runs match. <Link href="/">Clear all filters</Link></p>}
        {runs.length > 0 && (
          <table>
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">Status</th>
                <th scope="col">Steps</th>
                <th scope="col" className="number">Length</th>
                <th scope="col" className="number">Cost</th>
              </tr>
            </thead>
            <tbody>{runs.map((run) => <RunRow key={run.id} run={run} owner={owner} />)}</tbody>
          </table>
        )}
      </section>
    </>
  );
}

function Stat({ label, value, note, alert }: { label: string; value: string; note?: string; alert?: boolean }) {
  return (
    <div className={alert ? "alert" : undefined}>
      <dt>{label}</dt>
      <dd><strong>{value}</strong>{note && <span>{note}</span>}</dd>
    </div>
  );
}

function Ranked({ label, value, share }: { label: string; value: string; share: number }) {
  return (
    <>
      <span>{label}</span>
      <span className="ranking-value">{value}</span>
      <i style={{ width: `${share * 100}%` }} />
    </>
  );
}

function RunRow({ run, owner }: { run: Run; owner: boolean }) {
  return (
    <tr>
      <td className="run-name">
        <Link href={`/runs/${run.id}`}>{run.title}</Link>
        <p>{[run.project, formatDate(run.startedAt), run.isSample && "Sample data", owner && run.isPublic && "Public"].filter(Boolean).join(", ")}</p>
      </td>
      <td className="run-status">
        <RunStatus run={run} />
        {run.signals[0] && <p>{FINDING_LABELS[run.signals[0].code]}</p>}
      </td>
      <td className="run-tape"><Tape tape={run.tape} /><p>{plural(run.stepCount, "step")}</p></td>
      <td className="number">{formatDuration(run.endedAt.getTime() - run.startedAt.getTime())}</td>
      <td className="number">{run.costUsd > 0 ? formatCost(run.costUsd) : "Unknown"}</td>
    </tr>
  );
}

function Welcome({ runs }: { runs: Pick<Run, "id" | "needsReview" | "isSample" | "tape">[] }) {
  const example = runs.find((run) => run.needsReview) ?? runs[0];
  return (
    <section className="welcome">
      <div>
        <h1>See where an AI agent went wrong</h1>
        <p>
          Black Box is a flight recorder for AI coding agents. Replay a run step by step, find where it went wrong, and read the evidence.
          {runs.every((run) => run.isSample) && " The runs here are made-up samples."}
        </p>
        <p className="welcome-links">
          {example && <Link className="primary" href={`/runs/${example.id}`}>Open an example</Link>}
          <a href="https://github.com/patlehmann1/black-box">View the code on GitHub</a>
        </p>
      </div>
      {example && (
        <figure>
          <Tape tape={example.tape} minColumns={0} />
          <figcaption>One run, step by step.{example.tape.includes("x") && " The orange steps failed."}</figcaption>
        </figure>
      )}
    </section>
  );
}

function FirstRun({ owner }: { owner: boolean }) {
  if (!owner) return <div className="empty"><h1>No runs yet</h1><p>Nothing has been published here so far.</p></div>;
  return (
    <div className="empty">
      <h1>Record your first run</h1>
      <p>Import your latest Claude Code sessions. Run this in the project&apos;s folder:</p>
      <pre>npm run import</pre>
      <p>Or load made-up runs to look around:</p>
      <pre>npm run sample</pre>
    </div>
  );
}
