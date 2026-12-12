/**
 * Undoing a save: the Change Log rows written by one save (same person, same timestamp) are put
 * back to their old values, but only where the field still holds what that save wrote. Fields
 * changed again since (by anyone) are left alone and reported.
 */
import { changeLog, DB_TABLES } from "@/schema/db";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";
import { INVALID, parseInput } from "./forms";
import { sameValue } from "./schema";

type Row = Record<string, CellValue>;

export interface UndoPlan {
  edits: { table: TableSchema; record: SheetRecord; changes: Row; label: string }[];
  skipped: string[];
}

const parse = (type: string, raw: CellValue | undefined): CellValue => {
  const s = raw === null || raw === undefined ? "" : String(raw);
  const v = parseInput(type, s);
  return v === INVALID ? s : v;
};

export function planUndo(rows: Row[], read: (t: TableSchema) => SheetRecord[]): UndoPlan {
  const edits = new Map<string, UndoPlan["edits"][number]>();
  const skipped: string[] = [];
  // One save can write the same field more than once (e.g. a product save, then its PO lines following
  // along): undo goes back to the first old value, and checks against the last new value.
  const byField = new Map<string, Row>();
  for (const l of [...rows].sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)))) {
    const k = `${l.table}|${l.recordId}|${l.field}`;
    const first = byField.get(k);
    byField.set(k, first ? { ...first, newValue: l.newValue } : l);
  }
  for (const l of byField.values()) {
    const table = DB_TABLES.find((t) => t.name === l.table);
    if (!table || table === changeLog) continue;
    const col = table.columns.find((c) => c.header === l.field || c.key === l.field);
    if (!col || col.readOnly) continue;
    const id = String(l.recordId ?? "");
    const record = read(table).find((r) => table.identity.map((k) => String(r.values[k] ?? "")).join(" / ") === id);
    if (!record) {
      skipped.push(`${id}: no longer there`);
      continue;
    }
    if (!sameValue(record.values[col.key] ?? null, parse(col.type, l.newValue))) {
      skipped.push(`${id} ${col.label ?? col.header}: changed again since`);
      continue;
    }
    const k = `${table.name}|${id}`;
    const e = edits.get(k) ?? { table, record, changes: {}, label: id };
    e.changes[col.key] = parse(col.type, l.oldValue);
    edits.set(k, e);
  }
  return { edits: [...edits.values()], skipped };
}

/**
 * Which pages may undo a table's saves (Brent, 2026-12-11: Ctrl+Z on Vendors undid 55 fields on the
 * Wholesale list). Ctrl+Z only undoes a save made on the kind of page you're on.
 */
const UNDO_PAGES: Record<string, string[]> = {
  Products: ["/products", "/vendors", "/inventory", "/po", "/labels"],
  Vendors: ["/vendors", "/products"],
  "PO Lines": ["/po", "/inventory", "/products", "/finance"],
  "PO Events": ["/po", "/finance"],
  "PO Suggestions": ["/po"],
  "Inventory Inputs": ["/inventory"],
  Notes: ["/notes", "/finance", "/"],
  "Product Issues": ["/products"],
  "Issue Comments": ["/products"],
  "Product Notes": ["/products"],
  Shops: ["/wholesale"],
  "Marketing Weekly": ["/marketing"],
  Settings: ["/settings", "/customerservice", "/marketing"],
  Users: ["/admin/users", "/settings"],
  "Role Access": ["/admin/users", "/settings"],
  "Monthly Reports": ["/finance"],
  Bills: ["/finance"],
  Feedback: ["/feedback"],
};

const PAGE_NAMES: Record<string, string> = {
  Shops: "the Wholesale list", Products: "Products", Vendors: "Vendors", "PO Lines": "a PO", "PO Events": "a PO timeline",
  Notes: "Team Notes", "Marketing Weekly": "Marketing", Settings: "Settings", Bills: "Finance", "Inventory Inputs": "Inventory",
};

/** True when a save to these tables may be undone from this page. */
export function undoAllowedOn(path: string, tables: string[]): boolean {
  return tables.every((t) => (UNDO_PAGES[t] ?? []).some((p) => (p === "/" ? path === "/" : path === p || path.startsWith(p + "/"))));
}

/** Where a save was made, in words ("the Wholesale list"). */
export const whereSaved = (tables: string[]) => [...new Set(tables.map((t) => PAGE_NAMES[t] ?? t))].join(" and ");
