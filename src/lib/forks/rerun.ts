import Anthropic from "@anthropic-ai/sdk";
import type { Database } from "../db";
import type { Fork, Run } from "../db/schema";
import { describeError } from "../model-errors";
import { getSteps } from "../runs";
import { estimateCost } from "../trace/pricing";
import { agentPrompt, applyChange, buildHistory, buildTools } from "./conversation";
import { addCost, answerStep, saveProgress, type Progress } from "./forks";
import { findRecorded } from "./recording";
import { findInvented, simulateCall } from "./simulate";
import type { ForkStep, PendingCall } from "./types";

export const MAX_TURNS = 30;
const CALL_LIMIT_MS = 200_000;
/** The open page asks for more work, so each request stops early enough to stay inside the host's time limit. */
const WORK_MS = 60_000;

const STOPPED_SHORT: Record<string, string> = {
  refusal: "The model declined to continue.",
  max_tokens: "The model ran out of room in a single reply.",
  model_context_window_exceeded: "The conversation no longer fits in the model's context.",
};

/** Moves a claimed fork forward, saving after every model call so nothing paid for is lost. No real tool ever runs. */
export async function advanceFork(db: Database, run: Run, fork: Fork, client?: Anthropic, workMs = WORK_MS): Promise<void> {
  const recorded = await getSteps(db, run.id);
  const original = applyChange(recorded, fork.change);
  const history = buildHistory(recorded, fork.start, fork.change);
  const tools = buildTools(recorded);
  const deadline = Date.now() + workMs;
  let { messages, steps, pending } = fork;

  const save = (progress: Progress) => saveProgress(db, fork, { messages, steps, pending, ...progress });
  const pay = (message: Pick<Anthropic.Message, "model" | "usage">) => addCost(db, fork.id, estimateCost(message.model, message.usage));
  const answer = (call: PendingCall, step: ForkStep) => {
    steps = [...steps, step];
    pending = pending.map((item) => (item.id === call.id ? { ...item, answer: { text: step.text, failed: step.status === "error" } } : item));
  };

  try {
    client ??= new Anthropic();
    while (true) {
      const call = pending.find((item) => !item.answer);
      if (call) {
        const match = findRecorded(original, fork.start, steps.filter((step) => step.kind === "tool"), { toolName: call.name, input: JSON.stringify(call.input) });
        if (match !== null) {
          answer(call, answerStep(call, original[match].text, original[match].status !== "ok", "recorded", { recordedStep: match }));
          continue;
        }
        if (fork.newCalls === "ask" && !call.simulate) {
          await save({ status: "waiting", leasedUntil: null });
          return;
        }
        const { result, message } = await simulateCall(client, original, fork.start, steps, call, AbortSignal.timeout(CALL_LIMIT_MS));
        await pay(message);
        if (!result) {
          await save({ status: "waiting", error: "The simulator couldn't produce a result for this call, so it needs yours.", leasedUntil: null });
          return;
        }
        answer(call, answerStep(call, result.output, result.failed, "simulated", { invented: findInvented(result, [...original, ...steps], call) }));
      } else {
        if (pending.length) {
          messages = [...messages, { role: "user", content: pending.map(toToolResult) }];
          pending = [];
        }
        if (messages.filter((message) => message.role === "assistant").length >= MAX_TURNS) {
          await save({ status: "failed", error: `The rerun was cut off after ${MAX_TURNS} turns.`, leasedUntil: null });
          return;
        }
        const reply = await client.messages.create(
          {
            model: fork.model,
            max_tokens: 16_000,
            thinking: { type: "adaptive", display: "summarized" },
            output_config: { effort: fork.effort },
            cache_control: { type: "ephemeral" },
            system: agentPrompt(run.project),
            tools,
            messages: [...history, ...messages],
          },
          { signal: AbortSignal.timeout(CALL_LIMIT_MS) },
        );
        await pay(reply);
        steps = [...steps, ...reply.content.flatMap(toStep)];
        if (reply.stop_reason !== "tool_use") {
          const finished = reply.stop_reason === "end_turn";
          const error = finished ? null : (STOPPED_SHORT[reply.stop_reason ?? ""] ?? "The model stopped before finishing.");
          await save({ status: finished ? "done" : "failed", error, leasedUntil: null });
          return;
        }
        messages = [...messages, { role: "assistant", content: reply.content }];
        pending = reply.content.flatMap((block) => (block.type === "tool_use" ? { id: block.id, name: block.name, input: block.input, answer: null } : []));
      }
      const outOfTime = Date.now() > deadline;
      if (!(await save({ error: null, ...(outOfTime && { leasedUntil: null }) })) || outOfTime) return;
    }
  } catch (cause) {
    await save({ status: "error", error: describeError(cause), leasedUntil: null });
  }
}

const toToolResult = ({ id, answer }: PendingCall): Anthropic.ToolResultBlockParam => ({
  type: "tool_result",
  tool_use_id: id,
  content: answer?.text || "(no output)",
  is_error: answer?.failed ?? false,
});

function toStep(block: Anthropic.ContentBlock): ForkStep[] {
  const kind = block.type === "thinking" ? "thinking" : "assistant";
  const text = block.type === "thinking" ? block.thinking : block.type === "text" ? block.text : "";
  return text.trim() ? [{ kind, status: "ok", agentId: null, toolName: null, input: null, text, source: null, recordedStep: null }] : [];
}
