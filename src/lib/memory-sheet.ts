import type { SheetsTransport, TabProtection, ValueRange } from "./sheets";
import type { CellValue } from "@/schema/types";

/**
 * In-memory spreadsheet for tests and demo mode. Each tab is an array of rows; rows[0] is
 * sheet row 1. Supports exactly the range shapes SheetsDb uses.
 */
export class MemorySheet implements SheetsTransport {
  writes: ValueRange[] = [];
  appends: { tab: string; values: CellValue[][] }[] = [];
  constructor(public tabs: Record<string, CellValue[][]> = {}) {}

  private parse(range: string) {
    const m = range.match(/^'((?:[^']|'')+)'!([A-Z]+)(\d+)(?::[A-Z]+(\d+)?)?$/);
    if (!m) throw new Error(`FakeSheet can't parse range ${range}`);
    return { tab: m[1].replace(/''/g, "'"), col: m[2], start: Number(m[3]), end: m[4] ? Number(m[4]) : undefined };
  }
  private rows(tab: string) {
    if (!this.tabs[tab]) throw new Error(`Unable to parse range: no tab ${tab}`);
    return this.tabs[tab];
  }
  async getValues(_id: string, range: string) {
    const { tab, start, end } = this.parse(range);
    const rows = this.rows(tab);
    return rows.slice(start - 1, end ?? rows.length);
  }
  async batchUpdateValues(_id: string, data: ValueRange[]) {
    for (const d of data) {
      const { tab, col, start } = this.parse(d.range);
      const rows = this.rows(tab);
      const c = [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const max = this.columnCounts[tab];
      if (max !== undefined && c + Math.max(0, ...d.values.map((v) => v.length)) > max) {
        throw new Error(`Range (${tab}!${col}${start}) exceeds grid limits. Max columns: ${max}`);
      }
      d.values.forEach((vals, i) => {
        const r = (rows[start - 1 + i] ??= []);
        vals.forEach((v, j) => (r[c + j] = v));
      });
      this.writes.push(d);
    }
  }
  async appendValues(_id: string, range: string, values: CellValue[][]) {
    const { tab } = this.parse(range);
    this.rows(tab).push(...values);
    this.appends.push({ tab, values });
  }
  protectedTabs = new Set<string>();
  async getTabProtections(): Promise<TabProtection[]> {
    return Object.keys(this.tabs).map((title, i) => ({ title, sheetId: i, protectedWholeTab: this.protectedTabs.has(title) }));
  }
  async addEditWarnings(_id: string, sheetIds: number[]) {
    const titles = Object.keys(this.tabs);
    for (const i of sheetIds) this.protectedTabs.add(titles[i]);
  }
  deleted: { tab: string; row: number }[] = [];
  async deleteRow(_id: string, tab: string, rowNumber: number) {
    this.rows(tab).splice(rowNumber - 1, 1);
    this.deleted.push({ tab, row: rowNumber });
  }
  /** Optional grid widths per tab, like a real sheet's column count (writes past it fail). */
  columnCounts: Record<string, number> = {};
  async ensureColumns(_id: string, tab: string, count: number) {
    if (this.columnCounts[tab] !== undefined && this.columnCounts[tab] < count) this.columnCounts[tab] = count;
  }
  async getSheetTitles() {
    return Object.keys(this.tabs);
  }
  async addSheets(_id: string, titles: string[]) {
    for (const t of titles) this.tabs[t] = [];
  }
}
