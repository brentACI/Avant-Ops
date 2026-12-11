/** Reads the old sheets and writes the import plan into the clean DB. */
import { legacyCogsHistory, legacyPoLines, legacyProducts, legacyVendors } from "@/schema/legacy";
import { DB_TABLES, cogsHistory, notes, poLines, products, vendors } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import type { ImportPlan, LegacyData } from "./migrate";

export async function readLegacy(db: SheetsDb): Promise<LegacyData> {
  const [lines, prods, vends, cogs] = await Promise.all([
    db.readTable(legacyPoLines),
    db.readTable(legacyProducts),
    db.readTable(legacyVendors),
    db.readTable(legacyCogsHistory),
  ]);
  return { poLines: lines, products: prods, vendors: vends, cogsHistory: cogs };
}

/**
 * Creates the DB tabs if needed, refuses if any data table already has rows
 * (so the import can't run twice), then appends everything.
 */
export async function writeImport(db: SheetsDb, plan: ImportPlan): Promise<string[]> {
  if (plan.errors.length) throw new Error("The import has problems to fix first. Reload the preview.");
  const log = await db.ensureTables(DB_TABLES);
  const targets = [
    [poLines, plan.poLines],
    [products, plan.products],
    [vendors, plan.vendors],
    [cogsHistory, plan.cogsHistory],
    [notes, plan.notes],
  ] as const;
  for (const [table] of targets) {
    const existing = await db.readTable(table);
    if (existing.length) {
      throw new Error(`The DB's ${table.tab} tab already has ${existing.length} rows, so nothing was imported. The import only runs into an empty DB.`);
    }
  }
  for (const [table, rows] of targets) {
    await db.appendRows(table, rows);
    log.push(`Imported ${rows.length} rows into "${table.tab}"`);
  }
  try {
    log.push(...(await db.protectTables(DB_TABLES)));
  } catch (e) {
    log.push(`Couldn't add edit warnings to the tabs (${e instanceof Error ? e.message : String(e)}). Use "Protect tabs" on the Import page.`);
  }
  return log;
}
