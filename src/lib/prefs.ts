/** Per-person preferences (e.g. a table's columns), kept in the User Prefs tab. */
import { userPrefs } from "@/schema/db";
import type { SheetsDb } from "./sheets";

export async function readPref(db: SheetsDb, email: string, key: string): Promise<string | null> {
  const rows = await db.readTableIfExists(userPrefs);
  const row = rows.find((r) => String(r.values.email).toLowerCase() === email.toLowerCase() && r.values.key === key);
  return row ? String(row.values.value ?? "") : null;
}

export async function writePref(db: SheetsDb, email: string, key: string, value: string): Promise<void> {
  await db.ensureTables([userPrefs]);
  const rows = await db.readTable(userPrefs);
  const row = rows.find((r) => String(r.values.email).toLowerCase() === email.toLowerCase() && r.values.key === key);
  const updatedAt = new Date().toISOString();
  if (row) await db.updateFields(userPrefs, row, { value, updatedAt });
  else await db.appendRows(userPrefs, [{ email: email.toLowerCase(), key, value, updatedAt }]);
}

/** Saved column keys, kept only if still known and in the order of `all`; the defaults when nothing usable is saved. */
export function pickColumns(saved: string | null, all: readonly string[], defaults: readonly string[]): string[] {
  const want = new Set((saved ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  const cols = all.filter((k) => want.has(k));
  return cols.length ? cols : [...defaults];
}
