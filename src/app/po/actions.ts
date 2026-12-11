"use server";

import { refresh } from "next/cache";
import { poLines, products, PO_STATUSES, PO_EDITABLE_FIELDS } from "@/schema/db";
import { buildPoLines, nextPoNumber, type NewLineInput } from "@/lib/po";
import { createRecords } from "@/lib/records";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { diffForm, todayIso } from "@/lib/forms";
import { logChanges } from "@/lib/changelog";
import type { CellValue, SheetRecord } from "@/schema/types";

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface CreateResult extends ActionResult {
  /** PO numbers created or added to. */
  pos?: string[];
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
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant Ops admin." };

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
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant Ops admin." };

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

/**
 * Creates Draft PO lines from a form of quantities (the Reorder screen and New PO).
 * Fields per SKU: `us_<sku>`, `nl_<sku>`, `of_<sku>`; with `useSelection`, only SKUs
 * with `sel_<sku>` checked. Lines are grouped into one new PO per vendor, or added
 * to `po` when given.
 */
export async function createPoLinesAction(_prev: CreateResult | null, form: FormData): Promise<CreateResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant Ops admin." };

  const useSelection = form.get("useSelection") === "1";
  const fixedVendor = String(form.get("vendor") ?? "").trim();
  const targetPo = String(form.get("po") ?? "").trim();
  const qty = (k: string) => {
    const n = Number(String(form.get(k) ?? "").trim() || 0);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  const skus = new Set<string>();
  for (const k of form.keys()) {
    const m = k.match(/^(us|nl|of)_(.+)$/);
    if (m) skus.add(m[2]);
  }
  const items = [...skus]
    .filter((sku) => !useSelection || form.get(`sel_${sku}`) === "on")
    .map((sku) => ({ sku, usQty: qty(`us_${sku}`), nlQty: qty(`nl_${sku}`), officeQty: qty(`of_${sku}`) }))
    .filter((i) => i.usQty + i.nlQty + i.officeQty > 0);
  if (items.length === 0) return { ok: false, message: "Enter a quantity for at least one SKU." };

  const created: { po: string; vendor: string; lines: number }[] = [];
  try {
    const db = getDb();
    const [prods, lines] = await Promise.all([db.readTable(products), db.readTable(poLines)]);
    const productValues = prods.map((p) => p.values);
    const vendorOf = (sku: string) =>
      fixedVendor || String(productValues.find((p) => p.sku === sku)?.primaryVendor ?? "");

    const groups = new Map<string, NewLineInput[]>();
    for (const i of items) {
      const v = vendorOf(i.sku);
      if (!v) return { ok: false, message: `SKU ${i.sku} has no primary vendor. Set one on its product page first.` };
      groups.set(v, [...(groups.get(v) ?? []), i]);
    }
    if (targetPo) {
      if (groups.size > 1) return { ok: false, message: "Lines added to an existing PO must all be from one vendor." };
      const existingVendor = lines.find((l) => l.values.poNumber === targetPo)?.values.vendor;
      if (existingVendor && existingVendor !== [...groups.keys()][0]) {
        return { ok: false, message: `PO ${targetPo} is for ${existingVendor}.` };
      }
    }

    const existingIds = new Set(lines.map((l) => String(l.values.lineId)));
    const poNumbers = lines.map((l) => l.values.poNumber);
    const today = todayIso();
    const rows: Record<string, CellValue>[] = [];
    for (const [vendor, groupItems] of groups) {
      const poNumber = targetPo || nextPoNumber(poNumbers);
      poNumbers.push(poNumber);
      const built = buildPoLines({ poNumber, vendor, items: groupItems, products: productValues, existingLineIds: existingIds, today, email: user.email });
      rows.push(...built);
      created.push({ po: poNumber, vendor, lines: built.length });
    }
    await createRecords(db, user.email, poLines, rows);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  refresh();
  return {
    ok: true,
    message: created.map((c) => `PO ${c.po} (${c.vendor}): ${c.lines} line${c.lines === 1 ? "" : "s"}`).join(" · "),
    pos: created.map((c) => c.po),
  };
}
