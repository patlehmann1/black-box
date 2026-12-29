import { isOwner } from "@/lib/auth";
import { runInBackground } from "@/lib/background";
import { getDb } from "@/lib/db";
import { claimResults, getEval } from "@/lib/evals/evals";

export const maxDuration = 300;

/** The eval page calls this while it is open. Each call starts a few investigations and returns without waiting for them. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isOwner())) return Response.json({ error: "Sign in as the owner first." }, { status: 401 });
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send JSON." }, { status: 415 });
  }
  const db = await getDb();
  const evalRun = await getEval(db, (await params).id, true);
  if (!evalRun) return Response.json({ error: "Eval not found." }, { status: 404 });
  const claimed = await claimResults(db, evalRun.id);
  await runInBackground(claimed.map(({ id }) => ({ kind: "eval", id })));
  return Response.json({ started: claimed.length });
}
