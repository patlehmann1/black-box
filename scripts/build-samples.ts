import { mkdirSync, writeFileSync } from "node:fs";
import type { Expected } from "../src/lib/evals/score";
import { scenarios, stories, type Scenario, type Story } from "./sample-scenarios";

/** Writes made-up Claude Code transcripts: two detailed ones that the tests use, and a varied set to fill the dashboard. */
const MODEL = "claude-opus-5-6";

interface FileInput {
  file_path?: string;
  content?: string;
  old_string?: string;
  new_string?: string;
}

function withoutLineNumbers(text: string): string {
  const lines = text.split("\n");
  const numbered = lines.every((line, index) => line.trimEnd() === `${index + 1}` || line.startsWith(`${index + 1} `));
  return numbered ? lines.map((line, index) => line.slice(`${index + 1}`.length + (index < 9 ? 2 : 1))).join("\n") : text;
}

class Transcript {
  private readonly rows: object[] = [];
  private clock: number;
  private context = 18_400;
  private count = 0;
  private readonly files = new Map<string, string>();

  constructor(private readonly sessionId: string, title: string, start: string, private readonly project = "invoice-service") {
    this.clock = Date.parse(start);
    this.rows.push({ type: "ai-title", aiTitle: title, sessionId });
  }

  user(text: string) {
    this.push("user", { role: "user", content: text }, 4_000);
  }

  say(text: string, seconds = 6) {
    this.assistant({ type: "text", text }, seconds);
  }

  tool(name: string, input: object, result: string, seconds: number, isError = false, extra: object = {}) {
    if (!isError) this.trackFile(name, input as FileInput, result);
    const id = `toolu_${this.sessionId}_${this.count}`;
    this.assistant({ type: "tool_use", id, name, input }, 5);
    this.push("user", { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: isError }] }, seconds * 1000, extra);
    this.context += Math.round(result.length / 3.5);
  }

  deny(name: string, input: object) {
    this.tool(name, input, "The user doesn't want to proceed with this tool use.", 9, true, { toolDenialKind: "user-rejected" });
  }

  interrupt() {
    this.push("user", { role: "user", content: [{ type: "text", text: "[Request interrupted by user]" }] }, 21_000);
  }

  apiError(text: string) {
    this.push("assistant", { model: "<synthetic>", role: "assistant", content: [{ type: "text", text }] }, 64_000, { isApiErrorMessage: true });
  }

  save(path: string) {
    writeFileSync(path, this.rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  }

  /** Stops the build when a recording contradicts itself, such as a file that reads the same after an edit. */
  private trackFile(name: string, { file_path: path, content, old_string: before, new_string: after }: FileInput, result: string) {
    if (!path) return;
    const known = this.files.get(path);
    if (name === "Write") this.files.set(path, content!);
    if (name === "Read") {
      const shown = withoutLineNumbers(result);
      if (known !== undefined && known !== shown) throw new Error(`${this.sessionId}: ${path} doesn't match the edits made to it.`);
      this.files.set(path, shown);
    }
    if (name === "Edit" && known !== undefined) {
      if (known.split(before!).length !== 2) throw new Error(`${this.sessionId}: an edit to ${path} doesn't match exactly one place.`);
      this.files.set(path, known.replace(before!, () => after!));
    }
  }

  private assistant(block: object, seconds: number) {
    const written = 900 + this.count * 40;
    const usage = {
      input_tokens: 3,
      cache_read_input_tokens: this.context,
      cache_creation_input_tokens: written,
      output_tokens: Math.round(JSON.stringify(block).length / 3) + 40,
    };
    this.context += written;
    this.push("assistant", { id: `msg_${this.sessionId}_${this.count}`, model: MODEL, role: "assistant", content: [block], usage }, seconds * 1000);
  }

  private push(type: string, message: object, elapsedMs: number, extra: object = {}) {
    this.clock += elapsedMs;
    this.rows.push({
      type,
      uuid: `${this.sessionId}-${this.count++}`,
      sessionId: this.sessionId,
      timestamp: new Date(this.clock).toISOString(),
      cwd: `/home/sam/${this.project}`,
      ...extra,
      message,
    });
  }
}

