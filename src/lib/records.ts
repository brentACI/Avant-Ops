/**
 * Saving and creating records with a Change Log entry. Every screen that writes
 * goes through here so the log is never skipped.
 */
import { changeLog, cogsHistory, products, settings, SETTING_DEFS, SETTING_GROUPS } from "@/schema/db";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";
import { changeLogRows, logChanges } from "./changelog";
import { sameValue, validateValue } from "./schema";
import { rememberSave } from "./undo-cookie";
import type { SheetsDb } from "./sheets";

type Values = Record<string, CellValue>;

function recordId(table: TableSchema, values: Values): string {
  return table.identity.map((k) => String(values[k] ?? "")).join(" / ");
}

/** Updates fields of an existing record, then logs each change. Returns a warning if only the log failed. */
export async function saveRecord(
  db: SheetsDb,
  email: string,
  table: TableSchema,
  record: SheetRecord,
  changes: Values,
  expected?: Values,
): Promise<string | null> {
  const before = await db.updateFields(table, record, changes, expected);
  const warnings: string[] = [];
  const now = new Date();
  try {
    await logChanges(db, email, table, recordId(table, record.values), before, changes, now);
    await rememberSave(now.toISOString());
  } catch (e) {
    warnings.push(`Saved, but the Change Log entry failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  // Products: a COGS change is also recorded in COGS History, like the old onEdit script did.
  if (table === products && "cogs" in changes) {
    try {
      await db.appendRows(cogsHistory, [
        {
          timestamp: new Date().toISOString(),
          sku: String(record.values.sku),
          productName: (record.values.name as string | null) ?? null,
          previousCogs: before.cogs ?? null,
          newCogs: changes.cogs,
          notes: (changes.vendorCostNotes ?? record.values.vendorCostNotes ?? null) as CellValue,
          changedBy: email,
        },
      ]);
    } catch (e) {
      warnings.push(`Saved, but COGS History failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return warnings.length ? warnings.join(" ") : null;
}

/**
 * Sets the same fields on many records in one write, then logs every change in one append.
 * Rows where nothing would change are skipped. Returns how many rows changed and any warning.
 */
export async function saveRecords(
  db: SheetsDb,
  email: string,
  table: TableSchema,
  records: SheetRecord[],
  changes: Values,
): Promise<{ changed: number; warning: string | null }> {
  return saveRecordEdits(db, email, table, records.map((record) => ({ record, changes })), "Bulk edit");
}

/**
 * Like saveRecords, but each record gets its own changes (e.g. an import that fills different
 * blanks per product). One fresh read and one write for all rows, then one Change Log append.
 */
export async function saveRecordEdits(
  db: SheetsDb,
  email: string,
  table: TableSchema,
  wanted: { record: SheetRecord; changes: Values }[],
  cogsNote = "Bulk edit",
): Promise<{ changed: number; warning: string | null }> {
  const edits = wanted.filter(({ record, changes }) => Object.keys(changes).some((k) => !sameValue(record.values[k] ?? null, changes[k])));
  const befores = await db.updateRows(table, edits);
  const warnings: string[] = [];
  const now = new Date();
  try {
    const log = edits.flatMap((e, i) => {
      const changedKeys = Object.keys(e.changes).filter((k) => !sameValue(befores[i][k] ?? null, e.changes[k]));
      return changeLogRows(email, table, recordId(table, e.record.values), befores[i], Object.fromEntries(changedKeys.map((k) => [k, e.changes[k]])), now);
    });
    if (log.length) {
      await db.appendRows(changeLog, log);
      await rememberSave(now.toISOString());
    }
  } catch (e) {
    warnings.push(`Saved, but the Change Log entry failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  const cogsEdits = edits.map((e, i) => ({ e, before: befores[i] })).filter(({ e }) => "cogs" in e.changes);
  if (table === products && cogsEdits.length) {
    try {
      await db.appendRows(
        cogsHistory,
        cogsEdits.map(({ e, before }) => ({
          timestamp: now.toISOString(),
          sku: String(e.record.values.sku),
          productName: (e.record.values.name as string | null) ?? null,
          previousCogs: before.cogs ?? null,
          newCogs: e.changes.cogs,
          notes: cogsNote,
          changedBy: email,
        })),
      );
    } catch (e) {
      warnings.push(`Saved, but COGS History failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { changed: edits.length, warning: warnings.length ? warnings.join(" ") : null };
}

/** Checks a new record: required fields, valid values, and that its identity isn't taken. */
export function validateNew(table: TableSchema, values: Values, existing: SheetRecord[]): string[] {
  const errors: string[] = [];
  for (const col of table.columns) {
    const v = values[col.key] ?? null;
    const problem = validateValue(col, v);
    if (problem) errors.push(problem);
  }
  const id = recordId(table, values);
  if (existing.some((r) => recordId(table, r.values).toLowerCase() === id.toLowerCase())) {
    errors.push(`${table.name} already has ${id}.`);
  }
  return errors;
}

/** Appends new records and logs each one as created. */
export async function createRecords(db: SheetsDb, email: string, table: TableSchema, rows: Values[]): Promise<void> {
  await db.appendRows(table, rows);
  const now = new Date();
  const log = rows.flatMap((r) =>
    changeLogRows(email, table, recordId(table, r), {}, { [table.identity[0]]: "(created)" }, now),
  );
  await db.appendRows(changeLog, log);
}

/** All settings with defaults filled in. */
export async function readSettings(db: SheetsDb): Promise<{ values: Record<string, string>; records: SheetRecord[] }> {
  const records = await db.readTable(settings);
  const values: Record<string, string> = {};
  for (const d of SETTING_DEFS) values[d.key] = d.default;
  for (const r of records) values[String(r.values.key)] = String(r.values.value ?? "");
  return { values, records };
}

/** Sets one setting, adding its row if it isn't in the sheet yet. */
export async function setSetting(
  db: SheetsDb,
  email: string,
  key: string,
  value: string,
  expected: string,
  records: SheetRecord[],
): Promise<void> {
  const def = SETTING_DEFS.find((d) => d.key === key);
  if (!def) throw new Error(`Unknown setting ${key}.`);
  const existing = records.find((r) => r.values.key === key);
  if (existing) {
    await saveRecord(db, email, settings, existing, { value }, { value: expected });
  } else {
    await db.appendRows(settings, [{ key, value, description: `${SETTING_GROUPS.find((g) => g.id === def.group)?.title ?? ""}: ${def.label}` }]);
    await logChanges(db, email, settings, key, { value: def.default }, { value });
  }
}


