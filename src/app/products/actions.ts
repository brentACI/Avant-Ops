"use server";

import { caseBarcodeFor } from "@/lib/po";
import { clearGapCount } from "@/lib/gap-count";
import { canSeeNote } from "@/lib/note-access";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import type { Permission } from "@/lib/access";
import { diffForm, INVALID, parseInput, todayIso } from "@/lib/forms";
import { slugify } from "@/lib/migrate";
import { hasLookups, lookupProblems, readLookupLists } from "@/lib/lookups";
import { createRecords, readSettings, saveRecord, setSetting, validateNew } from "@/lib/records";
import { EDITABLE_TABLES, isEditableTable } from "@/lib/editable";
import { nextIssueId } from "@/lib/issues";
import { getColumn } from "@/lib/schema";
import { products, SETTING_DEFS } from "@/schema/db";
import { driveLister, driveWriter, ensureFamilyFolder, folderIdOf } from "@/lib/production-docs";
import { clearDocsCache } from "@/lib/docs-cache";
import { PRODUCT_COLUMN_KEYS } from "@/lib/product-columns";
import { writePref } from "@/lib/prefs";
import { syncLeadTimes } from "@/lib/po-sync";
import { groupChecklist, launchSiblings, skuFamily } from "@/lib/product-notes";
import { checklistFromSteps, setItem } from "@/lib/checklist";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";

export interface ActionResult {
  ok: boolean;
  message: string;
}

/** Last Updated / Updated By, for tables that have them. */
function stamps(table: TableSchema, email: string): Record<string, CellValue> {
  const has = (k: string) => table.columns.some((c) => c.key === k);
  return { ...(has("updatedAt") ? { updatedAt: todayIso() } : {}), ...(has("updatedBy") ? { updatedBy: email } : {}) };
}

/** Who may change each editable table. */
const EDIT_PERMISSION = { products: "products.edit", vendors: "vendors.edit", notes: "notes.edit", issues: "products.edit", shops: "outreach.edit" } as const satisfies Record<keyof typeof EDITABLE_TABLES, Permission>;

