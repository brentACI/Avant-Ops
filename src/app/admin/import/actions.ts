"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { planImport } from "@/lib/migrate";
import { readLegacy, writeImport } from "@/lib/legacy-import";
import { todayIso } from "@/lib/forms";
import { DB_TABLES, marketingWeekly, shops } from "@/schema/db";
import { parseShopImport } from "@/lib/sales";
import { slugify } from "@/lib/migrate";
import { createRecords } from "@/lib/records";
import { parseMarketingImport } from "@/lib/marketing";
import { addTickets, parseTicketImport } from "@/lib/cs/store";
import { addIssues, parseTrello } from "@/lib/issues";
import { addNotes } from "@/lib/note-import";
import { addImportedNotes, parseProductNotes } from "@/lib/product-notes";
import { parseProductData, parseWarehouseCsv, planProductData } from "@/lib/product-import";
import { saveRecordEdits } from "@/lib/records";
import { products } from "@/schema/db";

export interface ImportResult {
  ok: boolean;
  message: string;
  log?: string[];
}

/** Re-reads the old sheets, re-checks the plan, and writes it into the empty DB. */
export async function runImport(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  if (form.get("confirm") !== "yes") return { ok: false, message: "Tick the box to confirm first." };

  try {
    const db = getDb();
    const plan = planImport(await readLegacy(db), todayIso());
    if (plan.errors.length) {
      return { ok: false, message: `Not imported. ${plan.errors.length} problem(s) to fix first; reload this page to see them.` };
    }
    const log = await writeImport(db, plan);
    refresh();
    return { ok: true, message: "Import finished.", log };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Creates any missing DB tabs and puts an edit warning on every tab. Safe to run any time. */
export async function protectTabs(): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  try {
    const db = getDb();
    const log = [...(await db.ensureTables(DB_TABLES)), ...(await db.protectTables(DB_TABLES))];
    return { ok: true, message: "Every tab now asks before a hand edit.", log };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Adds desk tickets from a JSON file (e.g. the old desk artifact's tickets). Tickets already in the tab are skipped. */
export async function importTickets(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a .json file first." };
  if (file.size > 5_000_000) return { ok: false, message: "That file is too big for a ticket list." };
  try {
    const tickets = parseTicketImport(await file.text());
    const added = await addTickets(getDb(), tickets);
    refresh();
    const skipped = tickets.length - added;
    return { ok: true, message: `Added ${added} ticket${added === 1 ? "" : "s"}${skipped ? `; ${skipped} already there` : ""}.` };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Adds product issues from the Trello "Product Issue Tracker" board export (.json). Cards already imported are skipped. */
export async function importIssues(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose the Trello .json export first." };
  if (file.size > 20_000_000) return { ok: false, message: "That file is too big for a Trello board." };
  try {
    const { issues, comments } = parseTrello(await file.text());
    const r = await addIssues(getDb(), issues, comments);
    refresh();
    return { ok: true, message: `Added ${r.added} issue${r.added === 1 ? "" : "s"}${r.skipped ? `; ${r.skipped} already there` : ""}${r.comments ? `; ${r.comments} comment${r.comments === 1 ? "" : "s"}` : ""}.` };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Adds Team Notes from a .json list (title, category, body, assignedRole, repeats). Notes whose id is taken are skipped. */
export async function importNotes(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a .json file first." };
  try {
    const { added, skipped } = await addNotes(getDb(), user.email, await file.text());
    refresh();
    return { ok: true, message: `Added ${added} note${added === 1 ? "" : "s"}${skipped ? `; ${skipped} already there` : ""}.` };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Adds product developer notes from a .json list ({ sku, topic, at, by, text }). Notes already there are skipped. */
export async function importProductNotes(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a .json file first." };
  try {
    const { added, skipped } = await addImportedNotes(getDb(), parseProductNotes(await file.text()));
    refresh();
    return { ok: true, message: `Added ${added} developer note${added === 1 ? "" : "s"}${skipped ? `; ${skipped} already there` : ""}.` };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Adds past weeks from the old Weekly Metrics Tracker (.json). Weeks already in Marketing Weekly are skipped. */
export async function importMarketing(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a .json file first." };
  try {
    const rows = parseMarketingImport(await file.text());
    const db = getDb();
    await db.ensureTables([marketingWeekly]);
    const have = new Set((await db.readTable(marketingWeekly)).map((r) => String(r.values.weekStart)));
    const add = rows.filter((r) => !have.has(String(r.weekStart)));
    if (add.length) await createRecords(db, user.email, marketingWeekly, add);
    refresh();
    const skipped = rows.length - add.length;
    return { ok: true, message: `Added ${add.length} week${add.length === 1 ? "" : "s"}${skipped ? `; ${skipped} already there` : ""}.` };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Adds shops from the old outreach sheet (.json). Shops whose name is already in the list are skipped. */
export async function importShops(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a .json file first." };
  try {
    const rows = parseShopImport(JSON.parse(await file.text()), slugify);
    const db = getDb();
    await db.ensureTables([shops]);
    const existing = await db.readTable(shops);
    const names = new Set(existing.map((r) => String(r.values.name ?? "").trim().toLowerCase()));
    const ids = new Set(existing.map((r) => String(r.values.id)));
    const add = rows.filter((r) => !names.has(String(r.name).trim().toLowerCase()));
    for (const r of add) {
      let id = String(r.id);
      for (let k = 2; ids.has(id); k++) id = `${r.id}-${k}`;
      ids.add(id);
      Object.assign(r, { id, updatedAt: new Date().toISOString().slice(0, 10), updatedBy: user.email });
    }
    if (add.length) await createRecords(db, user.email, shops, add);
    refresh();
    const skipped = rows.length - add.length;
    return { ok: true, message: `Added ${add.length} shop${add.length === 1 ? "" : "s"}${skipped ? `; ${skipped} already there` : ""}.` };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Fills blank customs and dimension fields on products from a .json list (sku + fields). Never overwrites. */
export async function importProductData(_prev: ImportResult | null, form: FormData): Promise<ImportResult> {
  const user = await getCurrentUser("import");
  if (!user) return { ok: false, message: "Your role doesn't allow this. Ask an Avant HQ admin." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choose a file first." };
  try {
    const text = await file.text();
    const rows = /\.csv$/i.test(file.name) || !text.trim().startsWith("[") ? parseWarehouseCsv(text) : parseProductData(JSON.parse(text));
    const db = getDb();
    const { edits, differs, unknown } = planProductData(rows, await db.readTable(products));
    const cells = edits.reduce((n, e) => n + Object.keys(e.changes).length, 0);
    const { warning } = await saveRecordEdits(db, user.email, products, edits, "Warehouse data import");
    refresh();
    const log = [
      ...(differs.length ? [`Left alone (the app already has a different value):`, ...differs] : []),
      ...(unknown.length ? [`Not in the app, skipped: ${unknown.join(", ")}`] : []),
      ...(warning ? [warning] : []),
    ];
    return { ok: true, message: `Filled ${cells} blank field${cells === 1 ? "" : "s"} on ${edits.length} product${edits.length === 1 ? "" : "s"}. Each is in that product's History.`, log };
  } catch (e) {
    return { ok: false, message: `Not imported: ${e instanceof Error ? e.message : String(e)}` };
  }
}
