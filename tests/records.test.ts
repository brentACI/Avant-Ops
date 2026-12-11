import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { readSettings, saveRecord, setSetting, validateNew, createRecords } from "@/lib/records";
import { DB_TABLES, changeLog, cogsHistory, products, vendors } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

async function freshDb() {
  const sheet = new FakeSheet({});
  const db = new SheetsDb(sheet);
  await db.ensureTables(DB_TABLES);
  return { sheet, db };
}

describe("records", () => {
  it("logs a COGS change to COGS History and the Change Log", async () => {
    const { db } = await freshDb();
    await db.appendRows(products, [{ sku: "1001", name: "Cam", status: "Active", cogs: 1.5 }]);
    const [p] = await db.readTable(products);
    const warning = await saveRecord(db, "a@avantclimbing.com", products, p, { cogs: 1.75 }, { cogs: 1.5 });
    expect(warning).toBeNull();
    const [h] = await db.readTable(cogsHistory);
    expect(h.values).toMatchObject({ sku: "1001", productName: "Cam", previousCogs: 1.5, newCogs: 1.75, changedBy: "a@avantclimbing.com" });
    const log = await db.readTable(changeLog);
    expect(log.map((l) => [l.values.field, l.values.oldValue, l.values.newValue])).toEqual([["COGS (USD)", "1.5", "1.75"]]);
  });

  it("rejects a duplicate or incomplete new record", async () => {
    const { db } = await freshDb();
    await createRecords(db, "a@avantclimbing.com", vendors, [{ name: "Acme" }]);
    const existing = await db.readTable(vendors);
    expect(validateNew(vendors, { name: "acme" }, existing)).toEqual(["Vendors already has acme."]);
    expect(validateNew(products, { sku: "1" }, [])).toEqual(expect.arrayContaining(["Name can't be empty."]));
    expect((await db.readTable(changeLog))[0].values).toMatchObject({ table: "Vendors", recordId: "Acme", newValue: "(created)" });
  });

  it("adds a setting row the first time, then updates it", async () => {
    const { db } = await freshDb();
    let s = await readSettings(db);
    expect(s.values["reorder.cycleDays"]).toBe("30");
    await setSetting(db, "a@avantclimbing.com", "reorder.cycleDays", "21", "30", s.records);
    s = await readSettings(db);
    expect(s.values["reorder.cycleDays"]).toBe("21");
    await setSetting(db, "a@avantclimbing.com", "reorder.cycleDays", "28", "21", s.records);
    s = await readSettings(db);
    expect(s.records).toHaveLength(1);
    expect(s.values["reorder.cycleDays"]).toBe("28");
    await expect(setSetting(db, "a", "nope", "1", "", s.records)).rejects.toThrow(/Unknown setting/);
  });
});
