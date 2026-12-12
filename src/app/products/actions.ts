"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { diffForm, INVALID, parseInput, todayIso } from "@/lib/forms";
import { createRecords, readSettings, saveRecord, setSetting } from "@/lib/records";
import { EDITABLE_TABLES, isEditableTable } from "@/lib/editable";
import { createSpecsFor, publishSpecsFor, EDIT_PERMISSION, lookupErrors, prepareNew, saveEditable, setUpDocsFolder, stamps } from "@/lib/record-ops";
import { getColumn } from "@/lib/schema";
import { products, SETTING_DEFS } from "@/schema/db";
import { clearDocsCache } from "@/lib/docs-cache";
import { PRODUCT_COLUMN_KEYS } from "@/lib/product-columns";
import { writePref } from "@/lib/prefs";
import { groupChecklist, launchSiblings } from "@/lib/product-notes";
import { checklistFromSteps, setItem } from "@/lib/checklist";
import type { CellValue, SheetRecord } from "@/schema/types";

export interface ActionResult {
  ok: boolean;
  message: string;
  /** A link to show with the message (e.g. the file just made). */
  url?: string;
}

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
  const problems = await lookupErrors(getDb(), key, diff.changes);
  if (problems.length) return { ok: false, message: problems.join(" ") };
  const n = Object.keys(diff.changes).length;
  if (n === 0) return { ok: true, message: "No changes to save." };

  let warning: string | null;
  try {
    warning = await saveEditable(getDb(), user, key, record, diff.changes, diff.expected);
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
  const { table, path, fields } = EDITABLE_TABLES[key];
  // Only what the form may set: the editable fields plus the record's name/SKU. Never a computed column
  // or one owned by another area (e.g. a vendor's Wise recipient, which only Finance sets).
  const settable = new Set<string>([...fields, ...table.identity, ...(key === "vendors" ? ["name"] : [])]);

  const values: Record<string, CellValue> = {};
  const errors: string[] = [];
  for (const col of table.columns) {
    if (!settable.has(col.key) || col.readOnly) continue;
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
    const prepared = await prepareNew(db, user, key, values);
    id = prepared.id;
    if (prepared.problems.length) return { ok: false, message: prepared.problems.join(" ") };
    await createRecords(db, user.email, table, [prepared.values]);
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

/** "Create production specifications": the master deck, copied and filled in, when the family has none yet. */
export async function createSpecsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("products.edit");
  if (!user) return NO_USER;
  const sku = String(form.get("sku") ?? "");
  try {
    const r = await createSpecsFor(getDb(), sku, user.email);
    clearDocsCache();
    refresh();
    return { ok: true, message: `Created ${r.name} in 01 Specs.`, url: r.url };
  } catch (e) {
    clearDocsCache();
    return { ok: false, message: msg(e) };
  }
}

/** "Publish new version": the live deck becomes the next published V (cover stamped, PDF saved in Drive). */
export async function publishSpecsAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("products.edit");
  if (!user) return NO_USER;
  const sku = String(form.get("sku") ?? "");
  try {
    const r = await publishSpecsFor(getDb(), sku, String(form.get("note") ?? ""), user.email);
    clearDocsCache();
    refresh();
    return { ok: true, message: `Published V${r.version}: ${r.name} is in 01 Specs/Published. PO emails attach it from now on.` };
  } catch (e) {
    clearDocsCache();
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
