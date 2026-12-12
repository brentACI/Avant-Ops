"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { updateFeedback, type FeedbackStatus } from "@/lib/feedback";

export type FeedbackState = { ok: boolean; message: string; at?: number } | null;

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
