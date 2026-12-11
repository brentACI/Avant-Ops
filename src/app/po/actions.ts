"use server";

import { refresh } from "next/cache";
import { poLines, PO_STATUSES, PO_EDITABLE_FIELDS } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { diffForm, todayIso } from "@/lib/forms";
import { logChanges } from "@/lib/changelog";
import type { CellValue, SheetRecord } from "@/schema/types";

export interface ActionResult {
  ok: boolean;
  message: string;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Writes changes to one PO line, stamps Last Updated / Updated By, and records
 * the change in the Change Log. Returns a warning if only the log failed.
 */
async function saveLine(
  email: string,
  line: SheetRecord,
  changes: Record<string, CellValue>,
  expected: Record<string, CellValue>,
): Promise<string | null> {
  const db = getDb();
  const before = await db.updateFields(
    poLines,
    line,
    { ...changes, lastUpdated: todayIso(), updatedBy: email },
    expected,
  );
  try {
    await logChanges(db, email, poLines, String(line.values.lineId), before, changes);
    return null;
  } catch (e) {
    return `Saved, but the Change Log entry failed: ${errorMessage(e)}`;
  }
}

/** Saves the changed fields of one PO line. */
export async function updatePoLine(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "You need an Avant Climbing Google account to make changes." };

  const record: SheetRecord = {
    rowNumber: Number(form.get("rowNumber")),
    values: { lineId: String(form.get("lineId")) },
  };
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form);
  if (diff.errors.length) return { ok: false, message: diff.errors.join(" ") };
  if (Object.keys(diff.changes).length === 0) return { ok: true, message: "No changes to save." };

  let warning: string | null;
  try {
    warning = await saveLine(user.email, record, diff.changes, diff.expected);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  refresh();
  if (warning) return { ok: false, message: warning };
  const n = Object.keys(diff.changes).length;
  return { ok: true, message: `Saved ${n} change${n === 1 ? "" : "s"} to ${record.values.lineId}.` };
}

/** Sets the status of every line on one PO. */
export async function setPoStatus(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "You need an Avant Climbing Google account to make changes." };

  const poNumber = String(form.get("poNumber") ?? "");
  const status = String(form.get("status") ?? "");
  if (!(PO_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, message: `Pick a status: ${PO_STATUSES.join(", ")}.` };
  }

  let lines: SheetRecord[];
  try {
    lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  const toChange = lines.filter((r) => r.values.status !== status);
  if (toChange.length === 0) return { ok: true, message: `Every line on PO ${poNumber} is already ${status}.` };

  const failed: string[] = [];
  for (const line of toChange) {
    try {
      const warning = await saveLine(user.email, line, { status }, { status: line.values.status });
      if (warning) failed.push(`${line.values.sku}: ${warning}`);
    } catch (e) {
      failed.push(`${line.values.sku}: ${errorMessage(e)}`);
    }
  }
  refresh();
  if (failed.length) {
    return { ok: false, message: `PO ${poNumber}: ${toChange.length} lines processed. Problems: ${failed.join(" ")}` };
  }
  return { ok: true, message: `PO ${poNumber}: ${toChange.length} line${toChange.length === 1 ? "" : "s"} set to ${status}.` };
}
