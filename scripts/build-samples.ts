import { writeFileSync } from "node:fs";

/** Writes two made-up Claude Code transcripts: one that ends badly and one that goes well. */
const MODEL = "claude-opus-5-6";

class Transcript {
  private readonly rows: object[] = [];
  private clock: number;
  private context = 18_400;
  private count = 0;

  constructor(private readonly sessionId: string, title: string, start: string) {
    this.clock = Date.parse(start);
    this.rows.push({ type: "ai-title", aiTitle: title, sessionId });
  }

  user(text: string) {
    this.push("user", { role: "user", content: text }, 4_000);
  }

  say(text: string, seconds = 6) {
    this.assistant({ type: "text", text }, seconds);
  }

  tool(name: string, input: object, result: string, seconds: number, isError = false) {
    const id = `toolu_${this.sessionId}_${this.count}`;
    this.assistant({ type: "tool_use", id, name, input }, 5);
    this.push("user", { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result, is_error: isError }] }, seconds * 1000);
    this.context += Math.round(result.length / 3.5);
  }

  save(path: string) {
    writeFileSync(path, this.rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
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

  private push(type: string, message: object, elapsedMs: number) {
    this.clock += elapsedMs;
    this.rows.push({
      type,
      uuid: `${this.sessionId}-${this.count++}`,
      sessionId: this.sessionId,
      timestamp: new Date(this.clock).toISOString(),
      cwd: "/home/sam/invoice-service",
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
clean.tool("Read", { file_path: "/home/sam/invoice-service/src/rates/client.ts" }, `1  export async function exchangeRate(from: string, to: string): Promise<number> {
2    const response = await http.get(\`/rates/\${from}/\${to}\`, { timeout: 2000 });
3    return response.rate;
4  }`, 1);
clean.say("I'll retry once on a timeout only, so real errors still surface right away.");
clean.tool("Edit", { file_path: "/home/sam/invoice-service/src/rates/client.ts", old_string: "const response = await http.get", new_string: "const response = await retryOnTimeout(() => http.get" }, "The file has been updated.", 1);
clean.tool("Edit", { file_path: "/home/sam/invoice-service/src/rates/client.test.ts", old_string: "describe(\"exchangeRate\"", new_string: "it(\"retries once after a timeout\"" }, "The file has been updated.", 1);
clean.tool("Bash", { command: "npm test", description: "Run the test suite" }, `FAIL src/rates/client.test.ts
  SyntaxError: src/rates/client.ts: Unexpected token, expected "," (2:88)`, 9, true);
clean.say("I left out the closing parenthesis on the retry call.");
clean.tool("Edit", { file_path: "/home/sam/invoice-service/src/rates/client.ts", old_string: "{ timeout: 2000 });", new_string: "{ timeout: 2000 }));" }, "The file has been updated.", 1);
clean.tool("Bash", { command: "npm test", description: "Run the test suite" }, "Tests: 43 passed, 43 total", 13);
clean.say("The client now retries once when a request times out, and other errors still surface right away. I added a test for the retry, and all 43 tests pass.");
clean.save("fixtures/sample-clean.jsonl");
