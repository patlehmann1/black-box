import { canIngest } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { saveRun } from "@/lib/runs";
import { runPayloadSchema } from "@/lib/trace/types";

export async function POST(request: Request) {
  if (!canIngest(request.headers.get("authorization"))) {
    return Response.json({ error: "OWNER_TOKEN is missing or wrong." }, { status: 401 });
  }
  // Browsers must ask permission before sending JSON across sites, so this keeps other pages out of an open dev server.
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return Response.json({ error: "Send JSON." }, { status: 415 });
  }
  const payload = runPayloadSchema.safeParse(await request.json().catch(() => null));
  if (!payload.success) {
    const issue = payload.error.issues[0];
    return Response.json({ error: `Invalid run at ${issue.path.join(".") || "top level"}: ${issue.message}` }, { status: 400 });
  }
  return Response.json(await saveRun(await getDb(), payload.data));
}
