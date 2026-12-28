import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseClaudeCode } from "./claude-code";
import { estimateCost } from "./pricing";
import { Redactor } from "./redact";
import { detectSignals } from "./signals";
import { MAX_TEXT, runPayloadSchema, type Step } from "./types";

const at = (second: number) => `2026-12-01T10:00:${String(second).padStart(2, "0")}.000Z`;
const line = (row: object) => JSON.stringify({ sessionId: "s1", cwd: "/home/sam/app", ...row });
const prompt = (text: string, extra = {}) => line({ type: "user", uuid: text, timestamp: at(0), message: { content: text }, ...extra });
const usage = { input_tokens: 10, output_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 };
const block = (uuid: string, second: number, content: object, extra = {}) =>
  line({ type: "assistant", uuid, timestamp: at(second), message: { id: "m1", model: "claude-opus-5-6", content: [content], usage }, ...extra });
const result = (id: string, second: number, content: unknown, extra: object = {}, isError = false) =>
  line({ type: "user", uuid: `r-${id}`, timestamp: at(second), message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: isError }] }, ...extra });
const parse = (...lines: string[]) => parseClaudeCode([lines.join("\n")], new Redactor());

describe("parseClaudeCode", () => {
  it("counts usage once when a message spans several rows", () => {
    const { payload } = parse(
      prompt("go"),
      block("a", 1, { type: "text", text: "Looking" }),
      block("b", 2, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }),
      result("t1", 5, "file"),
    );
    const priced = payload!.steps.filter((step) => step.costUsd !== null);
    expect(priced).toHaveLength(1);
    expect(priced[0].contextTokens).toBe(1010);
    expect(payload!.steps[2]).toMatchObject({ kind: "tool", status: "ok", text: "file", durationMs: 3000 });
    expect(runPayloadSchema.parse(payload)).toBeTruthy();
  });

  it("separates denials from errors and ends as interrupted", () => {
    const { payload } = parse(
      prompt("go"),
      block("a", 1, { type: "tool_use", id: "t1", name: "Bash", input: {} }),
      result("t1", 2, "rejected", { toolDenialKind: "user-rejected" }, true),
      prompt("[Request interrupted by user for tool use]", { timestamp: at(3) }),
    );
    expect(payload!.steps[1].status).toBe("denied");
    expect(payload!.endState).toBe("interrupted");
  });

  it("ignores duplicate rows, survives a half-written line, and skips empty sessions", () => {
    const row = prompt("go");
    const parsed = parse(row, row, '{"type":"us');
    expect(parsed.payload!.steps).toHaveLength(1);
    expect(parsed.skippedLines).toBe(1);
    expect(parse(line({ type: "mode" })).payload).toBeNull();
  });

  it("merges subagent files in time order", () => {
    const { payload } = parseClaudeCode(
      [[prompt("go"), block("a", 5, { type: "text", text: "done" })].join("\n"), block("b", 3, { type: "text", text: "sub" }, { agentId: "x1" })],
      new Redactor(),
    );
    expect(payload!.steps.map((step) => step.agentId)).toEqual([null, "x1", null]);
  });

  it("redacts before truncating and removes NUL characters", () => {
    const secret = "sk-ant-" + "a".repeat(40);
    const { payload } = parse(prompt(`\u0000${"x".repeat(MAX_TEXT / 2 - 10)} ${secret} ${"y".repeat(MAX_TEXT)}`));
    expect(payload!.steps[0].text).not.toMatch(/sk-ant|aaaa|\u0000/);
    expect(runPayloadSchema.safeParse(payload).success).toBe(true);
  });
});

describe("Redactor", () => {
  it.each([
    ["ghp_" + "a1".repeat(18), "ghp_"],
    ["AKIA" + "ABCDEFGH12345678", "AKIA"],
    ["postgres://admin:hunter22@db.example.com/app", "hunter22"],
    ["DB_PASSWORD=correcthorse", "correcthorse"],
    ['"apiKey": "abcdef123456"', "abcdef123456"],
    ["Authorization: Bearer abcdefghijklmnop", "abcdefghijklmnop"],
    ["write to sam@example.com", "sam@example.com"],
    ["/Users/jordan/code/app.ts", "jordan"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----", "MIIabc"],
  ])("removes the sensitive part of %s", (text, sensitive) => {
    expect(new Redactor().text(text)).not.toContain(sensitive);
  });

  it("is stable when run twice", () => {
    const once = new Redactor().text("DB_PASSWORD=correcthorse at /home/sam/x, Bearer abcdefghijklmnop, a@b.co");
    const again = new Redactor();
    expect(again.text(once)).toBe(once);
    expect(again.counts).toEqual({});
  });

  it("leaves ordinary code alone", () => {
    const code = "const tokens = usage.output_tokens; // max_tokens: 16000\nsrc/lib/tokenizer.ts";
    expect(new Redactor().text(code)).toBe(code);
  });

  it("strips custom terms and secret-named fields", () => {
    const redactor = new Redactor(["Acme (West)"]);
    expect(redactor.value({ note: "for acme (west)", password: "abc" })).toEqual({ note: "for [redacted]", password: "[redacted secret value]" });
  });
});

describe("estimateCost", () => {
  it("prices one-hour cache writes at twice input and cache reads at the model's own rate", () => {
    const cost = estimateCost("claude-opus-5-6", {
      input_tokens: 1_000_000,
      output_tokens: 1_000_000,
      cache_read_input_tokens: 1_000_000,
      cache_creation_input_tokens: 2_000_000,
      cache_creation: { ephemeral_1h_input_tokens: 1_000_000, ephemeral_5m_input_tokens: 1_000_000 },
    });
    expect(cost).toBeCloseTo(4 + 20 + 0.2 + 5 + 8);
  });

  it("does not guess for unknown models", () => {
    expect(estimateCost("some-new-model", usage)).toBeNull();
  });
});

describe("detectSignals", () => {
  const sample = (name: string) => parseClaudeCode([readFileSync(`fixtures/${name}.jsonl`, "utf8")], new Redactor()).payload!;
  const tool = (command: string, status: Step["status"], text = ""): Step => ({
    ...sample("sample-clean").steps[1], toolName: "Bash", input: JSON.stringify({ command }), status, text,
  });

  it("flags a run that ends with its tests failing", () => {
    const { steps, endState } = sample("sample-failed");
    const signals = detectSignals(steps, endState);
    expect(signals[0]).toMatchObject({ code: "check_left_failing", severity: "fail" });
    expect(steps[signals[0].steps[0]].text).toContain("1 failed");
    expect(signals.map(({ code }) => code)).toContain("repeated_failure");
  });

  it("does not flag an error the agent recovered from", () => {
    const { steps, endState } = sample("sample-clean");
    expect(detectSignals(steps, endState)).toEqual([]);
  });

  it("flags identical calls with identical results, but not polling that changes", () => {
    const codes = (steps: Step[]) => detectSignals(steps, "finished").map(({ code }) => code);
    expect(codes([1, 2, 3].map(() => tool("ls", "ok", "same")))).toEqual(["loop"]);
    expect(codes(["1", "2", "3"].map((text) => tool("ls", "ok", text)))).toEqual([]);
  });
});
