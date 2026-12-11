/** Reads everything the Inventory page and the home KPIs need, in parallel. */
import { inventoryInputs, poLines, products } from "@/schema/db";
import { inventorySync } from "@/schema/legacy";
import type { SheetsDb } from "./sheets";
import { readSettings } from "./records";
import { inventorySettings, planInventory } from "./inventory";

export async function loadInventory(db: SheetsDb) {
  const [inv, prods, lines, inputs, s] = await Promise.all([
    db.readTable(inventorySync),
    db.readTable(products),
    db.readTable(poLines),
    db.readTableIfExists(inventoryInputs),
    readSettings(db),
  ]);
  const settings = inventorySettings(s.values);
  const rows = planInventory(inv.map((r) => r.values), prods.map((r) => r.values), lines.map((r) => r.values), inputs.map((r) => r.values), settings);
  const syncedAt = inv.map((r) => String(r.values.updatedAt ?? "")).sort().pop() ?? "";
  const inputsBySku = new Map(inputs.map((r) => [String(r.values.sku), r.values]));
  return { rows, settings, syncedAt, inputsBySku, products: prods, poLines: lines };
}
