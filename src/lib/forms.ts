/**
 * Turns an edit form into a set of changes. Each editable field is posted twice:
 * `f_<key>` holds the new value and `o_<key>` the value shown when the page loaded.
 * Only fields that actually changed are returned, together with their original
 * values so the write can detect a conflicting edit.
 */
import type { CellValue, TableSchema } from "@/schema/types";
import { getColumn, sameValue, validateValue } from "./schema";

export interface FormDiff {
  changes: Record<string, CellValue>;
  expected: Record<string, CellValue>;
  errors: string[];
}

export function parseInput(type: string, raw: string): CellValue | typeof INVALID {
  const text = raw.trim();
  if (text === "") return null;
  if (type === "number") {
    const n = Number(text.replace(/[$,\s]/g, ""));
    return Number.isFinite(n) ? n : INVALID;
  }
  return text;
}
export const INVALID = Symbol("invalid");

export function diffForm(table: TableSchema, keys: readonly string[], form: FormData): FormDiff {
  const diff: FormDiff = { changes: {}, expected: {}, errors: [] };
  for (const key of keys) {
    if (!form.has(`f_${key}`)) continue;
    const col = getColumn(table, key);
    const next = parseInput(col.type, String(form.get(`f_${key}`) ?? ""));
    const original = parseInput(col.type, String(form.get(`o_${key}`) ?? ""));
    if (next === INVALID) {
      diff.errors.push(`${col.header} must be a number.`);
      continue;
    }
    const before = original === INVALID ? String(form.get(`o_${key}`)) : original;
    if (sameValue(next, before)) continue;
    const invalid = validateValue(col, next);
    if (invalid) {
      diff.errors.push(invalid);
      continue;
    }
    diff.changes[key] = next;
    diff.expected[key] = before;
  }
  return diff;
}

/** Today's date in the business's time zone, as YYYY-MM-DD (Sheets reads it as a date). */
export function todayIso(timeZone = "America/Los_Angeles", now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