const NO_USER = { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Saves the changed fields of one product or vendor. */
export async function saveRecordAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const key = form.get("table");
  if (!isEditableTable(key)) return { ok: false, message: "Unknown table." };
  const user = await getCurrentUser(EDIT_PERMISSION[key]);
  if (!user) return NO_USER;
  const { table, fields } = EDITABLE_TABLES[key];

  const idKey = table.identity[0];
  const record: SheetRecord = { rowNumber: Number(form.get("rowNumber")), values: { [idKey]: String(form.get("id")) } };
  const diff = diffForm(table, fields, form);
  if (diff.errors.length) return { ok: false, message: diff.errors.join(" ") };
  if (hasLookups(key, Object.keys(diff.changes))) {
    const problems = lookupProblems(key, diff.changes, await readLookupLists(getDb()));
    if (problems.length) return { ok: false, message: problems.join(" ") };
  }
  const n = Object.keys(diff.changes).length;
  if (n === 0) return { ok: true, message: "No changes to save." };

  let warning: string | null;
  try {
    const db = getDb();
    // COGS History needs the product's name; read it from the row being saved.
    // A Team Note assigned to another role can't be edited by someone who can't see it.
    if (key === "notes") {
      const current = (await db.readTable(table)).find((r) => r.rowNumber === record.rowNumber && r.values[idKey] === record.values[idKey]);
      if (!current || !canSeeNote(user, current.values)) return NO_USER;
    }
    if (key === "products") {
      const current = (await db.readTable(table)).find((r) => r.rowNumber === record.rowNumber);
      if (current) record.values = { ...current.values, [idKey]: record.values[idKey] };
    }
    // Issues: closing stamps the date; reopening clears it.
    const closing: Record<string, CellValue> = key === "issues" && "status" in diff.changes ? { closedAt: diff.changes.status === "Done" ? todayIso() : null } : {};
    // Products: a blank case barcode fills in from the case qty, like the old Product Master ("C-<SKU>-<qty>").
    const caseFill: Record<string, CellValue> = {};
    if (key === "products") {
      const merged = { ...record.values, ...diff.changes };
      const code = caseBarcodeFor(String(record.values[idKey]), merged.caseQty);
      if (code && !String(merged.caseIdBarcode ?? "").trim()) caseFill.caseIdBarcode = code;
    }
    warning = await saveRecord(db, user.email, table, record, { ...diff.changes, ...caseFill, ...closing, ...stamps(table, user.email) }, { ...diff.expected, ...("caseIdBarcode" in caseFill ? { caseIdBarcode: record.values.caseIdBarcode ?? null } : {}) });
    // Open PO lines take their lead time from the product.
    if (key === "products") clearGapCount();
    if (key === "products" && "leadTimeDays" in diff.changes) await syncLeadTimes(db, user.email, { skus: [String(record.values[idKey])] }).catch(() => 0);
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
  refresh();
  if (warning) return { ok: false, message: warning };
  return { ok: true, message: `Saved ${n} change${n === 1 ? "" : "s"}. Ctrl+Z (outside a box) undoes it.` };
}

/** Creates one product or vendor, then opens it. */
export async function createRecordAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const key = form.get("table");
  if (!isEditableTable(key)) return { ok: false, message: "Unknown table." };
  const user = await getCurrentUser(EDIT_PERMISSION[key]);
  if (!user) return NO_USER;
  const { table, path } = EDITABLE_TABLES[key];

  const values: Record<string, CellValue> = {};
  const errors: string[] = [];
  for (const col of table.columns) {
    const raw = form.get(`f_${col.key}`);
    if (raw === null) continue;
    const v = parseInput(col.type, String(raw));
    if (v === INVALID) errors.push(`${getColumn(table, col.key).header} must be a number.`);
    else values[col.key] = v;
  }
  if (errors.length) return { ok: false, message: errors.join(" ") };

  let id = "";
  try {
    const db = getDb();
    if (key === "shops") await db.ensureTables([table]); // the Shops tab is new; made on first use
    const existing = await db.readTable(table);
    if (key === "notes") {
      // Notes get a readable id from the title: "color-suffix-standards", "-2" if taken.
      const base = slugify(String(values.title ?? ""));
      const taken = new Set(existing.map((r) => String(r.values.id)));
      let nid = base;
      for (let k = 2; taken.has(nid); k++) nid = `${base}-${k}`;
      values.id = nid;
    }
    if (key === "shops") {
      // Shops get a readable id from the name: "rock-and-snow", "-2" if taken.
      const base = slugify(String(values.name ?? "")) || "shop";
      const taken = new Set(existing.map((r) => String(r.values.id)));
      let sid = base;
      for (let k = 2; taken.has(sid); k++) sid = `${base}-${k}`;
      values.id = sid;
      values.status ??= "Not Contacted";
    }
    if (key === "issues") {
      values.id = nextIssueId(existing.map((r) => String(r.values.id)));
      values.status ??= "Open";
      Object.assign(values, { createdAt: todayIso(), createdBy: user.email, ...(values.status === "Done" ? { closedAt: todayIso() } : {}) });
    }
    if (key === "products" && !String(values.caseIdBarcode ?? "").trim()) {
      const code = caseBarcodeFor(String(values.sku ?? ""), values.caseQty);
      if (code) values.caseIdBarcode = code;
    }
    Object.assign(values, stamps(table, user.email));
    id = String(values[table.identity[0]] ?? "");
    const problems = [...validateNew(table, values, existing), ...(hasLookups(key, Object.keys(values)) ? lookupProblems(key, values, await readLookupLists(db)) : [])];
    if (problems.length) return { ok: false, message: problems.join(" ") };
    await createRecords(db, user.email, table, [values]);
    // A product with a new family number gets its Production Documents folder (best effort).
    if (key === "products") await setUpDocsFolder(db, id, String(values.name ?? "")).catch(() => null);
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
  redirect(`${path}/${encodeURIComponent(id)}`);
}

/** Saves every changed setting on the Settings page. */
export async function saveSettingsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("settings.edit");
  if (!user) return NO_USER;
  try {
    const db = getDb();
    const { records } = await readSettings(db);
    let n = 0;
    for (const d of SETTING_DEFS) {
      const next = String(form.get(`f_${d.key}`) ?? "").trim();
      const before = String(form.get(`o_${d.key}`) ?? "");
      if (next === before.trim()) continue;
      await setSetting(db, user.email, d.key, next, before, records);
      n++;
    }
    refresh();
    return { ok: true, message: n ? `Saved ${n} setting${n === 1 ? "" : "s"}.` : "No changes to save." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * Ticks or unticks a step of a Draft product's launch checklist. The first tick copies the steps
 * from Settings onto the product, so later edits to the template don't move its ticks.
 */
export async function tickLaunchItem(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.edit");
  if (!user) return;
  const sku = String(form.get("id") ?? "");
  const line = Number(form.get("line"));
  const text = String(form.get("text") ?? "");
  const done = form.get("done") === "1";
  const db = getDb();
  const [rows, { values: settings }] = await Promise.all([db.readTable(products), readSettings(db)]);
  const record = rows.find((r) => r.values.sku === sku);
  if (!record || !Number.isInteger(line)) return;
  // One checklist per launch group: a tick on 1026-RED ticks it for 1026-BLK too (Brent, 2026-12-11).
  const { body } = groupChecklist(rows.map((r) => r.values), sku, checklistFromSteps(settings["products.launchChecklist"] ?? ""));
  const next = setItem(body, line, text, done, user.email, todayIso());
  if (next === null || next === body) return;
  const kin = new Set(launchSiblings(rows.map((r) => r.values), sku).map((v) => String(v.sku)));
  for (const r of rows.filter((x) => x.values.sku === sku || kin.has(String(x.values.sku)))) {
    if (String(r.values.launchChecklist ?? "") === next) continue;
    await saveRecord(db, user.email, products, r, { launchChecklist: next }, { launchChecklist: r.values.launchChecklist ?? null });
  }
  refresh();
}

/** Saves which columns the Products table shows, for the signed-in person (Brent, 2026-12-11). */
export async function saveProductColumns(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.view");
  if (!user) return;
  const cols = form.getAll("col").map(String).filter((k) => (PRODUCT_COLUMN_KEYS as readonly string[]).includes(k));
  await writePref(getDb(), user.email, "products.columns", form.get("reset") ? "" : cols.join(","));
  refresh();
}

/** Makes (or completes) the family's Production Documents folder from the template. */
async function setUpDocsFolder(db: ReturnType<typeof getDb>, sku: string, name: string) {
  const { values: settings } = await readSettings(db);
  const root = folderIdOf(settings["products.docsFolder"] ?? "");
  if (!root) throw new Error("Set the Production Documents folder in Settings → Products first.");
  return ensureFamilyFolder(root, skuFamily(sku), name, driveLister(), driveWriter());
}

/** "Set up folders" on a product page: the family folder and any template folders it's missing. */
export async function setUpDocsFolderAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("products.edit");
  if (!user) return NO_USER;
  const sku = String(form.get("sku") ?? "");
  try {
    const db = getDb();
    const p = (await db.readTable(products)).find((r) => r.values.sku === sku);
    if (!p) return { ok: false, message: `No product ${sku}.` };
    const r = await setUpDocsFolder(db, sku, String(p.values.name ?? ""));
    clearDocsCache();
    refresh();
    return { ok: true, message: r.created.length ? `Created: ${r.created.join(", ")}.` : "All folders were already there." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * Target launch from a development tile (Brent, 2026-12-11): sets the date on the product and the
 * rest of its launch group, so the tile (which shows the group's earliest date) matches. Blank clears it.
 */
export async function setTargetLaunch(form: FormData): Promise<void> {
  const user = await getCurrentUser("products.edit");
  if (!user) return;
  const sku = String(form.get("sku") ?? "");
  const raw = String(form.get("date") ?? "").trim();
  if (raw && !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return;
  const date = raw || null;
  const db = getDb();
  const rows = await db.readTable(products);
  if (!rows.some((r) => r.values.sku === sku)) return;
  const kin = new Set(launchSiblings(rows.map((r) => r.values), sku).map((v) => String(v.sku)));
  for (const r of rows.filter((x) => x.values.sku === sku || kin.has(String(x.values.sku)))) {
    const cur = r.values.targetLaunch === null || r.values.targetLaunch === undefined ? null : String(r.values.targetLaunch);
    if ((cur ?? "").slice(0, 10) === (date ?? "")) continue;
    await saveRecord(db, user.email, products, r, { targetLaunch: date, ...stamps(products, user.email) }, { targetLaunch: r.values.targetLaunch ?? null });
  }
  refresh();
}
