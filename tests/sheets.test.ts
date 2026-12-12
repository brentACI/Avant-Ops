import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { poLines, DB_TABLES, changeLog } from "@/schema/db";
import { legacyPoLines } from "@/schema/legacy";
import { ConflictError, RowMovedError, SchemaMismatchError } from "@/lib/schema";
import type { CellValue } from "@/schema/types";
import { FakeSheet } from "./fake-sheet";

const HEADER = poLines.columns.map((c) => c.header);

function line(header: string[], values: Record<string, CellValue>): CellValue[] {
  return header.map((h) => {
    const col = poLines.columns.find((c) => c.header === h);
    return col ? (values[col.key] ?? "") : "";
  });
}

function dbWith(header: string[]) {
  return new FakeSheet({
    "PO Lines": [
      header,
      line(header, { lineId: "83-1028-RED", poNumber: "83", sku: "1028-RED", status: "Ordered", dateCreated: "2026-11-01" }),
      line(header, { lineId: "82-1016", poNumber: "82", sku: "1016", status: "Draft", dateCreated: "2026-11-02" }),
    ],
  });
}

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
  process.env.PO_TRACKER_SHEET_ID = "legacy";
});

describe("SheetsDb", () => {
  it("deletes a row only if it still holds the same record", async () => {
    const sheet = dbWith(HEADER);
    const db = new SheetsDb(sheet);
    const [first, second] = await db.readTable(poLines);
    const before = await db.deleteRecord(poLines, first);
    expect(before.lineId).toBe(first.values.lineId);
    expect((await db.readTable(poLines)).map((r) => r.values.lineId)).toEqual([second.values.lineId]);
    // The second record moved up a row: its old row number no longer holds it.
    await expect(db.deleteRecord(poLines, second)).rejects.toBeInstanceOf(RowMovedError);
    expect(sheet.deleted).toEqual([{ tab: "PO Lines", row: 2 }]);
  });

  it("reads a table and writes one cell by header, not position", async () => {
    const sheet = dbWith(HEADER);
    const db = new SheetsDb(sheet);
    const recs = await db.readTable(poLines);
    expect(recs.map((r) => r.values.lineId)).toEqual(["83-1028-RED", "82-1016"]);

    await db.updateField(poLines, recs[1], "status", "Ordered");
    expect(sheet.writes).toEqual([{ range: "'PO Lines'!D3", values: [["Ordered"]] }]);
  });

  it("finds columns by header even when they are reordered", async () => {
    const reordered = [...HEADER].reverse();
    const sheet = dbWith(reordered);
    const db = new SheetsDb(sheet);
    const [first] = await db.readTable(poLines);
    expect(first.values.sku).toBe("1028-RED");
    await db.updateField(poLines, first, "notes", "hi");
    expect(sheet.writes).toEqual([{ range: "'PO Lines'!L2", values: [["hi"]] }]); // notes: twelfth from the end
  });

  it("refuses to write when a row moved", async () => {
    const sheet = dbWith(HEADER);
    const db = new SheetsDb(sheet);
    const recs = await db.readTable(poLines);
    sheet.tabs["PO Lines"].splice(1, 0, sheet.tabs["PO Lines"][2]); // row inserted above
    await expect(db.updateField(poLines, recs[0], "status", "Closed")).rejects.toBeInstanceOf(RowMovedError);
    expect(sheet.writes).toHaveLength(0);
  });

  it("refuses to read when a header is broken", async () => {
    const broken = [...HEADER];
    broken[3] = "Last Updated";
    const db = new SheetsDb(dbWith(broken));
    await expect(db.readTable(poLines)).rejects.toBeInstanceOf(SchemaMismatchError);
  });

  it("writes several fields in one request and returns the old values", async () => {
    const sheet = dbWith(HEADER);
    const db = new SheetsDb(sheet);
    const [rec] = await db.readTable(poLines);
    const before = await db.updateFields(poLines, rec, { usQty: 600, notes: "Split" }, { usQty: null, notes: null });
    expect(before).toEqual({ usQty: null, notes: null });
    expect(sheet.writes).toEqual([
      { range: "'PO Lines'!J2", values: [[600]] },
      { range: "'PO Lines'!T2", values: [["Split"]] },
    ]);
  });

  it("refuses to overwrite a field someone else changed", async () => {
    const sheet = dbWith(HEADER);
    const db = new SheetsDb(sheet);
    const [rec] = await db.readTable(poLines);
    sheet.tabs["PO Lines"][1][3] = "Closed";
    await expect(db.updateFields(poLines, rec, { status: "Canceled" }, { status: "Ordered" })).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(sheet.writes).toHaveLength(0);
  });

  it("never writes read-only columns of the old sheets", async () => {
    const header = legacyPoLines.columns.map((c) => c.header);
    const row = header.map(() => "" as CellValue);
    row[0] = 83;
    row[3] = "1028-RED";
    const sheet = new FakeSheet({ "Master PO Lines": [["title"], [], [], [], header, row] });
    const db = new SheetsDb(sheet);
    const [rec] = await db.readTable(legacyPoLines);
    await expect(db.updateFields(legacyPoLines, rec, { orderQty: 5 })).rejects.toThrow(/calculated by the sheet/);
    expect(sheet.writes).toHaveLength(0);
  });

  it("creates missing tabs with headers and leaves existing ones alone", async () => {
    const sheet = dbWith(HEADER);
    const db = new SheetsDb(sheet);
    const log = await db.ensureTables(DB_TABLES);
    expect(Object.keys(sheet.tabs).sort()).toEqual(DB_TABLES.map((t) => t.tab).sort());
    expect(sheet.tabs["Change Log"][0]).toEqual(changeLog.columns.map((c) => c.header));
    expect(sheet.tabs["PO Lines"]).toHaveLength(3);
    expect(log).toContain('Created tab "Vendors"');
    expect(log.join()).not.toContain("PO Lines");
  });

  it("refuses to adopt an existing tab with the wrong headers", async () => {
    const sheet = new FakeSheet({ Settings: [["Name", "Value"]] });
    await expect(new SheetsDb(sheet).ensureTables(DB_TABLES)).rejects.toBeInstanceOf(SchemaMismatchError);
  });

  it("appends rows by header position and checks required fields", async () => {
    const reordered = [...HEADER].reverse();
    const sheet = dbWith(reordered);
    const db = new SheetsDb(sheet);
    await db.appendRows(poLines, [{ lineId: "84-1", poNumber: "84", sku: "1", status: "Draft", dateCreated: "2026-12-01" }]);
    const recs = await db.readTable(poLines);
    expect(recs[2].values).toMatchObject({ lineId: "84-1", status: "Draft", dateCreated: "2026-12-01" });
    await expect(db.appendRows(poLines, [{ lineId: "84-2", poNumber: "84" }])).rejects.toThrow(/SKU can't be empty/);
  });
});

describe("protectTables", () => {
  it("warns on every DB tab once and skips missing ones", async () => {
    const sheet = new FakeSheet({});
    const db = new SheetsDb(sheet);
    expect((await db.protectTables(DB_TABLES))[0]).toMatch(/doesn't exist yet/);
    await db.ensureTables(DB_TABLES);
    const first = await db.protectTables(DB_TABLES);
    expect(first.every((l) => l.startsWith("Added an edit warning"))).toBe(true);
    expect(sheet.protectedTabs.size).toBe(DB_TABLES.length);
    const again = await db.protectTables(DB_TABLES);
    expect(again.every((l) => l.endsWith("was already protected"))).toBe(true);
  });
});

describe("wholeTabProtected", () => {
  it("only counts protections without row or column bounds", async () => {
    const { wholeTabProtected } = await import("@/lib/sheets");
    expect(wholeTabProtected([{ range: { sheetId: 0 } }])).toBe(true);
    expect(wholeTabProtected([{ range: { sheetId: 0, startRowIndex: 0, endRowIndex: 1 } }])).toBe(false);
    expect(wholeTabProtected([])).toBe(false);
  });
});

describe("SheetsDb read cache and retries", () => {
  it("shares whole-table reads within cacheMs and clears them on a write", async () => {
    const sheet = dbWith(HEADER);
    let reads = 0;
    const getValues = sheet.getValues.bind(sheet);
    sheet.getValues = (id: string, range: string) => {
      reads++;
      return getValues(id, range);
    };
    const db = new SheetsDb(sheet, { cacheMs: 60_000 });
    const [a] = await Promise.all([db.readTable(poLines), db.readTable(poLines)]);
    await db.readTable(poLines);
    expect(reads).toBe(1);

    await db.updateField(poLines, a[1], "status", "Ordered"); // re-reads header and row fresh
    const after = await db.readTable(poLines);
    expect(after[1].values.status).toBe("Ordered");
  });

  it("doesn't cache without cacheMs (tests and one-off scripts)", async () => {
    const sheet = dbWith(HEADER);
    let reads = 0;
    const getValues = sheet.getValues.bind(sheet);
    sheet.getValues = (id: string, range: string) => {
      reads++;
      return getValues(id, range);
    };
    const db = new SheetsDb(sheet);
    await db.readTable(poLines);
    await db.readTable(poLines);
    expect(reads).toBe(2);
  });

  it("retries quota and server errors only", async () => {
    const { isRetryable, RETRY_DELAYS_MS } = await import("@/lib/sheets");
    expect([429, 500, 503].map(isRetryable)).toEqual([true, true, true]);
    expect([400, 403, 404, undefined].map(isRetryable)).toEqual([false, false, false, false]);
    expect(RETRY_DELAYS_MS.reduce((a, b) => a + b, 0)).toBeGreaterThan(60_000);
  });
});
