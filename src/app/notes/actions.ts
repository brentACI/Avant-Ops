"use server";

import { canSeeNote } from "@/lib/note-access";
import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { saveRecord } from "@/lib/records";
import { setItem } from "@/lib/checklist";
import { notes } from "@/schema/db";
import { redirect } from "next/navigation";
import { logChanges } from "@/lib/changelog";

export interface TickResult {
  ok: boolean;
  message: string;
}

/**
 * Ticks or unticks one checklist line of a note. Anyone who can view notes may tick (it's doing
 * the work, not editing the note). The line must still read the same, and the body must not have
 * changed underneath, or nothing is written.
 */
export async function tickChecklistItem(form: FormData): Promise<void> {
  const user = await getCurrentUser("notes.view");
  if (!user) return;
  const id = String(form.get("id") ?? "");
  const line = Number(form.get("line"));
  const text = String(form.get("text") ?? "");
  const done = form.get("done") === "1";
  const db = getDb();
  const record = (await db.readTable(notes)).find((r) => r.values.id === id && canSeeNote(user, r.values));
  if (!record || !Number.isInteger(line)) return;
  const body = String(record.values.body ?? "");
  const next = setItem(body, line, text, done, user.email, todayIso());
  if (next === null || next === body) return;
  await saveRecord(db, user.email, notes, record, { body: next }, { body });
  refresh();
}

/**
 * Deletes a note (Brent, 2026-12-11: "Delete note" under Edit, with an "Are you sure?" step).
 * Needs Edit on Team Notes. The row is re-checked before it goes, and its title, body and the rest
 * are kept in the Change Log, so a deleted note can be read back (and re-created) from there.
 */
export async function deleteNote(_prev: TickResult | null, form: FormData): Promise<TickResult> {
  const user = await getCurrentUser("notes.edit");
  if (!user) return { ok: false, message: "Your role can't delete notes. Ask an Avant HQ admin." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const id = String(form.get("id") ?? "");
  const db = getDb();
  try {
    const note = (await db.readTable(notes)).find((r) => r.values.id === id && canSeeNote(user, r.values));
    if (!note) return { ok: false, message: "That note is already gone." };
    const before = await db.deleteRecord(notes, note);
    const gone = Object.fromEntries(Object.keys(before).filter((k) => before[k] !== null && before[k] !== "").map((k) => [k, null]));
    await logChanges(db, user.email, notes, id, before, gone).catch(() => undefined);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
  refresh();
  redirect(`/notes?deleted=${encodeURIComponent(id)}`);
}

/**
 * Archives or unarchives a note (Brent, 2026-12-11: "Archive note" button, archived notes hidden
 * from the list until "Show archived"). Needs Edit on Team Notes. Stores the date in Archived.
 */
export async function setNoteArchived(form: FormData): Promise<void> {
  const user = await getCurrentUser("notes.edit");
  if (!user) return;
  const id = String(form.get("id") ?? "");
  const archive = form.get("archive") === "yes";
  const db = getDb();
  const record = (await db.readTable(notes)).find((r) => r.values.id === id && canSeeNote(user, r.values));
  if (!record) return;
  const was = record.values.archivedAt ?? null;
  const next = archive ? todayIso() : null;
  if (Boolean(was) === archive) return;
  await saveRecord(db, user.email, notes, record, { archivedAt: next }, { archivedAt: was });
  refresh();
  if (archive) redirect(`/notes?archived=${encodeURIComponent(id)}`);
}
