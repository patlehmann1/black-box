import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";

/** Workers can't share a connection between requests, so each call opens its own. Hyperdrive does the pooling. */
export async function getDb(): Promise<Database> {
  return drizzle(postgres(env.HYPERDRIVE.connectionString, { max: 5 }), { schema });
}