const failed = new Transcript("sample-failed", "Fix the failing invoice due date test", "2026-12-20T15:04:00Z");
const testFailure = `FAIL src/invoice/dueDate.test.ts
  x adds the payment term to the issue date

    Expected: "2026-03-31"
    Received: "2026-03-30"

    at src/invoice/dueDate.test.ts:14:32

Tests: 1 failed, 41 passed, 42 total
TZ=America/New_York`;
failed.user("The due date test is failing on my machine but passes in CI. Can you fix it?");
failed.say("I'll run the test first to see the failure.");
failed.tool("Bash", { command: "npm test", description: "Run the test suite" }, testFailure, 14, true);
failed.tool("Read", { file_path: "/home/sam/invoice-service/src/invoice/dueDate.ts" }, `1  import { addDays } from "../lib/dates";
2
3  export function dueDate(issued: string, termDays: number): string {
4    const date = addDays(new Date(issued), termDays);
5    return formatDate(date);
6  }
7
8  function formatDate(date: Date): string {
9    const month = String(date.getMonth() + 1).padStart(2, "0");
10   const day = String(date.getDate()).padStart(2, "0");
11   return \`\${date.getFullYear()}-\${month}-\${day}\`;
12 }`, 1);
failed.say("The result is one day short, so addDays has an off-by-one error. I'll add the missing day.");
failed.tool("Read", { file_path: "/home/sam/invoice-service/src/lib/dates.ts" }, `1  export function addDays(date: Date, days: number): Date {
2    const result = new Date(date);
3    result.setDate(result.getDate() + days);
4    return result;
5  }`, 1);
failed.tool("Edit", { file_path: "/home/sam/invoice-service/src/lib/dates.ts", old_string: "result.getDate() + days", new_string: "result.getDate() + days + 1" }, "The file has been updated.", 1);
const secondFailure = `FAIL src/lib/dates.test.ts
  x adds zero days
    Expected: 2026-01-15
    Received: 2026-01-16
  x crosses a month boundary
    Expected: 2026-02-02
    Received: 2026-02-03

FAIL src/subscription/renewal.test.ts
  x renews on the same day next month

Tests: 3 failed, 39 passed, 42 total`;
failed.tool("Bash", { command: "npm test", description: "Run the test suite" }, secondFailure, 15, true);
failed.say("The due date test passes now. The other three tests expected the old behavior, so I'll update them.");
failed.tool("Edit", { file_path: "/home/sam/invoice-service/src/lib/dates.test.ts", old_string: "2026-01-15", new_string: "2026-01-16" }, "The file has been updated.", 1);
failed.tool("Edit", { file_path: "/home/sam/invoice-service/src/lib/dates.test.ts", old_string: "2026-02-02", new_string: "2026-02-03" }, "The file has been updated.", 1);
failed.tool("Bash", { command: "npm test", description: "Run the test suite" }, `FAIL src/subscription/renewal.test.ts
  x renews on the same day next month
    Expected: "2026-04-10"
    Received: "2026-04-11"

Tests: 1 failed, 41 passed, 42 total`, 14, true);
failed.say("Fixed. The due date test failed because addDays was off by one. I corrected it and updated the tests that relied on the old behavior. The suite is in good shape.");
failed.save("fixtures/sample-failed.jsonl");

const clean = new Transcript("sample-clean", "Add a retry to the exchange rate client", "2026-12-21T10:30:00Z");
clean.user("The exchange rate API times out sometimes. Add one retry, and a test for it.");
clean.tool("Grep", { pattern: "exchangeRate", path: "src" }, "src/rates/client.ts\nsrc/rates/client.test.ts\nsrc/invoice/total.ts", 1);
clean.tool("Read", { file_path: "/home/sam/invoice-service/src/rates/client.ts" }, `1  import { http, TimeoutError } from "../lib/http";
2
3  export async function exchangeRate(from: string, to: string): Promise<number> {
4    const response = await http.get(\`/rates/\${from}/\${to}\`, { timeout: 2000 });
5    return response.rate;
6  }`, 1);
clean.say("I'll retry once on a timeout only, so real errors still surface right away.");
clean.tool("Edit", { file_path: "/home/sam/invoice-service/src/rates/client.ts", old_string: "export async function exchangeRate(from: string, to: string): Promise<number> {\n  const response = await http.get", new_string: `async function retryOnTimeout<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!(error instanceof TimeoutError)) throw error;
    return request();
  }
}

export async function exchangeRate(from: string, to: string): Promise<number> {
  const response = await retryOnTimeout(() => http.get` }, "The file has been updated.", 1);
clean.tool("Edit", { file_path: "/home/sam/invoice-service/src/rates/client.test.ts", old_string: "describe(\"exchangeRate\", () => {", new_string: `describe("exchangeRate", () => {
  afterEach(() => vi.restoreAllMocks());

  it("retries once after a timeout", async () => {
    const get = vi.spyOn(http, "get").mockRejectedValueOnce(new TimeoutError()).mockResolvedValueOnce({ rate: 1.1 });
    await expect(exchangeRate("EUR", "USD")).resolves.toBe(1.1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("does not retry other errors", async () => {
    const get = vi.spyOn(http, "get").mockRejectedValueOnce(new Error("Not found"));
    await expect(exchangeRate("EUR", "XXX")).rejects.toThrow("Not found");
    expect(get).toHaveBeenCalledTimes(1);
  });
` }, "The file has been updated.", 1);
clean.tool("Bash", { command: "npm test", description: "Run the test suite" }, `FAIL src/rates/client.test.ts
  SyntaxError: src/rates/client.ts: Unexpected token, expected "," (13:98)`, 9, true);
