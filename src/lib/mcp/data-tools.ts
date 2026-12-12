/**
 * The rest of Avant HQ through the connector (Brent, 2026-12-11: "so that you can work on any of the
 * sections"). Claude can read every table the person's role can open in the app, and change or add
 * records where the app's own record screens can, through the same code (src/lib/record-ops.ts):
 * products, vendors, Team Notes, product issues and comments, wholesale shops, and inventory pre-books
 * and order multiples. Workflows with their own buttons (POs, receiving, sample boxes, COGS pushes,
 * labels, payments) stay in the app for now; their tables are readable here.
 */
import type { Permission } from "@/lib/access";
import { ASK_SOURCES, visibleTo, type Asker } from "@/lib/ask";
import { EDITABLE_TABLES, type EditableTableKey } from "@/lib/editable";
import { INVALID, parseInput, todayIso } from "@/lib/forms";
import { addComment } from "@/lib/issues";
import { createRecords, saveRecord } from "@/lib/records";
import { EDIT_PERMISSION, prepareNew, RecordAccessError, saveEditable, setUpDocsFolder } from "@/lib/record-ops";
import { addNote } from "@/lib/sales";
import { getColumn, sameValue, validateValue } from "@/lib/schema";
import type { SheetsDb } from "@/lib/sheets";
import { updateFeedback, type FeedbackStatus } from "@/lib/feedback";
import { bills, feedback, fulfillmentCharges, fulfillmentInvoiceLines, inventoryInputs, monthlyReports, poEvents, poSuggestions, productIssues } from "@/schema/db";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";

type Values = Record<string, CellValue>;
type Args = Record<string, unknown>;

export class DataInputError extends Error {}

/** How a section can be changed: through the generic record code, or one of the two special cases. */
type Writer = { kind: "record"; key: EditableTableKey } | { kind: "inventory" } | { kind: "comments" } | { kind: "feedback" };

export interface Section {
  id: string;
  table: TableSchema;
  view: Permission;
  about: string;
  rows?: (user: Asker, values: Values) => boolean;
  mask?: (user: Asker, values: Values) => Values;
  writer?: Writer;
}

const WRITERS: Record<string, Writer> = {
  products: { kind: "record", key: "products" },
  vendors: { kind: "record", key: "vendors" },
  team_notes: { kind: "record", key: "notes" },
  product_issues: { kind: "record", key: "issues" },
  wholesale_shops: { kind: "record", key: "shops" },
  inventory_inputs: { kind: "inventory" },
  issue_comments: { kind: "comments" },
};

/** The question bar's tables (same permissions as their pages), plus finance and PO history. */
export const SECTIONS: Section[] = [
  ...ASK_SOURCES.map((s) => ({ ...s, view: s.perm, writer: WRITERS[s.id] })),
  { id: "po_events", table: poEvents, view: "po.view", about: "PO timeline events (sent, deposit paid, shipped, received...)" },
  { id: "po_suggestions", table: poSuggestions, view: "po.view", about: "Reorder suggestions waiting to become Draft POs" },
  { id: "bills", table: bills, view: "finance.view", about: "Bills and invoices to pay (Finance tab)" },
  { id: "fulfillment_invoice_lines", table: fulfillmentInvoiceLines, view: "finance.view", about: "3PL fulfillment invoice lines" },
  { id: "fulfillment_charges", table: fulfillmentCharges, view: "finance.view", about: "3PL fulfillment charges per order" },
  { id: "monthly_reports", table: monthlyReports, view: "finance.view", about: "Monthly finance reports" },
  // Admins work the feature/bug log from Claude too: set Status (Done, Won't do...) and the admin note.
  { id: "feedback", table: feedback, view: "users", about: "Feedback log: feature ideas and bugs from the + button (status, admin note)", writer: { kind: "feedback" } },
];

const INVENTORY_FIELDS = ["usPreBooks", "nlPreBooks", "orderMultiple", "notes"] as const;

