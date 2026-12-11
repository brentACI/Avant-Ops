"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { INVALID, parseInput } from "@/lib/forms";
import { saveRecordEdits } from "@/lib/records";
import { clearGapCount } from "@/lib/gap-count";
import { syncLeadTimes } from "@/lib/po-sync";
import { hasLookups, lookupProblems, readLookupLists } from "@/lib/lookups";
import { getColumn, sameValue, validateValue } from "@/lib/schema";
import { PRODUCT_EDITABLE_FIELDS, products } from "@/schema/db";
import type { CellValue } from "@/schema/types";

export interface BulkResult {
  ok: boolean;
  message: string;
}

/**
 * Saves the bulk-edit grid: every cell named c_<row>_<field> whose value differs from the value shown
 * when the page loaded (o_<row>_<field>). If someone else changed that cell in the meantime, it's
 * skipped and reported instead of overwritten. All other changes go in one write, logged per product.
 */
export async function bulkEditProductsAction(_prev: BulkResult | null, form: FormData): Promise<BulkResult> {
  const user = await getCurrentUser("products.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const skus = form.getAll("sku").map(String);
  if (!skus.length) return { ok: false, message: "No products selected." };
  const fields = form.getAll("field").map(String).filter((f) => (PRODUCT_EDITABLE_FIELDS as readonly string[]).includes(f));
  const errors: string[] = [];
  const wanted = new Map<string, Record<string, { next: CellValue; before: CellValue }>>();
  skus.forEach((sku, i) => {
    for (const key of fields) {
      const name = `c_${i}_${key}`;
      if (!form.has(name)) continue;
      const col = getColumn(products, key);
      if (col.readOnly) continue;
      const next = parseInput(col.type, String(form.get(name) ?? ""));
      const before = parseInput(col.type, String(form.get(`o_${i}_${key}`) ?? ""));
      if (next === INVALID) { errors.push(`${sku}: ${col.header} must be a number.`); continue; }
      if (before === INVALID || sameValue(next, before)) continue;
      const problem = validateValue(col, next);
      if (problem) { errors.push(`${sku}: ${problem}`); continue; }
      wanted.set(sku, { ...(wanted.get(sku) ?? {}), [key]: { next, before } });
    }
  });
  if (wanted.size && hasLookups("products", fields)) {
    const lists = await readLookupLists(getDb());
    for (const [sku, cells] of wanted) errors.push(...lookupProblems("products", Object.fromEntries(Object.entries(cells).map(([k, c]) => [k, c.next])), lists, `${sku}: `));
  }
  if (errors.length) return { ok: false, message: `Nothing saved. ${errors.slice(0, 5).join(" ")}` };
  if (!wanted.size) return { ok: true, message: "No changes." };

  try {
    const db = getDb();
    const rows = await db.readTable(products);
    const conflicts: string[] = [];
    const edits = [...wanted].flatMap(([sku, cells]) => {
      const record = rows.find((r) => String(r.values.sku) === sku);
      if (!record) { conflicts.push(`${sku} (no longer in the sheet)`); return []; }
      const changes: Record<string, CellValue> = {};
      for (const [key, { next, before }] of Object.entries(cells)) {
        if (!sameValue(record.values[key] ?? null, before)) conflicts.push(`${sku} ${getColumn(products, key).header}`);
        else changes[key] = next;
      }
      return Object.keys(changes).length ? [{ record, changes }] : [];
    });
    const cellCount = edits.reduce((n, e) => n + Object.keys(e.changes).length, 0);
    const { changed, warning } = await saveRecordEdits(db, user.email, products, edits);
    const leadSkus = edits.filter((e) => "leadTimeDays" in e.changes).map((e) => String(e.record.values.sku));
    if (leadSkus.length) await syncLeadTimes(db, user.email, { skus: leadSkus }).catch(() => 0); // open PO lines follow the product
    clearGapCount();
    refresh();
    const parts = [`Saved ${cellCount} change${cellCount === 1 ? "" : "s"} on ${changed} product${changed === 1 ? "" : "s"}. Each is in that product's History.`];
    if (conflicts.length) parts.push(`Skipped because someone changed them since you opened this page: ${conflicts.join(", ")}. Reload to see the new values.`);
    if (warning) parts.push(warning);
    return { ok: !conflicts.length && !warning, message: parts.join(" ") };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
