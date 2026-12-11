"use server";

import { refresh } from "next/cache";
import { poLines, PO_STATUSES, PO_EDITABLE_FIELDS } from "@/schema/tables";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { diffForm, todayIso } from "@/lib/forms";
import type { SheetRecord } from "@/schema/types";

export interface ActionResult {
  ok: boolean;
  message: string;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Saves the changed fields of one PO line. */
export async function updatePoLine(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "You need an Avant Climbing Google account to make changes." };

  const record: SheetRecord = {
    rowNumber: Number(form.get("rowNumber")),
    values: { poNumber: String(form.get("poNumber")), sku: String(form.get("sku")) },
  };
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form);
  if (diff.errors.length) return { ok: false, message: diff.errors.join(" ") };
  if (Object.keys(diff.changes).length === 0) return { ok: true, message: "No changes to save." };

  try {
    await getDb().updateFields(poLines, record, { ...diff.changes, lastUpdated: todayIso() }, diff.expected);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  refresh();
  const n = Object.keys(diff.changes).length;
  return { ok: true, message: `Saved ${n} change${n === 1 ? "" : "s"} to ${record.values.sku}.` };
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
      await getDb().updateFields(
        poLines,
        line,
        { status, lastUpdated: todayIso() },
        { status: line.values.status },
      );
    } catch (e) {
      failed.push(`${line.values.sku}: ${errorMessage(e)}`);
    }
  }
  refresh();
  const saved = toChange.length - failed.length;
  if (failed.length) {
    return { ok: false, message: `Updated ${saved} of ${toChange.length} lines. Not saved: ${failed.join(" ")}` };
  }
  return { ok: true, message: `PO ${poNumber}: ${saved} line${saved === 1 ? "" : "s"} set to ${status}.` };
}
