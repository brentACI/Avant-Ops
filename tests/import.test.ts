import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { writeImport } from "@/lib/legacy-import";
import { planImport } from "@/lib/migrate";
import { poLines } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const plan = planImport(
  {
    poLines: [{ rowNumber: 6, values: { poNumber: "83", sku: "1", status: "Draft", dateCreated: "2026-11-01", usQty: 1, unitCost: 2, lineSubtotal: 2, totalLandedCost: 3, orderQty: 1 } }],
    products: [{ rowNumber: 3, values: { sku: "1", name: "Hold", status: "Active" } }],
    vendors: [],
    cogsHistory: [],
  },
  "2026-12-11",
);

describe("writeImport", () => {
  it("creates the tabs and imports into an empty DB", async () => {
    const sheet = new FakeSheet({ Sheet1: [] });
    const db = new SheetsDb(sheet);
    await writeImport(db, plan);
    const [line] = await db.readTable(poLines);
    expect(line.values).toMatchObject({ lineId: "83-1", shippingCost: 1, status: "Draft" });
  });

  it("refuses to run twice", async () => {
    const sheet = new FakeSheet({});
    const db = new SheetsDb(sheet);
    await writeImport(db, plan);
    await expect(writeImport(db, plan)).rejects.toThrow(/already has 1 rows/);
    expect(await db.readTable(poLines)).toHaveLength(1);
  });
});
