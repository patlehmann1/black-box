# Black Box

A flight recorder for AI agents. When a run goes wrong, open it in Black Box, find the step where it broke, and see the evidence.

It records [Claude Code](https://code.claude.com/docs) sessions today.

## What it does

- **Imports sessions** from Claude Code transcripts, subagents included. Secrets are stripped on your machine before anything is sent.
- **Shows the big picture:** runs over time, the most common findings, and the tools that fail most, filtered by project and date.
- **Replays a run** step by step on a timeline of context size, tool time, and who acted. Every step has its own link.
- **Flags likely failures** without a model: checks left failing, repeated failures, loops, API errors, interruptions, and denied tool calls.
- **Investigates crashes** with an agent that reads the recording and reports the root cause. Each quote it cites must appear in the step it names, or the report goes back for correction.
- **Forks a run** at any step of the main agent, with a new prompt, instruction, tool result, or model, and shows the rerun beside the original. No real commands run.
- **Tests the investigator** against runs with known answers, and compares models, effort levels, and prompts side by side.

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

## Fork and rerun

Open a run, select a step, and choose **Fork from step**. You can edit a prompt or a tool result, add an instruction, switch models, or change nothing to see how much a run varies by chance. Keep the page open while it works.

The rerun never touches your files. Each tool call gets its result from one of three places, and the page shows which:

- **Recorded:** the original made the same call, and every change to the project before it was also the same. A test run recorded after one fix is never reused for a different fix.
- **Simulated:** a model works out what the call would have returned, using the recording as evidence. Details it had to make up, such as a file the recording never shows, are marked as invented.
- **Written by hand:** you supply the result. Pick **Ask me for the result** to do this for every new call.

Know the limits. A simulated result is a guess, so a passing test in a rerun is a lead to try for real, not proof. The invented marks come mostly from the simulator itself, so it can miss some. Recordings don't include Claude Code's system prompt, its tool definitions, or replayable thinking, so Black Box uses its own short prompt and tool descriptions. Even a retry with no changes is not an exact repeat. Reruns stop after 30 turns, use only the model you pick, and don't receive prompts you sent after the fork point.

## Evals

An eval asks one question: does the investigator find the right cause?

1. Open a run and choose **Label this run**. Record how it turned out and the step where it first went wrong. You can accept more than one answer. `npm run sample` loads 17 runs that are already labeled.
2. Open **Evals**, choose real runs, samples, or both, pick a model, effort level, and prompt, and run it. Keep the page open while it works.
3. Compare versions run by run.

The built-in prompts are numbered, and old ones stay in the list, so you can always test a new prompt against the last one on the same recordings.

How scoring works:

- A pass needs the right outcome and the right step. For a run where nothing went wrong, the right answer is no cause at all, so false alarms count against a version.
- Samples and real runs are always scored separately, even when one eval covers both.
- The automatic checks can be scored too. They're free, and they set the bar a model has to beat.
- API outages are reported as errors, not misses, and can be retried. A run that ends without a report is a miss.
- Another model never fills in during an eval, so every score belongs to the model it names.
- If a recording changes after it was labeled, it sits out until you check the label again.

Know the limits. The score checks the step, not the wording of the explanation. The sample runs were written for this project, so they are easier to agree on than real ones. With few runs, a small difference between versions can be luck. Label your own runs for a score you can trust, and label each one before you investigate it, so the answer doesn't sway yours.

The sample set was corrected once, after the first scored eval. Prompt 1 passed 11 of the original 17 and found all 8 causes. Checking its misses showed that most came from sample runs that didn't prove their own success, and one label was wrong. Those runs were rewritten, and Prompt 2 added a rule for missing evidence. Scores from before and after that change can't be compared, and the later ones come from a set that was fixed with the answers in view.

## Privacy

- Redaction covers common API keys, tokens, private keys, passwords, emails, and home folder names. It works by pattern, so it can miss things. Use `--redact` for names and terms it can't know.
- Runs are private until the owner publishes them. Re-importing a run makes it private again. Its investigations and forks are kept if the session only got longer, and removed if earlier steps changed, for example because you added a `--redact` term.
- Investigating a run, testing the investigator on it, or forking it sends its redacted steps to the Anthropic API.
- Forks are private until you publish both the fork and its run.
- Eval scores are private until you publish them. Visitors then see the totals, and individual answers only for runs you have also published.

## Deploy

1. Set `DATABASE_URL` to a Postgres database and run `npm run db:migrate`.
2. Set `OWNER_TOKEN` to a long random value. Without it, production has no owner and accepts no imports.
3. Run `npm run build` and `npm start`.
4. On your own machine, set `BLACKBOX_URL` and the same `OWNER_TOKEN` in `.env.local`, then import.

Investigations run after the response is sent and can take up to five minutes, so the host must allow that. Some hosts also cap request size, which limits how long an imported session can be.

### On Cloudflare

Cloudflare builds use [vinext](https://github.com/cloudflare/vinext) and need the Workers Paid plan. Pages take more processing time than the free plan allows.

1. Create a Postgres database, for example on Neon, and run `npm run db:migrate` against it.
2. In the Cloudflare dashboard, create a Hyperdrive configuration for that database with caching turned off. Cached queries would show runs as public after you make them private.
3. Put the configuration's ID in `cloudflare.config.ts`.
4. Put `OWNER_TOKEN` and `ANTHROPIC_API_KEY` in `.env.deploy`, which Git ignores.
5. Run `npx cf auth login`, then `npm run build:vinext` and `npx cf deploy --secrets-file .env.deploy`.

Each investigation, eval result, and fork runs in its own [Workflow](https://developers.cloudflare.com/workflows/), because Workers cancel anything still running 30 seconds after a response.

## How it fits together

| Part | Where |
|---|---|
| Transcript parser, redaction, pricing, failure checks | `src/lib/trace` |
| Investigator agent, its tools, and citation checks | `src/lib/investigator` |
| Forks: rebuilding the conversation, reusing results, simulating the rest | `src/lib/forks` |
| Eval scoring, labels, and the work queue | `src/lib/evals` |
| Storage and access rules | `src/lib/runs.ts`, `src/lib/auth.ts` |
| Importer | `src/cli/import.ts` |
| Background work, and its Cloudflare version | `src/lib/jobs.ts`, `worker` |

Costs are estimates at Anthropic's API list prices, not what a subscription charges. Update the rates in `src/lib/trace/pricing.ts` when they change.

## Checks

```bash
npm test && npm run typecheck && npm run lint && npm audit
```

## Next

- Publish investigator scores on labeled runs from real sessions
- Live runs with approval gates and budget limits

## License

[MIT](LICENSE)
