/**
 * Saving and creating records of the generic editable tables (products, vendors, Team Notes, product
 * issues, shops). The record screens (src/app/products/actions.ts) and the Claude connector
 * (src/lib/mcp/data-tools.ts) both call these, so a change made from Claude gets the same checks,
 * side effects and Change Log entries as one made on the page.
 */
import type { Permission } from "@/lib/access";
import { caseBarcodeFor } from "@/lib/po";
import { clearGapCount } from "@/lib/gap-count";
import { todayIso } from "@/lib/forms";
import { hasLookups, lookupProblems, readLookupLists } from "@/lib/lookups";
import { canSeeNote } from "@/lib/note-access";
import { nextIssueId } from "@/lib/issues";
import { slugify } from "@/lib/migrate";
import { syncLeadTimes } from "@/lib/po-sync";
import { readSettings, saveRecord, validateNew } from "@/lib/records";
import { createProductionSpecs, driveLister, drivePdfFetcher, driveWriter, ensureFamilyFolder, folderIdOf, publishSpecs, slidesApi, specFields, specsWriter } from "@/lib/production-docs";
import { skuFamily } from "@/lib/product-notes";
import { EDITABLE_TABLES, type EditableTableKey } from "@/lib/editable";
import type { SheetsDb } from "@/lib/sheets";
import type { Role } from "@/schema/db";
import { products, vendors } from "@/schema/db";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";

type Values = Record<string, CellValue>;

/** Who may change each editable table. */
export const EDIT_PERMISSION = { products: "products.edit", vendors: "vendors.edit", notes: "notes.edit", issues: "products.edit", shops: "outreach.edit" } as const satisfies Record<EditableTableKey, Permission>;

export interface Editor {
  email: string;
  roles: readonly Role[];
  setupMode?: boolean;
}

/** Thrown when the person may not touch this record (e.g. a Team Note locked to another role). */
export class RecordAccessError extends Error {
  constructor() {
    super("Your role doesn't allow this change. Ask an Avant HQ admin.");
  }
}

/** Last Updated / Updated By, for tables that have them. */
export function stamps(table: TableSchema, email: string): Values {
  const has = (k: string) => table.columns.some((c) => c.key === k);
  return { ...(has("updatedAt") ? { updatedAt: todayIso() } : {}), ...(has("updatedBy") ? { updatedBy: email } : {}) };
}

/** Lookup checks (vendor names, SKUs) for the fields being written. Empty when all is fine. */
export async function lookupErrors(db: SheetsDb, key: EditableTableKey, values: Values): Promise<string[]> {
  return hasLookups(key, Object.keys(values)) ? lookupProblems(key, values, await readLookupLists(db)) : [];
}

/**
 * Saves already-validated changes to one record. `record` needs its row number and identity value;
 * `expected` holds the values the person saw, so a conflicting edit is caught. Returns a warning when
 * only the Change Log (or COGS History) entry failed.
 */
export async function saveEditable(db: SheetsDb, user: Editor, key: EditableTableKey, record: SheetRecord, changes: Values, expected?: Values): Promise<string | null> {
  const { table } = EDITABLE_TABLES[key];
  const idKey = table.identity[0];
  // A Team Note assigned to another role can't be edited by someone who can't see it.
  if (key === "notes") {
    const current = (await db.readTable(table)).find((r) => r.rowNumber === record.rowNumber && r.values[idKey] === record.values[idKey]);
    if (!current || !canSeeNote(user, current.values)) throw new RecordAccessError();
  }
  // COGS History needs the product's name; read it from the row being saved.
  if (key === "products") {
    const current = (await db.readTable(table)).find((r) => r.rowNumber === record.rowNumber);
    if (current) record = { ...record, values: { ...current.values, [idKey]: record.values[idKey] } };
  }
  // Issues: closing stamps the date; reopening clears it.
  const closing: Values = key === "issues" && "status" in changes ? { closedAt: changes.status === "Done" ? todayIso() : null } : {};
  // Products: a blank case barcode fills in from the case qty, like the old Product Master ("C-<SKU>-<qty>").
  const caseFill: Values = {};
  if (key === "products") {
    const merged = { ...record.values, ...changes };
    const code = caseBarcodeFor(String(record.values[idKey]), merged.caseQty);
    if (code && !String(merged.caseIdBarcode ?? "").trim()) caseFill.caseIdBarcode = code;
  }
  const guard = expected ? { ...expected, ...("caseIdBarcode" in caseFill ? { caseIdBarcode: record.values.caseIdBarcode ?? null } : {}) } : undefined;
  const warning = await saveRecord(db, user.email, table, record, { ...changes, ...caseFill, ...closing, ...stamps(table, user.email) }, guard);
  if (key === "products") clearGapCount();
  // Open PO lines take their lead time from the product.
  if (key === "products" && "leadTimeDays" in changes) await syncLeadTimes(db, user.email, { skus: [String(record.values[idKey])] }).catch(() => 0);
  return warning;
}

