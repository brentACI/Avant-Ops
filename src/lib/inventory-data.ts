/** Reads everything the Inventory page and the home KPIs need, in parallel. */
import { inventoryInputs, poLines, products, shopifyInventory } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import { readSettings } from "./records";
import { inventorySettings, planInventory } from "./inventory";

/** Stock and sales from the app's own "Shopify Inventory" table, filled by the nightly Shopify sync. */
export async function readStock(db: SheetsDb) {
  return { stock: await db.readTableIfExists(shopifyInventory) };
}

export async function loadInventory(db: SheetsDb) {
  const [{ stock: inv }, prods, lines, inputs, s] = await Promise.all([
    readStock(db),
    db.readTable(products),
    db.readTable(poLines),
    db.readTableIfExists(inventoryInputs),
    readSettings(db),
  ]);
  const settings = inventorySettings(s.values);
  const rows = planInventory(inv.map((r) => r.values), prods.map((r) => r.values), lines.map((r) => r.values), inputs.map((r) => r.values), settings);
  const syncedAt = inv.map((r) => String(r.values.syncedAt ?? r.values.updatedAt ?? "")).sort().pop() ?? "";
  const inputsBySku = new Map(inputs.map((r) => [String(r.values.sku), r.values]));
  return { rows, settings, syncedAt, stock: inv, inputsBySku, products: prods, poLines: lines, settingValues: s.values };
}
