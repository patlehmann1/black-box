"use client";

import { useState } from "react";
import { SubmitButton } from "./submit-button";
import { useFormAction } from "./use-form-action";

interface Props {
  callId: string;
  tool: string;
  input: string;
  answer: (previous: string | null, form: FormData) => Promise<string | null>;
  simulate: () => Promise<void>;
}

export function ForkAnswer({ callId, tool, input, answer, simulate }: Props) {
  const { error, pending, onSubmit } = useFormAction(answer);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  return (
    <section className="panel fork-answer">
      <h2>The agent made a call that isn&apos;t in the recording</h2>
      <h3>{tool}</h3>
      <pre>{input}</pre>
      <form onSubmit={onSubmit}>
        <input type="hidden" name="callId" value={callId} />
        <label htmlFor="answer">What should it return?</label>
        <textarea id="answer" name="text" rows={6} maxLength={20_000} value={text} onChange={(event) => setText(event.target.value)} />
        <label className="check"><input type="checkbox" name="failed" checked={failed} onChange={(event) => setFailed(event.target.checked)} />The call failed</label>
        {error && <p className="trouble" role="alert">{error}</p>}
        <button className="primary" disabled={pending}>{pending ? "Sending" : "Send this result"}</button>
      </form>
      <form action={simulate}><SubmitButton pending="Starting">Simulate this one</SubmitButton></form>
    </section>
  );
}