const editPerm = (w: Writer): Permission => (w.kind === "record" ? EDIT_PERMISSION[w.key] : w.kind === "inventory" ? "inventory.edit" : w.kind === "feedback" ? "users" : "products.edit");
/** Fields this section lets Claude set. */
export function editableFields(s: Section): readonly string[] {
  if (!s.writer) return [];
  if (s.writer.kind === "inventory") return INVENTORY_FIELDS;
  if (s.writer.kind === "comments") return ["issueId", "text"];
  if (s.writer.kind === "feedback") return ["status", "note"];
  return EDITABLE_TABLES[s.writer.key].fields;
}
const canEdit = (s: Section, u: Asker) => !!s.writer && u.can(editPerm(s.writer));

export function sectionsFor(u: Asker): Section[] {
  return SECTIONS.filter((s) => u.can(s.view));
}

function section(a: Args, u: Asker): Section {
  const id = typeof a.section === "string" ? a.section : "";
  const s = SECTIONS.find((x) => x.id === id);
  if (!s) throw new DataInputError(`Unknown section "${id}". list_sections shows the ones you can use.`);
  if (!u.can(s.view)) throw new DataInputError(`Your Avant HQ role can't open ${id}.`);
  return s;
}

const cellText = (v: CellValue | undefined, max = 600) => {
  if (v === null || v === undefined) return "";
  const t = String(v).replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};
const recordId = (t: TableSchema, v: Values) => t.identity.map((k) => String(v[k] ?? "")).join(" / ");

async function visibleRows(db: SheetsDb, s: Section, u: Asker): Promise<SheetRecord[]> {
  return visibleTo(s, u, await db.readTableIfExists(s.table));
}

function findOne(rows: SheetRecord[], t: TableSchema, id: string): SheetRecord {
  const want = id.trim().toLowerCase();
  const hit = rows.filter((r) => recordId(t, r.values).toLowerCase() === want || String(r.values[t.identity[0]] ?? "").toLowerCase() === want);
  if (!hit.length) throw new DataInputError(`No record "${id}" in ${t.name}. Use find_records to look it up.`);
  if (hit.length > 1) throw new DataInputError(`"${id}" matches ${hit.length} records in ${t.name}; give the full id (${t.identity.join(" / ")}).`);
  return hit[0];
}

/** A value from Claude, checked and converted for its column. */
function toCell(t: TableSchema, key: string, raw: unknown): CellValue {
  const col = getColumn(t, key);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (col.type !== "number") return String(raw);
    if (!Number.isFinite(raw)) throw new DataInputError(`${col.header} must be a number.`);
    return raw;
  }
  if (typeof raw === "boolean") return raw ? "Yes" : "No";
  if (typeof raw !== "string") throw new DataInputError(`${col.header}: give text or a number.`);
  const v = parseInput(col.type, raw);
  if (v === INVALID) throw new DataInputError(`${col.header} must be a number.`);
  if (col.type === "date" && v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new DataInputError(`${col.header} must be a date like 2026-12-11.`);
  return v;
}

