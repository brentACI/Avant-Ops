"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { INVALID, parseInput, todayIso } from "@/lib/forms";
import { saveRecords } from "@/lib/records";
import { getColumn, validateValue } from "@/lib/schema";
import { PRODUCT_EDITABLE_FIELDS, products } from "@/schema/db";
import type { CellValue } from "@/schema/types";

export interface BulkResult {
  ok: boolean;
  message: string;
}

/** Sets one field to the same value on every ticked product, in one write, logged per product. */
export async function bulkEditProductsAction(_prev: BulkResult | null, form: FormData): Promise<BulkResult> {
  const user = await getCurrentUser("products.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant Ops admin." };
  const field = String(form.get("field") ?? "");
  if (!(PRODUCT_EDITABLE_FIELDS as readonly string[]).includes(field)) return { ok: false, message: "Pick a field to change." };
  const col = getColumn(products, field);
  if (col.readOnly) return { ok: false, message: `${col.header} is calculated in the sheet.` };
  const value = parseInput(col.type, String(form.get("value") ?? ""));
  if (value === INVALID) return { ok: false, message: `${col.header} must be a number.` };
  if (value === null && form.get("clear") !== "yes") {
    return { ok: false, message: `The new value is empty. Tick "Yes, clear it" to blank ${col.header} on every selected product.` };
  }
  const problem = validateValue(col, value);
  if (problem) return { ok: false, message: problem };
  const skus = new Set(form.getAll("sku").map(String));
  if (!skus.size) return { ok: false, message: "No products selected." };

  try {
    const db = getDb();
    const rows = (await db.readTable(products)).filter((r) => skus.has(String(r.values.sku)));
    const has = (k: string) => products.columns.some((c) => c.key === k);
    const stamps: Record<string, CellValue> = { ...(has("updatedAt") ? { updatedAt: todayIso() } : {}), ...(has("updatedBy") ? { updatedBy: user.email } : {}) };
    const { changed, warning } = await saveRecords(db, user.email, products, rows, { [field]: value, ...stamps });
    refresh();
    if (warning) return { ok: false, message: warning };
    const same = rows.length - changed;
    return {
      ok: true,
      message: `Set ${col.header} to ${value === null ? "blank" : `"${value}"`} on ${changed} product${changed === 1 ? "" : "s"}${same ? ` (${same} already had it)` : ""}. Logged in each product's History.`,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
