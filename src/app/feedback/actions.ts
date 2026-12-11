"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { addFeedback, checkFeedback, newFeedbackId, updateFeedback, MAX_SHOTS, SHOT_TYPES, type FeedbackKind, type FeedbackStatus } from "@/lib/feedback";
import { getFiles } from "@/lib/services";
import { MAX_FILE_BYTES, safeName } from "@/lib/files";

export type FeedbackState = { ok: boolean; message: string; at?: number } | null;

/** The floating + button: anyone signed in can add a feature idea or a bug. */
export async function submitFeedback(_prev: FeedbackState, form: FormData): Promise<FeedbackState> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sign in with your Avant account first." };
  const kind = form.get("kind");
  const text = String(form.get("text") ?? "");
  const problem = checkFeedback(kind, text);
  if (problem) return { ok: false, message: problem };
  const shots = form.getAll("shots").filter((f): f is File => f instanceof File && f.size > 0);
  if (shots.length > MAX_SHOTS) return { ok: false, message: `Up to ${MAX_SHOTS} screenshots, please.` };
  const bad = shots.find((f) => !SHOT_TYPES.test(f.type) || f.size > MAX_FILE_BYTES);
  if (bad) return { ok: false, message: `${bad.name} isn't a PNG, JPG, GIF or WebP image under 15 MB.` };
  try {
    const id = newFeedbackId(kind as FeedbackKind);
    const files: string[] = [];
    const store = shots.length ? getFiles() : null;
    if (store) {
      const used = new Set<string>();
      for (const [n, f] of shots.entries()) {
        let name = safeName(f.name || `screenshot-${n + 1}.png`);
        if (used.has(name)) name = `${n + 1}-${name}`;
        used.add(name);
        files.push((await store.put(`feedback/${id}/${name}`, Buffer.from(await f.arrayBuffer()), f.type)).path);
      }
    }
    await addFeedback(getDb(), { id, kind: kind as FeedbackKind, text, page: String(form.get("page") ?? ""), by: user.name ?? user.email, byEmail: user.email, files });
    const note = shots.length && !store ? " Screenshots weren't saved: file storage isn't set up yet." : files.length ? ` With ${files.length} screenshot${files.length === 1 ? "" : "s"}.` : "";
    return { ok: !(shots.length && !store), message: `${kind === "Bug" ? "Bug" : "Idea"} logged (${id}).${note} Thanks!`, at: Date.now() };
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
