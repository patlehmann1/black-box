"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { isOwner, signIn, signOut } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { deleteCase, saveCase } from "@/lib/evals/cases";
import { deleteEval, getEval, resumeEval, setEvalPublic, startEval, stopEval } from "@/lib/evals/evals";
import { expectedSchema } from "@/lib/evals/score";
import { evalRequestSchema } from "@/lib/evals/version";
import { answerCall, createFork, deleteFork, getFork, resumeFork, setForkPublic, stopFork } from "@/lib/forks/forks";
import { answerSchema, forkRequestSchema } from "@/lib/forks/types";
import { investigate } from "@/lib/investigator/agent";
import { deleteRun, finishInvestigation, getRun, getSteps, setPublic, startInvestigation } from "@/lib/runs";

/** Browsers submit textareas with CRLF line endings, which would make unchanged text look edited. */
const textField = (form: FormData, name: string) => String(form.get(name) ?? "").replaceAll("\r\n", "\n");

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

export async function saveLabelAction(id: string, _previous: string | null, form: FormData): Promise<string | null> {
  const { db, run } = await ownedRun(id);
  const typed = String(form.get("causeSteps") ?? "").split(/[\s,]+/).filter(Boolean);
  if (typed.some((step) => !/^\d+$/.test(step) || Number(step) >= run.stepCount)) {
    return `Steps must be numbers from 0 to ${run.stepCount - 1}.`;
  }
  const expected = expectedSchema.safeParse({
    outcomes: form.getAll("outcomes"),
    causeSteps: [...new Set(typed.map(Number))].sort((a, b) => a - b),
    note: String(form.get("note") ?? "").trim(),
  });
  if (!expected.success) return expected.error.issues[0].message;
  await saveCase(db, run.id, run.tape, expected.data);
  revalidatePath(`/runs/${run.id}`);
  return null;
}

export async function removeLabelAction(id: string) {
  const { db, run } = await ownedRun(id);
  await deleteCase(db, run.id);
  revalidatePath(`/runs/${run.id}`);
}

export async function startEvalAction(_previous: string | null, form: FormData): Promise<string | null> {
  if (!(await isOwner())) return "Sign in as the owner first.";
  const request = evalRequestSchema.safeParse({
    ...Object.fromEntries(form),
    system: textField(form, "system"),
  });
  if (!request.success) return request.error.issues[0].message;
  const id = await startEval(await getDb(), request.data);
  if (!id) return "There are no labeled runs of that kind yet.";
  redirect(`/evals/${id}`);
}

async function ownedEval(id: string) {
  if (!(await isOwner())) throw new Error("Sign in as the owner first.");
  const db = await getDb();
  const evalRun = await getEval(db, id, true);
  if (!evalRun) throw new Error("Eval not found.");
  return { db, id: evalRun.id };
}

export async function stopEvalAction(evalId: string) {
  const { db, id } = await ownedEval(evalId);
  await stopEval(db, id);
  revalidatePath(`/evals/${id}`);
}

export async function resumeEvalAction(evalId: string) {
  const { db, id } = await ownedEval(evalId);
  await resumeEval(db, id);
  revalidatePath(`/evals/${id}`);
}

export async function setEvalPublicAction(evalId: string, isPublic: boolean) {
  const { db, id } = await ownedEval(evalId);
  await setEvalPublic(db, id, isPublic);
  revalidatePath(`/evals/${id}`);
}

export async function deleteEvalAction(evalId: string) {
  const { db, id } = await ownedEval(evalId);
  await deleteEval(db, id);
  redirect("/evals");
}

export async function createForkAction(runId: string, _previous: string | null, form: FormData): Promise<string | null> {
  const { db, run } = await ownedRun(runId);
  const request = forkRequestSchema.safeParse({ ...Object.fromEntries(form), text: textField(form, "text") });
  if (!request.success) return request.error.issues[0].message;
  const made = await createFork(db, run, request.data);
  if ("problem" in made) return made.problem;
  redirect(`/runs/${run.id}/forks/${made.id}`);
}

async function ownedFork(runId: string, forkId: string) {
  const { db, run } = await ownedRun(runId);
  const fork = await getFork(db, run.id, forkId, true);
  if (!fork) throw new Error("Fork not found.");
  return { db, id: fork.id, path: `/runs/${run.id}/forks/${fork.id}`, runPath: `/runs/${run.id}` };
}

export async function answerCallAction(runId: string, forkId: string, _previous: string | null, form: FormData): Promise<string | null> {
  const { db, id, path } = await ownedFork(runId, forkId);
  const answer = answerSchema.safeParse({ ...Object.fromEntries(form), text: textField(form, "text") });
  if (!answer.success) return answer.error.issues[0].message;
  const { callId, text, failed } = answer.data;
  const accepted = await answerCall(db, id, callId, { text, failed: failed === "on" });
  revalidatePath(path);
  return accepted ? null : "That call isn't waiting anymore.";
}

export async function simulateCallAction(runId: string, forkId: string, callId: string) {
  const { db, id, path } = await ownedFork(runId, forkId);
  await answerCall(db, id, callId, null);
  revalidatePath(path);
}

export async function stopForkAction(runId: string, forkId: string) {
  const { db, id, path } = await ownedFork(runId, forkId);
  await stopFork(db, id);
  revalidatePath(path);
}

export async function resumeForkAction(runId: string, forkId: string) {
  const { db, id, path } = await ownedFork(runId, forkId);
  await resumeFork(db, id);
  revalidatePath(path);
}

export async function setForkPublicAction(runId: string, forkId: string, isPublic: boolean) {
  const { db, id, path } = await ownedFork(runId, forkId);
  await setForkPublic(db, id, isPublic);
  revalidatePath(path);
}

export async function deleteForkAction(runId: string, forkId: string) {
  const { db, id, runPath } = await ownedFork(runId, forkId);
  await deleteFork(db, id);
  redirect(runPath);
}
