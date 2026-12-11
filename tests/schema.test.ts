import { describe, expect, it } from "vitest";
import { legacyPoLines as poLines } from "@/schema/legacy";
import { poLines as dbPoLines } from "@/schema/db";
import {
  SchemaMismatchError,
  columnLetter,
  identityMatches,
  resolveColumns,
  rowsToRecords,
  validateValue,
  getColumn,
} from "@/lib/schema";

// The real Master PO Lines header row as of 2026-12-10.
const HEADER = [
  "PO #", "Order Qty (Units)", "Total Landed Cost", "SKU", "Date Created", "Last Updated", "Status",
  "Vendor", "Product Name", "Product Barcode", "Case QTY", "Case ID Barcode", "US Warehouse Qty",
  "NL/EU Warehouse Qty", "US Design Office Qty", "Unit Cost", "Line Subtotal", "Total PO Shipping",
  "Lead Time (Days)", "Expected Arrival", "Shipping Method", "Notes",
];

describe("resolveColumns", () => {
  it("maps every schema column on the real header row", () => {
    const cols = resolveColumns(poLines, HEADER);
    expect(cols.get("status")).toBe(6);
    expect(cols.get("sku")).toBe(3);
  });

  it("ignores column order and extra columns", () => {
    const shuffled = ["Helper", ...[...HEADER].reverse()];
    const cols = resolveColumns(poLines, shuffled);
    expect(shuffled[cols.get("status")!]).toBe("Status");
  });

  it("rejects the 2026-12-10 incident: Status renamed to a second 'Last Updated'", () => {
    const broken = [...HEADER];
    broken[6] = "Last Updated";
    try {
      resolveColumns(poLines, broken);
      throw new Error("should have thrown");
    } catch (e) {
      expect(e).toBeInstanceOf(SchemaMismatchError);
      const problems = (e as SchemaMismatchError).problems;
      expect(problems).toContainEqual({ key: "status", header: "Status", problem: "missing" });
      expect(problems).toContainEqual({
        key: "lastUpdated", header: "Last Updated", problem: "duplicate", columns: [6, 7],
      });
      expect((e as Error).message).toContain('No column named "Status"');
      expect((e as Error).message).toContain("columns F, G");
    }
  });

  it("trims whitespace around headers", () => {
    const padded = HEADER.map((h) => ` ${h} `);
    expect(() => resolveColumns(poLines, padded)).not.toThrow();
  });
});

describe("rowsToRecords", () => {
  const cols = resolveColumns(poLines, HEADER);
  const row = (po: string | number, sku: string, status: string) => {
    const r: (string | number)[] = HEADER.map(() => "");
    r[0] = po; r[3] = sku; r[6] = status; r[12] = "1,000"; r[15] = "$4.20";
    return r;
  };

  it("parses rows, numbers and row numbers, and skips blank rows", () => {
    const recs = rowsToRecords(poLines, cols, [row(83, "1028-RED", "Ordered"), [], row("88-OLD", "1024", "Closed")]);
    expect(recs).toHaveLength(2);
    expect(recs[0]).toMatchObject({ rowNumber: 6, values: { poNumber: "83", sku: "1028-RED", usQty: 1000, unitCost: 4.2 } });
    expect(recs[1].rowNumber).toBe(8);
  });

  it("checks identity before writes", () => {
    expect(identityMatches(poLines, cols, row(83, "1028-RED", "Ordered"), { poNumber: "83", sku: "1028-RED" })).toBe(true);
    expect(identityMatches(poLines, cols, row(84, "1028-RED", "Ordered"), { poNumber: "83", sku: "1028-RED" })).toBe(false);
  });
});

describe("validateValue", () => {
  it("blocks writes to formula columns", () => {
    expect(validateValue(getColumn(poLines, "orderQty"), 5)).toMatch(/calculated by the sheet/);
  });
  it("enforces status options", () => {
    expect(validateValue(getColumn(dbPoLines, "status"), "Ordered")).toBeNull();
    expect(validateValue(getColumn(dbPoLines, "status"), "Shipped")).toMatch(/must be one of/);
  });
});

it("columnLetter", () => {
  expect([1, 7, 26, 27, 52].map(columnLetter)).toEqual(["A", "G", "Z", "AA", "AZ"]);
});
