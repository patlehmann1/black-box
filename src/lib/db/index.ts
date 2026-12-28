import { mkdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

const holder = globalThis as { blackBoxDatabase?: Promise<Database> };

/** Kept on globalThis because dev reloads would otherwise open the embedded database twice and corrupt it. */
export function getDb(): Promise<Database> {
  holder.blackBoxDatabase ??= open().catch((error) => {
    holder.blackBoxDatabase = undefined;
    throw error;
  });
  return holder.blackBoxDatabase;
}

async function open(): Promise<Database> {
  if (process.env.DATABASE_URL) {
    return drizzlePostgres(postgres(process.env.DATABASE_URL, { prepare: false }), { schema });
  }
  if (process.env.NODE_ENV === "production") throw new Error("DATABASE_URL is required in production.");
  mkdirSync(".data", { recursive: true });
  return openEmbedded(".data/pglite");
}

export async function openEmbedded(path?: string): Promise<Database> {
  const database = drizzlePglite(new PGlite(path), { schema });
  await migratePglite(database, { migrationsFolder: "drizzle" });
  return database;
}
