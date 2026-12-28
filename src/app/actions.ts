"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { isOwner, signIn, signOut } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { investigate } from "@/lib/investigator/agent";
import { deleteRun, finishInvestigation, getRun, getSteps, setPublic, startInvestigation } from "@/lib/runs";

async function ownedRun(id: string) {
  if (!(await isOwner())) throw new Error("Sign in as the owner first.");
  const db = await getDb();
  const run = await getRun(db, id, true);
  if (!run) throw new Error("Run not found.");
  return { db, run };
}

export async function investigateAction(id: string) {
  const { db, run } = await ownedRun(id);
  const investigationId = await startInvestigation(db, run.id);
  if (investigationId) {
    after(async () => {
      const result = await investigate(run, await getSteps(db, run.id));
      await finishInvestigation(db, investigationId, result);
    });
  }
  revalidatePath(`/runs/${run.id}`);
}

export async function setPublicAction(id: string, isPublic: boolean) {
  const { db, run } = await ownedRun(id);
  await setPublic(db, run.id, isPublic);
  revalidatePath(`/runs/${run.id}`);
}

export async function deleteRunAction(id: string) {
  const { db, run } = await ownedRun(id);
  await deleteRun(db, run.id);
  redirect("/");
}

export async function signInAction(_previous: string | null, form: FormData): Promise<string | null> {
  if (!(await signIn(String(form.get("token") ?? "")))) return "That token doesn't match.";
  redirect("/");
}

export async function signOutAction() {
  await signOut();
  redirect("/");
}