/** Changes from a { field: value } object: only allowed fields, values valid for their column. */
function readChanges(s: Section, raw: unknown, extra: readonly string[] = []): Values {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new DataInputError('"changes" must be an object like {"status": "Cold Email Sent"}.');
  const allowed = new Set([...editableFields(s), ...extra]);
  const out: Values = {};
  const errors: string[] = [];
  for (const [k, v] of Object.entries(raw as Args)) {
    if (!s.table.columns.some((c) => c.key === k)) {
      errors.push(`${s.id} has no field "${k}".`);
      continue;
    }
    if (!allowed.has(k)) {
      errors.push(`${getColumn(s.table, k).header} (${k}) can't be changed here.`);
      continue;
    }
    try {
      const cell = toCell(s.table, k, v);
      const bad = validateValue(getColumn(s.table, k), cell);
      if (bad) errors.push(bad);
      else out[k] = cell;
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  if (errors.length) throw new DataInputError(errors.join(" "));
  return out;
}

function limitOf(a: Args, k: string, dflt: number, max: number): number {
  const v = a[k];
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new DataInputError(`"${k}" must be a whole number.`);
  return Math.min(v, max);
}

// ---------------------------------------------------------------- reading

export function listSections(u: Asker): string {
  const list = sectionsFor(u);
  if (!list.length) return "Your Avant HQ role can't open any sections yet. Ask an admin.";
  return [
    "Sections you can use (pass the id as \"section\"):",
    ...list.map((s) => {
      const how = canEdit(s, u) ? (s.writer?.kind === "comments" ? "read, add" : s.writer?.kind === "inventory" || s.writer?.kind === "feedback" ? "read, change" : "read, change, add") : "read";
      return `- ${s.id} (${how}): ${s.about}`;
    }),
    "describe_section shows a section's fields; find_records searches it; get_record reads one record.",
  ].join("\n");
}

export function describeSection(a: Args, u: Asker): string {
  const s = section(a, u);
  const editable = new Set(canEdit(s, u) ? editableFields(s) : []);
  const lines = s.table.columns.map((c) => {
    const bits = [c.type, c.options ? `one of: ${c.options.join(", ")}` : null, c.required ? "required" : null, c.readOnly ? "calculated" : null, editable.has(c.key) ? "editable" : null].filter(Boolean);
    return `- ${c.key} ("${c.label ?? c.header}"): ${bits.join(", ")}`;
  });
  return `${s.id}: ${s.about}\nRecord id: ${s.table.identity.join(" / ")}\nFields:\n${lines.join("\n")}`;
}

export async function findRecords(db: SheetsDb, a: Args, u: Asker): Promise<string> {
  const s = section(a, u);
  const t = s.table;
  let rows = await visibleRows(db, s, u);
  const total = rows.length;
  const contains = typeof a.contains === "string" ? a.contains.trim().toLowerCase() : "";
  if (contains) rows = rows.filter((r) => t.columns.some((c) => cellText(r.values[c.key], 100_000).toLowerCase().includes(contains)));
  if (a.where !== undefined) {
    if (!a.where || typeof a.where !== "object" || Array.isArray(a.where)) throw new DataInputError('"where" must be an object like {"status": "Not Contacted"}.');
    for (const [k, v] of Object.entries(a.where as Args)) {
      if (!t.columns.some((c) => c.key === k)) throw new DataInputError(`${s.id} has no field "${k}".`);
      const want = String(v ?? "").trim().toLowerCase();
      rows = rows.filter((r) => cellText(r.values[k], 100_000).toLowerCase() === want);
    }
  }
  let cols = t.columns.map((c) => c.key);
  if (Array.isArray(a.fields) && a.fields.length) {
    const bad = a.fields.filter((f) => typeof f !== "string" || !t.columns.some((c) => c.key === f));
    if (bad.length) throw new DataInputError(`${s.id} has no field(s): ${bad.join(", ")}.`);
    cols = [...new Set([...t.identity, ...(a.fields as string[])])];
  }
  const offset = limitOf(a, "offset", 0, 1_000_000);
  const limit = limitOf(a, "limit", 50, 200);
  const page = rows.slice(offset, offset + limit);
  const out = [cols.map((k) => getColumn(t, k).header).join("\t"), ...page.map((r) => cols.map((k) => cellText(r.values[k]).replace(/\t/g, " ")).join("\t"))];
  const more = rows.length - offset - page.length;
  return `${rows.length} matching of ${total} in ${s.id}${page.length ? `, showing ${offset + 1}-${offset + page.length}` : ""}${more > 0 ? ` (${more} more: raise "offset")` : ""}.\n${out.join("\n")}`;
}

export async function getRecord(db: SheetsDb, a: Args, u: Asker): Promise<string> {
  const s = section(a, u);
  const id = typeof a.id === "string" ? a.id : "";
  if (!id) throw new DataInputError('"id" is required.');
  const r = findOne(await visibleRows(db, s, u), s.table, id);
  const lines = s.table.columns.map((c) => `${c.label ?? c.header} (${c.key}): ${cellText(r.values[c.key], 20_000)}`);
  return `${s.id} ${recordId(s.table, r.values)}\n${lines.join("\n")}`;
}

// ---------------------------------------------------------------- writing

const who = (email: string) => email.split("@")[0];

export async function updateRecord(db: SheetsDb, a: Args, u: Asker): Promise<string> {
  const s = section(a, u);
  if (!s.writer || s.writer.kind === "comments") throw new DataInputError(`${s.id} can't be changed through Claude${s.writer ? "; use add_records to add a comment" : ""}. Use the app.`);
  if (!u.can(editPerm(s.writer))) return "Your Avant HQ role can't change this section. Ask an admin for Edit access.";
  const id = typeof a.id === "string" ? a.id.trim() : "";
  if (!id) throw new DataInputError('"id" is required.');
  const changes = a.changes === undefined ? {} : readChanges(s, a.changes);
  const note = typeof a.add_note === "string" ? a.add_note.trim() : "";
  const today = todayIso();

  if (s.writer.kind === "feedback") {
    const rec = findOne(await visibleRows(db, s, u), s.table, id);
    const status = String(changes.status ?? rec.values.status ?? "New") as FeedbackStatus;
    const text = "note" in changes ? String(changes.note ?? "") : String(rec.values.note ?? "");
    const merged = note ? (text ? `${note}\n${text}` : note) : text;
    if (status === rec.values.status && merged === String(rec.values.note ?? "")) return `Nothing to change on ${rec.values.id}.`;
    await updateFeedback(db, String(rec.values.id), status, merged);
    return `Saved ${rec.values.id}: ${status}${merged ? `, note "${merged.slice(0, 80)}"` : ""}.`;
  }

  if (s.writer.kind === "inventory") {
    for (const k of ["usPreBooks", "nlPreBooks", "orderMultiple"]) {
      const v = changes[k];
      if (typeof v === "number" && (v < 0 || !Number.isInteger(v))) throw new DataInputError(`${getColumn(inventoryInputs, k).header} must be a whole number, 0 or more.`);
    }
    await db.ensureTables([inventoryInputs]);
    const rec = (await db.readTable(inventoryInputs)).find((r) => String(r.values.sku).toLowerCase() === id.toLowerCase());
    if (note) changes.notes = addNote(rec?.values.notes, `${today} ${who(u.email)}: ${note}`);
    if (!Object.keys(changes).length) return "Nothing to change.";
    const stamp = { updatedAt: today, updatedBy: u.email };
    if (rec) {
      const warning = await saveRecord(db, u.email, inventoryInputs, rec, { ...changes, ...stamp });
      return warning ?? `Saved ${Object.keys(changes).join(", ")} for ${rec.values.sku}.`;
    }
    await createRecords(db, u.email, inventoryInputs, [{ sku: id, ...changes, ...stamp }]);
    return `Saved ${Object.keys(changes).join(", ")} for ${id} (new inventory inputs row).`;
  }

  const key = s.writer.key;
  const r = findOne(await visibleRows(db, s, u), s.table, id);
  if (note) {
    if (!s.table.columns.some((c) => c.key === "notes")) throw new DataInputError(`${s.id} has no notes field; put the note in a field instead.`);
    changes.notes = addNote("notes" in changes ? changes.notes : r.values.notes, `${today} ${who(u.email)}: ${note}`);
  }
  const real = Object.fromEntries(Object.entries(changes).filter(([k, v]) => !sameValue(r.values[k] ?? null, v)));
  if (!Object.keys(real).length) return `Nothing to change on ${recordId(s.table, r.values)}: it already has those values.`;
  const expected = Object.fromEntries(Object.keys(real).map((k) => [k, r.values[k] ?? null]));
  try {
    const warning = await saveEditable(db, u, key, r, real, expected);
    const n = Object.keys(real).length;
    return warning ?? `Saved ${n} change${n === 1 ? "" : "s"} to ${recordId(s.table, r.values)}: ${Object.keys(real).join(", ")}.`;
  } catch (e) {
    if (e instanceof RecordAccessError) return e.message;
    throw e;
  }
}

export async function addRecords(db: SheetsDb, a: Args, u: Asker): Promise<string> {
  const s = section(a, u);
  if (s.writer?.kind === "feedback") throw new DataInputError("New feedback comes from the + button in the app; here you can set Status and the admin note with update_record.");
  if (!s.writer || s.writer.kind === "inventory") throw new DataInputError(`${s.id} can't be added to through Claude${s.writer ? "; use update_record with the SKU (it makes the row if it's missing)" : ""}.`);
  if (!u.can(editPerm(s.writer))) return "Your Avant HQ role can't add to this section. Ask an admin for Edit access.";
  if (!Array.isArray(a.records) || !a.records.length) throw new DataInputError('"records" must be a list of objects.');
  if (a.records.length > 50) throw new DataInputError("Add at most 50 records per call.");

  if (s.writer.kind === "comments") {
    const issues = await db.readTableIfExists(productIssues);
    const done: string[] = [];
    for (const raw of a.records) {
      const c = readChanges(s, raw);
      const issueId = String(c.issueId ?? "");
      const text = String(c.text ?? "").trim();
      if (!issues.some((i) => i.values.id === issueId)) throw new DataInputError(`No product issue "${issueId}".`);
      if (!text) throw new DataInputError("A comment needs text.");
      await addComment(db, issueId, u.email, text);
      done.push(issueId);
    }
    return `Added ${done.length} comment${done.length === 1 ? "" : "s"} (${done.join(", ")}).`;
  }

  const key = s.writer.key;
  const { table } = EDITABLE_TABLES[key];
  // Shops: like the import, a shop whose name is already in the list is skipped, not doubled.
  const names = key === "shops" ? new Set((await db.readTableIfExists(table)).map((r) => String(r.values.name ?? "").trim().toLowerCase())) : null;
  const added: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  const warnings: string[] = [];
  for (const raw of a.records) {
    let values: Values;
    try {
      // A new product needs its SKU and a new vendor its name; neither can change later.
      values = readChanges(s, raw, key === "products" ? ["sku"] : key === "vendors" ? ["name"] : []);
    } catch (e) {
      failed.push(`${String((raw as Args)?.name ?? (raw as Args)?.title ?? (raw as Args)?.sku ?? "?")}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const label = String(values.name ?? values.title ?? values.sku ?? "?");
    if (names && names.has(label.trim().toLowerCase())) {
      skipped.push(label);
      continue;
    }
    const prepared = await prepareNew(db, u, key, values);
    if (prepared.problems.length) {
      failed.push(`${label}: ${prepared.problems.join(" ")}`);
      continue;
    }
    await createRecords(db, u.email, table, [prepared.values]);
    names?.add(label.trim().toLowerCase());
    added.push(`${label} (${prepared.id})`);
    if (key === "products") await setUpDocsFolder(db, prepared.id, String(prepared.values.name ?? "")).catch((e) => warnings.push(`${prepared.id}: Drive folder not made (${e instanceof Error ? e.message : String(e)})`));
  }
  return [
    `Added ${added.length} to ${s.id}${added.length ? `: ${added.join(", ")}` : ""}.`,
    skipped.length ? `Already in the list, skipped: ${skipped.join(", ")}.` : "",
    failed.length ? `Not added:\n${failed.map((f) => `- ${f}`).join("\n")}` : "",
    warnings.length ? `Warnings: ${warnings.join("; ")}` : "",
  ].filter(Boolean).join("\n");
}
