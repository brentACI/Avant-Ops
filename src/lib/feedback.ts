import type { SheetsDb } from "@/lib/sheets";
import { feedback, FEEDBACK_KINDS, FEEDBACK_STATUSES } from "@/schema/db";

export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];
export type FeedbackItem = { id: string; at: string; kind: FeedbackKind; text: string; page: string; by: string; byEmail: string; status: FeedbackStatus; note: string; updatedAt: string };

export const MAX_FEEDBACK = 5000;

/** Checks a submission. Returns an error message, or null if it's fine. */
export function checkFeedback(kind: unknown, text: unknown): string | null {
  if (!FEEDBACK_KINDS.includes(kind as FeedbackKind)) return "Pick Add feature or Report bug.";
  const t = String(text ?? "").trim();
  if (t.length < 3) return "Write a few words about it.";
  if (t.length > MAX_FEEDBACK) return `Keep it under ${MAX_FEEDBACK} characters.`;
  return null;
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
  f: { kind: FeedbackKind; text: string; page: string; by: string; byEmail: string },
  now = new Date(),
): Promise<string> {
  await db.ensureTables([feedback]);
  const at = now.toISOString();
  const prefix = f.kind === "Bug" ? "BUG" : "FEAT";
  const id = `${prefix}-${at.replace(/\D/g, "").slice(0, 12)}-${Math.random().toString(36).slice(2, 5)}`;
  await db.appendRows(feedback, [
    { id, at, kind: f.kind, text: f.text.trim().slice(0, MAX_FEEDBACK), page: cleanPage(f.page), by: f.by, byEmail: f.byEmail, status: "New", note: "", updatedAt: at },
  ]);
  return id;
}

/** Every item, newest first. */
export async function readFeedback(db: SheetsDb): Promise<FeedbackItem[]> {
  const rows = await db.readTableIfExists(feedback);
  return rows
    .map((r) => {
      const v = r.values;
      const str = (k: string) => (v[k] == null ? "" : String(v[k]));
      return { id: str("id"), at: str("at"), kind: str("kind") as FeedbackKind, text: str("text"), page: str("page"), by: str("by"), byEmail: str("byEmail"), status: (str("status") || "New") as FeedbackStatus, note: str("note"), updatedAt: str("updatedAt") };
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
