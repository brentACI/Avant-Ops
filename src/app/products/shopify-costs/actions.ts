"use server";

import { refresh } from "next/cache";
import { changeLog, products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { fetchVariantCosts, setUnitCost } from "@/lib/shopify";
import { compareCosts } from "@/lib/cogs-sync";

export interface PushResult {
  ok: boolean;
  message: string;
  details?: string[];
}

/**
 * Writes the app's COGS to Shopify's unit cost for the ticked SKUs. Re-reads
 * both sides first, so it only touches SKUs that still differ, and logs each
 * change in the Change Log (table "Shopify").
 */
export async function pushCostsAction(_prev: PushResult | null, form: FormData): Promise<PushResult> {
  const user = await getCurrentUser("costs.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant Ops admin." };
  const chosen = new Set(form.getAll("sku").map(String));
  if (!chosen.size) return { ok: false, message: "Tick at least one SKU." };

  const details: string[] = [];
  let updated = 0;
  try {
    const db = getDb();
    const shopify = getShopify();
    const [prods, costs] = await Promise.all([db.readTable(products), fetchVariantCosts(shopify)]);
    const { mismatches } = compareCosts(prods.map((r) => r.values), costs);
    const now = new Date().toISOString();
    const log = [];
    for (const row of mismatches.filter((m) => chosen.has(m.sku))) {
      if (row.appCogs === null) {
        details.push(`${row.sku}: skipped, no COGS in the app.`);
        continue;
      }
      for (const v of costs.get(row.sku) ?? []) {
        if (v.cost !== null && Math.abs(v.cost - row.appCogs) < 0.005) continue;
        const err = await setUnitCost(shopify, v.inventoryItemId, row.appCogs);
        if (err) {
          details.push(`${row.sku}: Shopify said "${err}".`);
          continue;
        }
        updated++;
        log.push({
          timestamp: now,
          user: user.email,
          table: "Shopify",
          recordId: row.sku,
          field: "Unit cost",
          oldValue: v.cost === null ? "" : String(v.cost),
          newValue: String(Math.round(row.appCogs * 100) / 100),
        });
      }
    }
    if (log.length) await db.appendRows(changeLog, log);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e), details };
  }
  refresh();
  return {
    ok: details.length === 0,
    message: `Updated ${updated} Shopify unit cost${updated === 1 ? "" : "s"}.${details.length ? " Some were skipped:" : ""}`,
    details,
  };
}
