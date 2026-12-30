import type { Report } from "@/lib/investigator/report";
import { InlineCode } from "./inline-code";
import { OUTCOMES } from "./investigation-panel";

interface Props {
  report: Report;
  coveredSteps: number;
  stepCount: number;
  onSelect: (step: number) => void;
}

export function Verdict({ report, coveredSteps, stepCount, onSelect }: Props) {
  const { rootCause } = report;
  return (
    <section className={`panel verdict verdict-${report.outcome}`} aria-label="Verdict">
      <div>
        <h2>{OUTCOMES[report.outcome]}</h2>
        {rootCause && <button className="link" onClick={() => onSelect(rootCause.step)}>Went wrong at step {rootCause.step}</button>}
        <a href="#investigation">Read the full report</a>
      </div>
      {coveredSteps < stepCount && <strong>The session continued after this report, which ends at step {coveredSteps - 1}.</strong>}
      <p><InlineCode text={rootCause?.explanation ?? report.summary} /></p>
    </section>
  );
}
