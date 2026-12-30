import type Anthropic from "@anthropic-ai/sdk";
import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, json, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { Expected, ResultStatus } from "../evals/score";
import type { Effort, Version } from "../evals/version";
import type { Change, ForkStatus, ForkStep, NewCalls, PendingCall } from "../forks/types";
import type { Report } from "../investigator/report";
import type { RunPayload, Signal, Step } from "../trace/types";

export const runs = pgTable(
  "runs",
  {
    id: uuid().primaryKey().defaultRandom(),
    source: text().$type<RunPayload["source"]>().notNull(),
    externalId: text("external_id").notNull(),
    title: text().notNull(),
    project: text(),
    models: jsonb().$type<string[]>().notNull(),
    endState: text("end_state").$type<RunPayload["endState"]>().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    endedAt: timestamp("ended_at", { withTimezone: true }).notNull(),
    stepCount: integer("step_count").notNull(),
    toolCount: integer("tool_count").notNull(),
    errorCount: integer("error_count").notNull(),
    outputTokens: integer("output_tokens").notNull(),
    peakContext: integer("peak_context").notNull(),
    costUsd: doublePrecision("cost_usd").notNull(),
    unpricedMessages: integer("unpriced_messages").notNull(),
    signals: jsonb().$type<Signal[]>().notNull(),
    needsReview: boolean("needs_review").notNull(),
    /** One character per step, so the run list can draw each run without loading its steps. */
    tape: text().notNull(),
    isPublic: boolean("is_public").notNull().default(false),
    isSample: boolean("is_sample").notNull().default(false),
    importedAt: timestamp("imported_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("runs_source_external_id").on(table.source, table.externalId),
    index("runs_started_at").on(table.startedAt),
  ],
);

export const steps = pgTable(
  "steps",
  {
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    index: integer().notNull(),
    kind: text().$type<Step["kind"]>().notNull(),
    status: text().$type<Step["status"]>().notNull(),
    agentId: text("agent_id"),
    toolName: text("tool_name"),
    input: text(),
    text: text().notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    durationMs: doublePrecision("duration_ms"),
    model: text(),
    contextTokens: integer("context_tokens"),
    outputTokens: integer("output_tokens"),
    costUsd: doublePrecision("cost_usd"),
  },
  (table) => [primaryKey({ columns: [table.runId, table.index] })],
);

export const investigations = pgTable(
  "investigations",
  {
    id: uuid().primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    status: text().$type<"running" | "done" | "failed">().notNull(),
    model: text().notNull(),
    /** How long the recording was at the time. A re-import can add steps the report never saw. */
    stepCount: integer("step_count").notNull(),
    report: jsonb().$type<Report>(),
    trail: jsonb().$type<string[]>().notNull().default([]),
    error: text(),
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (table) => [
    index("investigations_run").on(table.runId, table.createdAt),
    uniqueIndex("investigations_one_running").on(table.runId).where(sql`${table.status} = 'running'`),
  ],
);

export const forks = pgTable(
  "forks",
  {
    id: uuid().primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    change: jsonb().$type<Change>().notNull(),
    /** The first original step that the rerun replaces. */
    start: integer().notNull(),
    model: text().notNull(),
    effort: text().$type<Effort>().notNull(),
    newCalls: text("new_calls").$type<NewCalls>().notNull(),
    status: text().$type<ForkStatus>().notNull().default("running"),
    /** Stored as json, not jsonb, which reorders keys. The API rejects thinking blocks when the conversation around them changes. */
    messages: json().$type<Anthropic.MessageParam[]>().notNull().default([]),
    steps: jsonb().$type<ForkStep[]>().notNull().default([]),
    pending: json().$type<PendingCall[]>().notNull().default([]),
    error: text(),
    costUsd: doublePrecision("cost_usd").default(0),
    isPublic: boolean("is_public").notNull().default(false),
    leasedUntil: timestamp("leased_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("forks_run").on(table.runId, table.createdAt)],
);

export const evalCases = pgTable("eval_cases", {
  runId: uuid("run_id").primaryKey().references(() => runs.id, { onDelete: "cascade" }),
  expected: jsonb().$type<Expected>().notNull(),
  /** The recording's tape when it was labeled. A different tape now means the step numbers may have moved. */
  tape: text().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const evalRuns = pgTable("eval_runs", {
  id: uuid().primaryKey().defaultRandom(),
  version: jsonb().$type<Version>().notNull(),
  trials: integer().notNull(),
  isPublic: boolean("is_public").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const evalResults = pgTable(
  "eval_results",
  {
    id: uuid().primaryKey().defaultRandom(),
    evalRunId: uuid("eval_run_id").notNull().references(() => evalRuns.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    trial: integer().notNull(),
    /** Copied from the case, so relabeling a run does not rewrite old scores. */
    expected: jsonb().$type<Expected>().notNull(),
    status: text().$type<ResultStatus>().notNull().default("pending"),
    report: jsonb().$type<Report>(),
    error: text(),
    costUsd: doublePrecision("cost_usd"),
    durationMs: doublePrecision("duration_ms"),
    startedAt: timestamp("started_at", { withTimezone: true }),
  },
  (table) => [uniqueIndex("eval_results_trial").on(table.evalRunId, table.runId, table.trial)],
);

export type Run = typeof runs.$inferSelect;
export type StoredStep = typeof steps.$inferSelect;
export type Fork = typeof forks.$inferSelect;
export type EvalRun = typeof evalRuns.$inferSelect;
export type EvalResult = typeof evalResults.$inferSelect;
export type Investigation = typeof investigations.$inferSelect;
