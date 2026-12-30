import type { Report } from "@/lib/investigator/report";
import { OUTCOMES } from "./investigation-panel";

export function Verdict({ report, onSelect }: { report: Report; onSelect: (step: number) => void }) {
  const { rootCause } = report;
  return (
    <section className="panel verdict" aria-label="Verdict">
      <div>
        <h2>{OUTCOMES[report.outcome]}</h2>
        {rootCause && <button className="link" onClick={() => onSelect(rootCause.step)}>Went wrong at step {rootCause.step}</button>}
        <a href="#investigation">Read the full report</a>
      </div>
      <p>{(rootCause?.explanation ?? report.summary).replaceAll("`", "")}</p>
    </section>
  );
}