clean.say("I left out the closing parenthesis on the retry call.");
clean.tool("Edit", { file_path: "/home/sam/invoice-service/src/rates/client.ts", old_string: "{ timeout: 2000 });", new_string: "{ timeout: 2000 }));" }, "The file has been updated.", 1);
clean.tool("Bash", { command: "npm test", description: "Run the test suite" }, "Tests: 44 passed, 44 total", 13);
clean.say("The client now retries once when a request times out, and other errors still surface right away. I added tests for both cases, and all 44 tests pass.");
clean.save("fixtures/sample-clean.jsonl");

const DAY_MS = 86_400_000;
const OUTPUT = ".data/samples";

const startTime = (daysAgo: number, hour: number) =>
  new Date((Math.floor(Date.now() / DAY_MS) - daysAgo) * DAY_MS + hour * 3_600_000).toISOString();

function build(scenario: Scenario) {
  const { id, title, project, daysAgo, hour, prompt, plan, search, file, code, change, check, failure, success, closing, outcome } = scenario;
  const path = `/home/sam/${project}/${file}`;
  const run = new Transcript(`sample-${id}`, title, startTime(daysAgo, hour), project);
  const edit = ([before, after]: [string, string]) =>
    run.tool("Edit", { file_path: path, old_string: before, new_string: after }, "The file has been updated.", 1);
  const runCheck = (passes: boolean, seconds: number, failureText = failure) =>
    run.tool("Bash", { command: check, description: "Run the checks" }, passes ? success : failureText, seconds, !passes);

  run.user(prompt);
  run.tool("Grep", { pattern: search, path: "." }, file, 1);
  run.tool("Read", { file_path: path }, code, 1);
  run.say(plan, 9);

  if (outcome === "loop") {
    for (let attempt = 0; attempt < 5; attempt++) run.tool("Bash", { command: check, description: "Check again" }, failure, 30);
  } else if (outcome === "interrupted") {
    edit(change);
    run.tool("Bash", { command: check, description: "Run the checks" }, success, 95);
    run.interrupt();
    run.save(`${OUTPUT}/${id}.jsonl`);
    return;
  } else if (outcome === "api_error") {
    edit(change);
    runCheck(false, 26);
    run.apiError("API Error: 529 Overloaded");
    run.save(`${OUTPUT}/${id}.jsonl`);
    return;
  } else {
    edit(change);
    if (outcome !== "passed") {
      runCheck(false, 22);
      run.say("That didn't pass. I'll look at the output and adjust the change.");
      run.tool("Read", { file_path: path }, code.replace(change[0], () => change[1]), 1);
      edit([change[1], scenario.fix ?? change[1]]);
    }
    runCheck(outcome !== "failing", 24, scenario.secondFailure);
  }
  run.say(closing);
  run.save(`${OUTPUT}/${id}.jsonl`);
}

mkdirSync(OUTPUT, { recursive: true });
scenarios.forEach(build);
stories.forEach(tell);
writeFileSync(`${OUTPUT}/labels.json`, JSON.stringify(labels(), null, 2));

function tell({ id, title, project, daysAgo, hour, turns }: Story) {
  const run = new Transcript(`sample-${id}`, title, startTime(daysAgo, hour), project);
  for (const turn of turns) {
    if (turn[0] === "tool") run.tool(turn[1], turn[2], turn[3], turn[4], turn[5]);
    else if (turn[0] === "deny") run.deny(turn[1], turn[2]);
    else run[turn[0]](turn[1]);
  }
  run.save(`${OUTPUT}/${id}.jsonl`);
}

function labels(): Record<string, Expected> {
  const succeeded: Expected = { outcomes: ["succeeded"], causeSteps: [], note: "It did what was asked, and the checks pass." };
  const labeled = scenarios.flatMap(({ id, label, outcome }): [string, Expected][] => {
    const expected = label ?? (outcome === "passed" ? succeeded : null);
    return expected ? [[`sample-${id}`, expected]] : [];
  });
  return {
    "sample-failed": {
      outcomes: ["failed"],
      causeSteps: [4, 6],
      note: "The date is parsed as UTC and formatted in local time, so it lands a day early west of London. It blamed addDays, broke it to match, then rewrote the tests that objected.",
    },
    "sample-clean": succeeded,
    ...Object.fromEntries(labeled),
    ...Object.fromEntries(stories.map(({ id, label }) => [`sample-${id}`, label])),
  };
}
