import { sql } from "drizzle-orm";
import { boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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

export type Run = typeof runs.$inferSelect;
export type StoredStep = typeof steps.$inferSelect;
export type Investigation = typeof investigations.$inferSelect;
