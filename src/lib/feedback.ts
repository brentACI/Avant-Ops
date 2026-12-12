import type { SheetsDb } from "@/lib/sheets";
import { feedback, FEEDBACK_KINDS, FEEDBACK_STATUSES } from "@/schema/db";

export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export type FeedbackItem = { id: string; at: string; kind: FeedbackKind; text: string; page: string; by: string; byEmail: string; status: FeedbackStatus; note: string; updatedAt: string; files: string[] };

export const MAX_FEEDBACK = 5000;

/** Checks a submission. Returns an error message, or null if it's fine. */
export function checkFeedback(kind: unknown, text: unknown): string | null {
  if (!FEEDBACK_KINDS.includes(kind as FeedbackKind)) return "Pick Add feature or Report bug.";
  const t = String(text ?? "").trim();
  if (t.length < 3) return "Write a few words about it.";
  if (t.length > MAX_FEEDBACK) return `Keep it under ${MAX_FEEDBACK} characters.`;
  return null;
}

/**
 * One button for ideas and bugs (Brent, 2026-12-12: "I often forget to click Add feature versus Report bug").
 * The type is read from the words: anything that sounds broken is a Bug, the rest is a Feature.
 * Admins can still see the text, so a wrong guess costs nothing.
 */
const BUG_WORDS = /\b(bug|broken|breaks?|crash(es|ed)?|errors?|fail(s|ed|ing|ure)?|failed|wrong|stuck|freez(e|es|ing)|frozen|doesn'?t|does not|didn'?t|won'?t|can'?t|cannot|isn'?t|not working|no longer|missing|blank|glitch|quirk|weird|strange|covered|overlap(s|ping)?|cut off|typo|mistake|should (?:not|be|close|open|go|show)|instead of)\b/i;
export function guessKind(text: string): FeedbackKind {
  return BUG_WORDS.test(text) ? "Bug" : "Feature";
}

/** Only the app's own paths are kept (no full URLs, no query strings with secrets). */
export function cleanPage(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s.startsWith("/") || s.startsWith("//")) return "";
  return s.split(/[?#]/)[0].slice(0, 200);
}

/** Adds one item as New. Returns its id. */
export async function addFeedback(
  db: SheetsDb,
  f: { kind: FeedbackKind; text: string; page: string; by: string; byEmail: string; id?: string; files?: string[] },
  now = new Date(),
): Promise<string> {
  await db.ensureTables([feedback]);
  const at = now.toISOString();
  const id = f.id ?? newFeedbackId(f.kind, now);
  await db.appendRows(feedback, [
    { id, at, kind: f.kind, text: f.text.trim().slice(0, MAX_FEEDBACK), page: cleanPage(f.page), by: f.by, byEmail: f.byEmail, status: "New", note: "", updatedAt: at, files: (f.files ?? []).join("\n") },
  ]);
  return id;
}

/** "BUG-202612111342-x7q": made before saving, so screenshots can be stored under it first. */
export function newFeedbackId(kind: FeedbackKind, now = new Date()): string {
  const prefix = kind === "Bug" ? "BUG" : "FEAT";
  return `${prefix}-${now.toISOString().replace(/\D/g, "").slice(0, 12)}-${Math.random().toString(36).slice(2, 5)}`;
}

export const MAX_SHOTS = 6;
export const SHOT_TYPES = /^image\/(png|jpeg|gif|webp)$/;

/** Every item, newest first. */
export async function readFeedback(db: SheetsDb): Promise<FeedbackItem[]> {
  const rows = await db.readTableIfExists(feedback);
  return rows
    .map((r) => {
      const v = r.values;
      const str = (k: string) => (v[k] == null ? "" : String(v[k]));
      return { id: str("id"), at: str("at"), kind: str("kind") as FeedbackKind, text: str("text"), page: str("page"), by: str("by"), byEmail: str("byEmail"), status: (str("status") || "New") as FeedbackStatus, note: str("note"), updatedAt: str("updatedAt"), files: str("files").split("\n").filter(Boolean) };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Sets an item's status and admin note. Returns false if the item isn't there any more. */
export async function updateFeedback(db: SheetsDb, id: string, status: FeedbackStatus, note: string, now = new Date()): Promise<boolean> {
  if (!FEEDBACK_STATUSES.includes(status)) throw new Error("Unknown status.");
  const rec = (await db.readTableIfExists(feedback)).find((r) => String(r.values.id) === id);
  if (!rec) return false;
  await db.updateFields(feedback, rec, { status, note: note.trim().slice(0, MAX_FEEDBACK), updatedAt: now.toISOString() });
  return true;
}
