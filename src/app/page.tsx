import Link from "next/link";
import { Tape } from "@/components/tape";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import type { Run } from "@/lib/db/schema";
import { formatCost, formatDate, formatDuration, plural } from "@/lib/format";
import { listRuns } from "@/lib/runs";

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function RunsPage({ searchParams }: Props) {
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim().slice(0, 200) : "";
  const needsReview = params.review === "1";
  const owner = await isOwner();
  const runs = await listRuns(await getDb(), { owner, query, needsReview });
  const filtered = Boolean(query || needsReview);

  return (
    <>
      <div className="page-title">
        <h1>Agent runs</h1>
        <form className="filters" role="search">
          <input type="search" name="q" defaultValue={query} placeholder="Title or project" aria-label="Search by title or project" />
          <label>
            <input type="checkbox" name="review" value="1" defaultChecked={needsReview} />
            Needs review
          </label>
          <button>Filter</button>
        </form>
      </div>
      {runs.length > 0 && (
        <ul className="runs">
          {runs.map((run) => (
            <RunRow key={run.id} run={run} owner={owner} />
          ))}
        </ul>
      )}
      {runs.length === 0 && filtered && (
        <p className="empty">
          No runs match. <Link href="/">Clear the filter</Link>
        </p>
      )}
      {runs.length === 0 && !filtered && owner && (
        <div className="empty">
          <p>No runs yet. Import your latest Claude Code sessions from this project&apos;s folder:</p>
          <pre>npm run import</pre>
          <p>Or load two made-up runs to look around:</p>
          <pre>npm run sample</pre>
        </div>
      )}
      {runs.length === 0 && !filtered && !owner && <p className="empty">No runs have been published yet.</p>}
    </>
  );
}

function RunRow({ run, owner }: { run: Run; owner: boolean }) {
  const finding = run.signals[0];
  return (
    <li>
      <Link href={`/runs/${run.id}`}>
        <div className="run-name">
          <h2>{run.title}</h2>
          <p>
            {[run.isSample && "Sample data", run.project, formatDate(run.startedAt), owner && run.isPublic && "Public"].filter(Boolean).join(", ")}
          </p>
        </div>
        <Tape tape={run.tape} />
        <div className="run-facts">
          <p className={run.needsReview ? "trouble" : undefined}>{finding ? finding.title : "Nothing flagged"}</p>
          <p>
            {plural(run.stepCount, "step")}, {formatDuration(run.endedAt.getTime() - run.startedAt.getTime())}
            {run.costUsd > 0 && `, about ${formatCost(run.costUsd)}`}
          </p>
        </div>
      </Link>
    </li>
  );
}
