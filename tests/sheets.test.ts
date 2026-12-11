import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb, type SheetsTransport } from "@/lib/sheets";
import { poLines } from "@/schema/tables";
import { ConflictError, RowMovedError, SchemaMismatchError } from "@/lib/schema";
import type { CellValue } from "@/schema/types";

const HEADER = ["PO #", "Order Qty (Units)", "Total Landed Cost", "SKU", "Date Created", "Last Updated", "Status",
  "Vendor", "Product Name", "Product Barcode", "Case QTY", "Case ID Barcode", "US Warehouse Qty",
  "NL/EU Warehouse Qty", "US Design Office Qty", "Unit Cost", "Line Subtotal", "Total PO Shipping",
  "Lead Time (Days)", "Expected Arrival", "Shipping Method", "Notes"];

/** In-memory sheet: rows[0] is sheet row 1. */
class FakeSheet implements SheetsTransport {
  writes: { range: string; values: CellValue[][] }[] = [];
  constructor(public rows: CellValue[][]) {}
  async getValues(_id: string, range: string) {
    const m = range.match(/!A(\d+):ZZ(\d+)?$/)!;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : this.rows.length;
    return this.rows.slice(start - 1, end);
  }
  async updateValues(_id: string, range: string, values: CellValue[][]) {
    this.writes.push({ range, values });
  }
  async batchUpdateValues(_id: string, data: { range: string; values: CellValue[][] }[]) {
    this.writes.push(...data);
  }
}

function sheetWith(header: string[]) {
  const line = (po: number, sku: string, status: string) => {
    const r: CellValue[] = header.map(() => "");
    r[0] = po; r[3] = sku; r[6] = status;
    return r;
  };
  return new FakeSheet([["title"], [], [], [], header, line(83, "1028-RED", "Ordered"), line(82, "1016", "Draft")]);
}

beforeEach(() => {
  process.env.PO_TRACKER_SHEET_ID = "test-sheet";
});

describe("SheetsDb", () => {
  it("reads a table and writes one cell by header, not position", async () => {
    const sheet = sheetWith(HEADER);
    const db = new SheetsDb(sheet);
    const recs = await db.readTable(poLines);
    expect(recs.map((r) => r.values.sku)).toEqual(["1028-RED", "1016"]);

    await db.updateField(poLines, recs[1], "status", "Ordered");
    expect(sheet.writes).toEqual([{ range: "'Master PO Lines'!G7", values: [["Ordered"]] }]);
  });

  it("refuses to write when a row moved", async () => {
    const sheet = sheetWith(HEADER);
    const db = new SheetsDb(sheet);
    const recs = await db.readTable(poLines);
    sheet.rows.splice(5, 0, sheet.rows[6]); // a row inserted above, like Create Draft POs does
    await expect(db.updateField(poLines, recs[0], "status", "Closed")).rejects.toBeInstanceOf(RowMovedError);
    expect(sheet.writes).toHaveLength(0);
  });

  it("refuses to read or write when a header is broken", async () => {
    const broken = [...HEADER];
    broken[6] = "Last Updated";
    const db = new SheetsDb(sheetWith(broken));
    await expect(db.readTable(poLines)).rejects.toBeInstanceOf(SchemaMismatchError);
  });

  it("writes several fields in one request, by header", async () => {
    const sheet = sheetWith(HEADER);
    const db = new SheetsDb(sheet);
    const [line] = await db.readTable(poLines);
    await db.updateFields(poLines, line, { usQty: 600, notes: "Split shipment" }, { usQty: null, notes: null });
    expect(sheet.writes).toEqual([
      { range: "'Master PO Lines'!M6", values: [[600]] },
      { range: "'Master PO Lines'!V6", values: [["Split shipment"]] },
    ]);
  });

  it("refuses to overwrite a field someone else changed", async () => {
    const sheet = sheetWith(HEADER);
    const db = new SheetsDb(sheet);
    const [line] = await db.readTable(poLines);
    sheet.rows[5][6] = "Closed"; // someone closed the line in the sheet meanwhile
    await expect(
      db.updateFields(poLines, line, { status: "Canceled" }, { status: "Ordered" }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(sheet.writes).toHaveLength(0);
  });

  it("never writes formula columns", async () => {
    const sheet = sheetWith(HEADER);
    const db = new SheetsDb(sheet);
    const [line] = await db.readTable(poLines);
    await expect(db.updateFields(poLines, line, { orderQty: 5 })).rejects.toThrow(/calculated by the sheet/);
    expect(sheet.writes).toHaveLength(0);
  });
});
