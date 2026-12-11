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
  RowMovedError,
  columnLetter,
  getColumn,
  identityMatches,
  resolveColumns,
  rowsToRecords,
  validateValue,
} from "./schema";

/** The two Sheets API calls the app needs. Swappable in tests. */
export interface SheetsTransport {
  getValues(spreadsheetId: string, range: string): Promise<CellValue[][]>;
  updateValues(spreadsheetId: string, range: string, values: CellValue[][]): Promise<void>;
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

  /**
   * Writes one field of one row. Before writing it re-checks the headers and
   * confirms the row still holds the same record (by the table's identity
   * columns), so it can never write into the wrong column or the wrong row.
   */
  async updateField(
    table: TableSchema,
    record: SheetRecord,
    key: string,
    value: CellValue,
  ): Promise<void> {
    const col = getColumn(table, key);
    const invalid = validateValue(col, value);
    if (invalid) throw new Error(invalid);

    const id = spreadsheetId(table.spreadsheet);
    const tab = quoteTab(table.tab);
    const [header = []] = await this.transport.getValues(id, `${tab}!A${table.headerRow}:ZZ${table.headerRow}`);
    const columns = resolveColumns(table, header);

    const n = record.rowNumber;
    const [row = []] = await this.transport.getValues(id, `${tab}!A${n}:ZZ${n}`);
    const expected = Object.fromEntries(table.identity.map((k) => [k, record.values[k]]));
    if (!identityMatches(table, columns, row, expected)) {
      throw new RowMovedError(table, n, expected);
    }

    const cell = `${tab}!${columnLetter(columns.get(key)! + 1)}${n}`;
    await this.transport.updateValues(id, cell, [[value]]);
  }
}

let db: SheetsDb | undefined;
/** Shared instance for server code. */
export function getDb(): SheetsDb {
  db ??= new SheetsDb();
  return db;
}