/**
 * Fills in what a new record gets automatically (readable ids for notes and shops, the next issue
 * number, default statuses, case barcode, stamps) and checks it. Returns the finished values and
 * any problems; nothing is written.
 */
export async function prepareNew(db: SheetsDb, user: Editor, key: EditableTableKey, input: Values): Promise<{ values: Values; id: string; problems: string[] }> {
  const { table } = EDITABLE_TABLES[key];
  const values: Values = { ...input };
  if (key === "shops") await db.ensureTables([table]); // the Shops tab is new; made on first use
  const existing = await db.readTable(table);
  const taken = new Set(existing.map((r) => String(r.values.id)));
  const readableId = (text: unknown, fallback: string) => {
    const base = slugify(String(text ?? "")) || fallback;
    let id = base;
    for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
    return id;
  };
  // Notes and shops get a readable id from the title or name: "color-suffix-standards", "-2" if taken.
  if (key === "notes") values.id = readableId(values.title, "note");
  if (key === "shops") {
    values.id = readableId(values.name, "shop");
    values.status ??= "Not Contacted";
  }
  if (key === "issues") {
    values.id = nextIssueId([...taken]);
    values.status ??= "Open";
    Object.assign(values, { createdAt: todayIso(), createdBy: user.email, ...(values.status === "Done" ? { closedAt: todayIso() } : {}) });
  }
  if (key === "products" && !String(values.caseIdBarcode ?? "").trim()) {
    const code = caseBarcodeFor(String(values.sku ?? ""), values.caseQty);
    if (code) values.caseIdBarcode = code;
  }
  Object.assign(values, stamps(table, user.email));
  const id = String(values[table.identity[0]] ?? "");
  const problems = [...validateNew(table, values, existing), ...(await lookupErrors(db, key, values))];
  return { values, id, problems };
}

/** Makes the product's Production Documents folders in Drive (Settings → Products sets the root). */
export async function setUpDocsFolder(db: SheetsDb, sku: string, name: string) {
  const { values: settings } = await readSettings(db);
  const root = folderIdOf(settings["products.docsFolder"] ?? "");
  if (!root) throw new Error("Set the Production Documents folder in Settings → Products first.");
  return ensureFamilyFolder(root, skuFamily(sku), name, driveLister(), driveWriter());
}

/**
 * "Create production specifications" on a product page: copies the master deck into the family's 01 Specs
 * and fills it from the product, its family's variants and its primary vendor. Only when the family has none yet.
 */
export async function createSpecsFor(db: SheetsDb, sku: string, author: string) {
  const { values: settings } = await readSettings(db);
  const root = folderIdOf(settings["products.docsFolder"] ?? "");
  if (!root) throw new Error("Set the Production Documents folder in Settings → Products first.");
  const all = (await db.readTable(products)).map((r) => r.values);
  const product = all.find((p) => p.sku === sku);
  if (!product) throw new Error(`No product ${sku}.`);
  const family = skuFamily(sku);
  const vendorName = String(product.primaryVendor ?? "").trim();
  const vendor = vendorName ? ((await db.readTable(vendors)).find((r) => String(r.values.name ?? "").trim() === vendorName)?.values ?? null) : null;
  const fields = specFields(product, all.filter((p) => skuFamily(String(p.sku ?? "")) === family), vendor, author, todayIso());
  return createProductionSpecs(root, family, String(product.name ?? sku), fields, driveLister(), specsWriter());
}

/** "Publish new version": stamps the next V on the family's live deck and saves the PDF to 01 Specs/Published. */
export async function publishSpecsFor(db: SheetsDb, sku: string, note: string, author: string) {
  const { values: settings } = await readSettings(db);
  const root = folderIdOf(settings["products.docsFolder"] ?? "");
  if (!root) throw new Error("Set the Production Documents folder in Settings → Products first.");
  return publishSpecs(root, skuFamily(sku), note, author, todayIso(), driveLister(), { slides: slidesApi(), fetchPdf: drivePdfFetcher(), writer: driveWriter() });
}
