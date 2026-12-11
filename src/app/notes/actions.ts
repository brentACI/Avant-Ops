"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { saveRecord } from "@/lib/records";
import { setItem } from "@/lib/checklist";
import { notes } from "@/schema/db";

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
  const record = (await db.readTable(notes)).find((r) => r.values.id === id);
  if (!record || !Number.isInteger(line)) return;
  const body = String(record.values.body ?? "");
  const next = setItem(body, line, text, done, user.email, todayIso());
  if (next === null || next === body) return;
  await saveRecord(db, user.email, notes, record, { body: next }, { body });
  refresh();
}
