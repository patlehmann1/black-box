import { after } from "next/server";
import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { claimFork } from "@/lib/forks/forks";
import { advanceFork } from "@/lib/forks/rerun";
import { getRun } from "@/lib/runs";

export const maxDuration = 300;

/** The fork page calls this while it is open. Each call moves the rerun forward and returns without waiting for it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isOwner())) return Response.json({ error: "Sign in as the owner first." }, { status: 401 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send JSON." }, { status: 415 });
  }
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Fork not found." }, { status: 404 });
  const db = await getDb();
  const fork = await claimFork(db, id);
  const run = fork && (await getRun(db, fork.runId, true));
  if (run) after(() => advanceFork(db, run, fork));
  return Response.json({ started: Boolean(run) });
}
