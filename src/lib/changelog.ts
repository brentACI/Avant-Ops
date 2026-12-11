/** Writes the Change Log: one row per changed field, with who, when, before and after. */
import { changeLog } from "@/schema/db";
import type { CellValue, TableSchema } from "@/schema/types";
import type { SheetsDb } from "./sheets";

export function changeLogRows(
  user: string,
  table: TableSchema,
  recordId: string,
  before: Record<string, CellValue>,
  after: Record<string, CellValue>,
  now = new Date(),
): Record<string, CellValue>[] {
  const timestamp = now.toISOString();
  return Object.keys(after).map((key) => ({
    timestamp,
    user,
    table: table.name,
    recordId,
    field: table.columns.find((c) => c.key === key)?.header ?? key,
    oldValue: before[key] === null || before[key] === undefined ? "" : String(before[key]),
    newValue: after[key] === null || after[key] === undefined ? "" : String(after[key]),
  }));
}

export async function logChanges(
  db: SheetsDb,
  ...args: Parameters<typeof changeLogRows>
): Promise<void> {
  await db.appendRows(changeLog, changeLogRows(...args));
}
