/**
 * Google Sheets data access. Every read and write is checked against a
 * TableSchema (src/schema/tables.ts) first.
 *
 * Credentials: on Cloud Run the app runs as its own service account, found
 * automatically through Application Default Credentials. Locally, run
 * `gcloud auth application-default login` (see docs/SETUP.md). No key files.
 */
import { GoogleAuth } from "google-auth-library";
import type { CellValue, SheetRecord, TableSchema } from "@/schema/types";
import { spreadsheetId } from "./config";
import {
  ConflictError,
  RowMovedError,
  columnLetter,
  getColumn,
  identityMatches,
  parseCell,
  sameValue,
  resolveColumns,
  rowsToRecords,
  validateValue,
} from "./schema";

/** The two Sheets API calls the app needs. Swappable in tests. */
export interface SheetsTransport {
  getValues(spreadsheetId: string, range: string): Promise<CellValue[][]>;
  updateValues(spreadsheetId: string, range: string, values: CellValue[][]): Promise<void>;
  batchUpdateValues(spreadsheetId: string, data: { range: string; values: CellValue[][] }[]): Promise<void>;
}

const API = "https://sheets.googleapis.com/v4/spreadsheets";

export class GoogleSheetsTransport implements SheetsTransport {
  private auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });

  async getValues(id: string, range: string): Promise<CellValue[][]> {
    const client = await this.auth.getClient();
    const url =
      `${API}/${id}/values/${encodeURIComponent(range)}` +
      `?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`;
    const res = await client.request<{ values?: CellValue[][] }>({ url });
    return res.data.values ?? [];
  }

  async updateValues(id: string, range: string, values: CellValue[][]): Promise<void> {
    const client = await this.auth.getClient();
    const url = `${API}/${id}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
    await client.request({ url, method: "PUT", data: { range, values } });
  }

  async batchUpdateValues(id: string, data: { range: string; values: CellValue[][] }[]): Promise<void> {
    const client = await this.auth.getClient();
    const url = `${API}/${id}/values:batchUpdate`;
    await client.request({ url, method: "POST", data: { valueInputOption: "USER_ENTERED", data } });
  }
}

function quoteTab(tab: string): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

export class SheetsDb {
  constructor(private transport: SheetsTransport = new GoogleSheetsTransport()) {}

  /** Reads every data row of a table. Throws SchemaMismatchError on bad headers. */
  async readTable(table: TableSchema): Promise<SheetRecord[]> {
    const id = spreadsheetId(table.spreadsheet);
    const rows = await this.transport.getValues(id, `${quoteTab(table.tab)}!A${table.headerRow}:ZZ`);
    const [header = [], ...data] = rows;
    const columns = resolveColumns(table, header);
    return rowsToRecords(table, columns, data);
  }

  /** Writes one field of one row. See updateFields. */
  async updateField(
    table: TableSchema,
    record: SheetRecord,
    key: string,
    value: CellValue,
  ): Promise<void> {
    await this.updateFields(table, record, { [key]: value });
  }

  /**
   * Writes several fields of one row in a single request. Before writing it:
   * 1. validates every value against the schema (no formula columns, valid enums),
   * 2. re-reads the header row and finds columns by header text,
   * 3. confirms the row still holds the same record (the table's identity columns),
   * 4. if `expected` is given, confirms each changed field still holds the value the
   *    user saw, so two people editing at once can't silently overwrite each other.
   */
  async updateFields(
    table: TableSchema,
    record: SheetRecord,
    changes: Record<string, CellValue>,
    expected?: Record<string, CellValue>,
  ): Promise<void> {
    const keys = Object.keys(changes);
    if (keys.length === 0) return;
    for (const key of keys) {
      const invalid = validateValue(getColumn(table, key), changes[key]);
      if (invalid) throw new Error(invalid);
    }

    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const [header = []] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ${table.headerRow}`);
    const columns = resolveColumns(table, header);

    const n = record.rowNumber;
    const [row = []] = await this.transport.getValues(id, `${tab}!A${n}:ZZ${n}`);
    const identity = Object.fromEntries(table.identity.map((k) => [k, record.values[k]]));
    if (!identityMatches(table, columns, row, identity)) {
      throw new RowMovedError(table, n, identity);
    }

    if (expected) {
      const conflicts = keys.filter((key) => {
        if (!(key in expected)) return false;
        const current = parseCell(getColumn(table, key), row[columns.get(key)!]);
        return !sameValue(current, expected[key]);
      });
      if (conflicts.length) throw new ConflictError(table, conflicts.map((k) => getColumn(table, k).header));
    }

    await this.transport.batchUpdateValues(
      id,
      keys.map((key) => ({
        range: `${tab}!${columnLetter(columns.get(key)! + 1)}${n}`,
        values: [[changes[key]]],
      })),
    );
  }
}

let db: SheetsDb | undefined;
/** Shared instance for server code. */
export function getDb(): SheetsDb {
  db ??= new SheetsDb();
  return db;
}
