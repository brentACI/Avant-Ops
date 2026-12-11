/**
 * Keeps open PO lines' lead time equal to their product's Lead Time (days) (Brent, 2026-12-11: a PO
 * never holds its own lead time). Runs after a product is saved and whenever a PO is edited.
 * Every change goes through updateFields (header + identity re-check) and the Change Log.
 */
import { poLines, products } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import { leadTimeFixes } from "./po";
import { logChanges } from "./changelog";
import { todayIso } from "./forms";

export async function syncLeadTimes(db: SheetsDb, email: string, only: { skus?: string[]; poNumber?: string } = {}): Promise<number> {
  const [lines, prods] = await Promise.all([db.readTable(poLines), db.readTable(products)]);
  const scoped = lines.filter((l) => (!only.skus || only.skus.includes(String(l.values.sku))) && (!only.poNumber || l.values.poNumber === only.poNumber));
  let n = 0;
  for (const { line, lead } of leadTimeFixes(scoped, prods.map((p) => p.values))) {
    const changes = { leadTimeDays: lead };
    const before = await db.updateFields(poLines, line, { ...changes, lastUpdated: todayIso(), updatedBy: email }, { leadTimeDays: line.values.leadTimeDays ?? null });
    await logChanges(db, email, poLines, String(line.values.lineId), before, changes).catch(() => undefined);
    n++;
  }
  return n;
}
