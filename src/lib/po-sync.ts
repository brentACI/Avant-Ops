/**
 * Keeps open PO lines' lead time equal to their product's Lead Time (days) (Brent, 2026-12-11: a PO
 * never holds its own lead time). Runs after a product is saved and whenever a PO is edited.
 * One batched write (rows re-checked first) and one Change Log append.
 */
import { poLines, products } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import { leadTimeFixes } from "./po";
import { saveRecordEdits } from "./records";
import { todayIso } from "./forms";

export async function syncLeadTimes(db: SheetsDb, email: string, only: { skus?: string[]; poNumber?: string } = {}): Promise<number> {
  const [lines, prods] = await Promise.all([db.readTable(poLines), db.readTable(products)]);
  const scoped = lines.filter((l) => (!only.skus || only.skus.includes(String(l.values.sku))) && (!only.poNumber || l.values.poNumber === only.poNumber));
  const fixes = leadTimeFixes(scoped, prods.map((p) => p.values));
  if (!fixes.length) return 0;
  const today = todayIso();
  await saveRecordEdits(db, email, poLines, fixes.map(({ line, lead }) => ({ record: line, changes: { leadTimeDays: lead, lastUpdated: today, updatedBy: email } })), "Lead time");
  return fixes.length;
}
