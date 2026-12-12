import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { vendors } from "@/schema/db";
import { webUrl } from "@/components/ExternalLink";
import { barcodeSvg, classifyUnitBarcode, originText } from "@/lib/labels";
import { FakeSheet } from "./fake-sheet";
import type { CellValue } from "@/schema/types";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

describe("columns added later", () => {
  it("adds a missing addedLater header at the end of an existing DB tab, then reads normally", async () => {
    const old = vendors.columns.filter((c) => !c.addedLater).map((c) => c.header);
    const sheet = new FakeSheet({ Vendors: [[...old], old.map((h) => (h === "Vendor Name" ? "Acme" : ""))] });
    const db = new SheetsDb(sheet);
    const rows = await db.readTable(vendors);
    expect(rows[0].values).toMatchObject({ name: "Acme", website: null });
    const [header] = await sheet.getValues("db", "'Vendors'!A1:ZZ1");
    expect(header).toEqual([...old, ...vendors.columns.filter((c) => c.addedLater).map((c) => c.header)]);
  });

  it("widens a tab whose grid ends at its last header before adding the column", async () => {
    const old = vendors.columns.filter((c) => !c.addedLater).map((c) => c.header);
    const sheet = new FakeSheet({ Vendors: [[...old]] });
    sheet.columnCounts.Vendors = old.length;
    const db = new SheetsDb(sheet);
    await db.readTable(vendors);
    const [header] = await sheet.getValues("db", "'Vendors'!A1:ZZ1");
    expect(header).toEqual([...old, ...vendors.columns.filter((c) => c.addedLater).map((c) => c.header)]);
    expect(sheet.columnCounts.Vendors).toBe(vendors.columns.length);
  });

  it("still refuses a tab with a missing column that wasn't added later", async () => {
    const broken = vendors.columns.filter((c) => c.key !== "email").map((c) => c.header);
    const db = new SheetsDb(new FakeSheet({ Vendors: [broken] }));
    await expect(db.readTable(vendors)).rejects.toThrow(/Email/);
  });
});

describe("small UI helpers", () => {
  it("makes outside links only from web addresses", () => {
    expect(webUrl("northwind.en.alibaba.com")).toBe("https://northwind.en.alibaba.com/");
    expect(webUrl("https://shop.example.com/x")).toBe("https://shop.example.com/x");
    expect(webUrl("javascript:alert(1)")).toBeNull();
    expect(webUrl("ask Lily")).toBeNull();
    expect(webUrl("")).toBeNull();
  });

  it("writes origin from a code or a country name", () => {
    expect(originText("VN")).toBe("Made in Vietnam");
    expect(originText("Vietnam")).toBe("Made in Vietnam");
    expect(originText("")).toBe("Made in China");
    expect(originText("portugal")).toBe("Made in Portugal");
  });

  it("stretches Code 128 to its box but keeps GTIN proportions", () => {
    expect(barcodeSvg({ code: "AV1002", bcid: "code128", isGtin: false })).toContain('preserveAspectRatio="none"');
    expect(barcodeSvg(classifyUnitBarcode("198168000045"))).not.toContain("preserveAspectRatio");
  });
});

describe("label PDFs", () => {
  it("names files like the old Label Generator script", async () => {
    const { labelFileName, cleanFileName } = await import("@/lib/label-pdf");
    const l = { sku: "1001", name: 'Quick-Fire Cam Release (3 Pack)', code: "C-1001-50" };
    expect(labelFileName("case", l)).toBe("1001_Case Label_Quick-Fire Cam Release (3 Pack) C-1001-50.pdf");
    expect(labelFileName("unit", { ...l, code: "1981 6800 0045" })).toBe("1001_No Origin_Quick-Fire Cam Release (3 Pack) 198168000045.pdf");
    expect(labelFileName("unit-origin", { ...l, code: "AV1" })).toBe("1001_With Origin_Quick-Fire Cam Release (3 Pack) AV1.pdf");
    expect(cleanFileName("*SPARE* - Cam / Lever")).toBe("Cam  Lever");
  });

  it("makes one PDF per label, zipped when there are several", async () => {
    const { labelDownload } = await import("@/lib/label-pdf");
    const { buildLabels } = await import("@/lib/labels");
    const { labels } = buildLabels("unit-origin", [
      { sku: "1001", name: "Cam", unitBarcode: "198168000045", countryOfOrigin: "CN" },
      { sku: "1002", name: "Cinch", unitBarcode: "AV1002" },
    ]);
    const one = await labelDownload("unit-origin", labels.slice(0, 1), "2026-12-10");
    expect(one.contentType).toBe("application/pdf");
    expect(Buffer.from(one.body).subarray(0, 5).toString()).toBe("%PDF-");
    const many = await labelDownload("unit-origin", labels, "2026-12-10");
    expect(many.fileName).toBe("Avant Unit Barcodes With Origin 2026-12-10.zip");
    const { unzipSync } = await import("fflate");
    expect(Object.keys(unzipSync(many.body)).sort()).toEqual(["1001_With Origin_Cam 198168000045.pdf", "1002_With Origin_Cinch AV1002.pdf"]);
  });
});

