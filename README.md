# Black Box

A flight recorder for AI agents. When a run goes wrong, open it in Black Box, find the step where it broke, and see the evidence.

It records [Claude Code](https://code.claude.com/docs) sessions today.

## What it does

- **Imports sessions** from Claude Code transcripts, subagents included. Secrets are stripped on your machine before anything is sent.
- **Shows the big picture:** runs over time, the most common findings, and the tools that fail most, filtered by project and date.
- **Replays a run** step by step on a timeline of context size, tool time, and who acted. Every step has its own link.
- **Flags likely failures** without a model: checks left failing, repeated failures, loops, API errors, interruptions, and denied tool calls.
- **Investigates crashes** with an agent that reads the recording and reports the root cause. Each quote it cites must appear in the step it names, or the report goes back for correction.

## Run it

You need Node 22 or later.

```bash
npm install
npm run dev
```

Then, in a second terminal:

```bash
npm run sample    # made-up runs, some that failed and some that went well
npm run import    # your 10 most recent Claude Code sessions
```

Open http://127.0.0.1:3000. Development uses an embedded Postgres in `.data`, so there is no database to set up.

The investigator needs Anthropic credentials. Copy `.env.example` to `.env.local` and set `ANTHROPIC_API_KEY`. Each investigation uses paid API credit, and its cost is shown with the report.

### Import options

```bash
npm run import -- --latest 3 --project my-app
npm run import -- --redact "Client Name" --redact "Project Codename"
npm run import -- --dry-run --out payload.json    # inspect exactly what would be sent
```

## Privacy

- Redaction covers common API keys, tokens, private keys, passwords, emails, and home folder names. It works by pattern, so it can miss things. Use `--redact` for names and terms it can't know.
- Runs are private until the owner publishes them. Re-importing a run makes it private again.
- Investigating a run sends its redacted steps to the Anthropic API.

## Deploy

1. Set `DATABASE_URL` to a Postgres database and run `npm run db:migrate`.
2. Set `OWNER_TOKEN` to a long random value. Without it, production has no owner and accepts no imports.
3. Run `npm run build` and `npm start`.
4. On your own machine, set `BLACKBOX_URL` and the same `OWNER_TOKEN` in `.env.local`, then import.

Investigations run after the response is sent and can take up to five minutes, so the host must allow that. Some hosts also cap request size, which limits how long an imported session can be.

## How it fits together

| Part | Where |
|---|---|
| Transcript parser, redaction, pricing, failure checks | `src/lib/trace` |
| Investigator agent, its tools, and citation checks | `src/lib/investigator` |
| Storage and access rules | `src/lib/runs.ts`, `src/lib/auth.ts` |
| Importer | `src/cli/import.ts` |

Costs are estimates at Anthropic's API list prices, not what a subscription charges. Update the rates in `src/lib/trace/pricing.ts` when they change.

## Checks

```bash
npm test && npm run typecheck && npm run lint && npm audit
```

## Next

- Eval suites: turn a failed run into a repeatable test and compare agent versions
- A labeled set of failed runs, to measure how often the investigator finds the right cause
- Fork a run at any step and rerun it from there
- Live runs with approval gates and budget limits
