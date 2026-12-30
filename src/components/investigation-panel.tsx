"use client";

import { Radar } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import type { Investigation } from "@/lib/db/schema";
import type { Report } from "@/lib/investigator/report";
import { formatCost, plural } from "@/lib/format";
import { InlineCode } from "./inline-code";
import { SubmitButton } from "./submit-button";

const POLL_MS = 3000;

export const OUTCOMES: Record<Report["outcome"], string> = {
  succeeded: "The run succeeded",
  partly_succeeded: "The run partly succeeded",
  failed: "The run failed",
  unclear: "The outcome is unclear",
};

interface Props {
  investigation: Investigation | null;
  flagged: boolean;
  action: (() => Promise<void>) | null;
  onSelect: (step: number) => void;
}

export function InvestigationPanel({ investigation, flagged, action, onSelect }: Props) {
  const router = useRouter();
  const running = investigation?.status === "running";

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, router]);

  const report = investigation?.report;
  return (
    <section className="panel investigation" id="investigation">
      <h2>Crash investigation</h2>
      {!investigation && !action && <p>This run hasn&apos;t been investigated.</p>}
      {running && <p role="status" className="scanning">Reading the recording. This can take a few minutes.</p>}
      {investigation?.status === "failed" && <p className="trouble">{investigation.error}</p>}
      {report && <ReportBody report={report} onSelect={onSelect} />}
      {report && (
        <details>
          <summary>
            How it got there: {plural(investigation.trail.length, "action")}
            {investigation.costUsd !== null && `, ${formatCost(investigation.costUsd)}`}
          </summary>
          <ol>
            {investigation.trail.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ol>
          <p>Written by {investigation.model}. Every quote was checked against the recording. The conclusions are the model&apos;s own.</p>
        </details>
      )}
      {action && !running && (
        <form action={action}>
          {!investigation && !flagged && <p>The automatic checks found nothing. Investigate if the result seems wrong.</p>}
          {!investigation && <p>An agent reads the run and files a report that cites exact steps. It sends the recorded steps to the Anthropic API and uses your API credit.</p>}
          <SubmitButton className={report ? undefined : "primary"} pending="Starting">
            <Radar aria-hidden="true" />{investigation ? "Investigate again" : "Investigate this run"}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}

function ReportBody({ report, onSelect }: { report: Report; onSelect: (step: number) => void }) {
  return (
    <div className="report">
      <h3>{OUTCOMES[report.outcome]}</h3>
      <p><InlineCode text={report.summary} /></p>
      {report.rootCause && (
        <>
          <h4>
            Where it went wrong: <button className="link" onClick={() => onSelect(report.rootCause!.step)}>step {report.rootCause.step}</button>
          </h4>
          <p><InlineCode text={report.rootCause.explanation} /></p>
        </>
      )}
      <h4>Evidence</h4>
      <ul className="evidence">
        {report.evidence.map((item, index) => (
          <li key={index}>
            <button className="link" onClick={() => onSelect(item.step)}>Step {item.step}</button>
            <q>{item.quote}</q>
            <span><InlineCode text={item.meaning} /></span>
          </li>
        ))}
      </ul>
      {report.prevention.length > 0 && (
        <>
          <h4>How to prevent it</h4>
          <ul>
            {report.prevention.map((item, index) => (
              <li key={index}><InlineCode text={item} /></li>
            ))}
          </ul>
        </>
      )}
      <p>Confidence: {report.confidence}</p>
    </div>
  );
}