describe("bulk edit", () => {
  it("writes many rows in one request, logs each change, and skips rows already set", async () => {
    const { products, changeLog } = await import("@/schema/db");
    const { saveRecords } = await import("@/lib/records");
    const header = products.columns.map((c) => c.header);
    const row = (v: Record<string, CellValue>) => products.columns.map((c) => v[c.key] ?? "");
    const sheet = new FakeSheet({
      Products: [header, row({ sku: "1001", name: "A", status: "Active", leadTimeDays: 45 }), row({ sku: "1002", name: "B", status: "Active", leadTimeDays: 60 }), row({ sku: "1003", name: "C", status: "Active", leadTimeDays: 60 })],
      "Change Log": [changeLog.columns.map((c) => c.header)],
    });
    let writes = 0;
    const batch = sheet.batchUpdateValues.bind(sheet);
    sheet.batchUpdateValues = (id: string, data: Parameters<typeof batch>[1]) => {
      writes++;
      return batch(id, data);
    };
    const db = new SheetsDb(sheet);
    const rows = await db.readTable(products);
    const { changed } = await saveRecords(db, "a@avantclimbing.com", products, rows, { leadTimeDays: 60 });
    expect(changed).toBe(1);
    expect(writes).toBe(1);
    expect((await db.readTable(products)).map((r) => r.values.leadTimeDays)).toEqual([60, 60, 60]);
    const log = await db.readTable(changeLog);
    expect(log.map((r) => [r.values.recordId, r.values.oldValue, r.values.newValue])).toEqual([["1001", "45", "60"]]);
  });

  it("writes nothing if a row moved", async () => {
    const { products } = await import("@/schema/db");
    const header = products.columns.map((c) => c.header);
    const row = (v: Record<string, CellValue>) => products.columns.map((c) => v[c.key] ?? "");
    const db = new SheetsDb(new FakeSheet({ Products: [header, row({ sku: "1001", name: "A", status: "Active" })] }));
    await expect(db.updateRows(products, [{ record: { rowNumber: 2, values: { sku: "9999" } }, changes: { leadTimeDays: 1 } }])).rejects.toThrow();
  });
});

describe("COGS check", () => {
  it("warns when COGS isn't unit cost + shipping estimate", async () => {
    const { cogsMismatch } = await import("@/lib/cogs-check");
    expect(cogsMismatch({ cogs: 1.27, unitCost: 1.15, shippingCostEstimate: 0.12 })).toBeNull();
    expect(cogsMismatch({ cogs: 1.15, unitCost: 1.15 })).toBeNull();
    expect(cogsMismatch({ cogs: 10, unitCost: 9.4, shippingCostEstimate: 0.5 })).toContain("$9.90");
    expect(cogsMismatch({ cogs: null, unitCost: 1 })).toBeNull();
  });
});

import { customerTagQuery } from "@/lib/shopify";
describe("wholesale customer tags", () => {
  it("matches any of several comma-separated tags", () => {
    expect(customerTagQuery("wholesale, wholesale-DDP")).toBe("tag:'wholesale' OR tag:'wholesale-DDP'");
    expect(customerTagQuery("wholesale")).toBe("tag:'wholesale'");
    expect(customerTagQuery(" , ")).toBeNull();
  });
});
