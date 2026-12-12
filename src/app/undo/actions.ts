"use server";

import { cookies } from "next/headers";
import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getAppUser } from "@/lib/user";
import { saveRecordEdits } from "@/lib/records";
import { planUndo, undoAllowedOn, whereSaved } from "@/lib/undo";
import { UNDO_COOKIE } from "@/lib/undo-cookie";
import { changeLog, DB_TABLES } from "@/schema/db";
import type { SheetRecord, TableSchema } from "@/schema/types";

export interface UndoResult {
  ok: boolean;
  message: string;
}

/** Big undos ask for a second press (Brent, 2026-12-11), so a stray Ctrl+Z can't revert a bulk edit. */
const CONFIRM_FIELDS = 10;

/**
 * Ctrl+Z: puts back the old values of this person's last save (within the hour), with what it changed along
 * the way. Only on a page where that save could have been made; more than 10 fields needs a second press
 * (`confirm`). Pressing again after an undo redoes it.
 */
export async function undoLastSave(path = "", confirm = false): Promise<UndoResult & { confirm?: boolean }> {
  const user = await getAppUser();
  if (!user) return { ok: false, message: "Sign in first." };
  const ts = (await cookies()).get(UNDO_COOKIE)?.value;
  if (!ts) return { ok: false, message: "Nothing to undo: no save in the last hour." };
  const db = getDb();
  try {
    // A save can write a few Change Log batches a moment apart (e.g. a product, then its open PO lines):
    // everything this person wrote in the 5 seconds up to the last save counts as that save.
    const end = Date.parse(ts);
    const log = (await db.readTable(changeLog))
      .map((r) => r.values)
      .filter((r) => {
        const t = Date.parse(String(r.timestamp));
        return String(r.user).toLowerCase() === user.email.toLowerCase() && t <= end && t >= end - 5000;
      });
    if (!log.length) return { ok: false, message: "Nothing to undo." };
    const names = [...new Set(log.map((l) => String(l.table)))];
    if (path && !undoAllowedOn(path, names)) {
      return { ok: false, message: `Nothing undone. Your last save was on ${whereSaved(names)}; open it there and press Ctrl+Z to undo it.` };
    }
    const tables = new Map<TableSchema, SheetRecord[]>();
    for (const name of new Set(log.map((l) => String(l.table)))) {
      const t = DB_TABLES.find((x) => x.name === name);
      if (t) tables.set(t, await db.readTable(t));
    }
    const plan = planUndo(log, (t) => tables.get(t) ?? []);
    if (!plan.edits.length) return { ok: false, message: `Couldn't undo: ${plan.skipped.join("; ") || "nothing left to put back"}.` };
    const planned = plan.edits.reduce((n, e) => n + Object.keys(e.changes).length, 0);
    if (planned > CONFIRM_FIELDS && !confirm) {
      return { ok: true, confirm: true, message: `Undo ${planned} fields on ${whereSaved(names)}? Press Ctrl+Z again within 5 seconds to undo them.` };
    }
    let fields = 0;
    for (const t of new Set(plan.edits.map((e) => e.table))) {
      const mine = plan.edits.filter((e) => e.table === t);
      fields += mine.reduce((n, e) => n + Object.keys(e.changes).length, 0);
      await saveRecordEdits(db, user.email, t, mine.map(({ record, changes }) => ({ record, changes })), "Undo");
    }
    refresh();
    const where = [...new Set(plan.edits.map((e) => e.label))].slice(0, 3).join(", ");
    return {
      ok: true,
      message: `Undone: ${fields} field${fields === 1 ? "" : "s"} on ${where}.${plan.skipped.length ? ` Left alone: ${plan.skipped.join("; ")}.` : ""} Ctrl+Z again redoes it.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
