import { isOwner } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getRun, getStep } from "@/lib/runs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; index: string }> }) {
  const { id, index } = await params;
  const db = await getDb();
  const run = await getRun(db, id, await isOwner());
  const step = run && /^\d{1,6}$/.test(index) ? await getStep(db, run.id, Number(index)) : null;
  if (!step) return Response.json({ error: "Step not found." }, { status: 404 });
  return Response.json(step, { headers: { "cache-control": "private, no-store" } });
}
