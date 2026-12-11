"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { addFeedback, checkFeedback, updateFeedback, type FeedbackKind, type FeedbackStatus } from "@/lib/feedback";

export type FeedbackState = { ok: boolean; message: string; at?: number } | null;

/** The floating + button: anyone signed in can add a feature idea or a bug. */
export async function submitFeedback(_prev: FeedbackState, form: FormData): Promise<FeedbackState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sign in with your Avant account first." };
  const kind = form.get("kind");
  const text = String(form.get("text") ?? "");
  const problem = checkFeedback(kind, text);
  if (problem) return { ok: false, message: problem };
  try {
    const id = await addFeedback(getDb(), { kind: kind as FeedbackKind, text, page: String(form.get("page") ?? ""), by: user.name ?? user.email, byEmail: user.email });
    return { ok: true, message: `${kind === "Bug" ? "Bug" : "Idea"} logged (${id}). Thanks!`, at: Date.now() };
  } catch (e) {
    return { ok: false, message: `Couldn't save it: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Admins triage the list on /feedback. */
export async function setFeedbackStatus(_prev: FeedbackState, form: FormData): Promise<FeedbackState> {
  const user = await getCurrentUser("users");
  if (!user) return { ok: false, message: "Only admins can change feedback." };
  try {
    const ok = await updateFeedback(getDb(), String(form.get("id") ?? ""), String(form.get("status") ?? "") as FeedbackStatus, String(form.get("note") ?? ""));
    if (!ok) return { ok: false, message: "That item isn't there any more." };
    refresh();
    return { ok: true, message: "Saved.", at: Date.now() };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
