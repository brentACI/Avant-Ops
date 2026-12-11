import { describe, expect, it } from "vitest";
import type { CellValue } from "@/schema/types";
import { buildLabels, classifyUnitBarcode, isValidGs1Mod10, originText, otwFileName, otwUploadRows, SHIPHERO_HEADERS, toCsv } from "@/lib/labels";

describe("labels", () => {
  it("checks GS1 check digits", () => {
    expect(isValidGs1Mod10("036000291452")).toBe(true);
    expect(isValidGs1Mod10("036000291453")).toBe(false);
    expect(isValidGs1Mod10("4006381333931")).toBe(true);
  });

  it("classifies unit barcodes like the old script", () => {
    expect(classifyUnitBarcode("0360 0029 1452")).toMatchObject({ code: "036000291452", bcid: "upca", isGtin: true });
    expect(classifyUnitBarcode("4006381333931").bcid).toBe("ean13");
    expect(classifyUnitBarcode("036000291453")).toMatchObject({ bcid: "code128", isGtin: false });
    expect(classifyUnitBarcode(" AV-1004-SP1 ")).toMatchObject({ code: "AV-1004-SP1", bcid: "code128" });
  });

  it("spells out the country of origin, defaulting to China", () => {
    expect(originText("tw")).toBe("Made in Taiwan");
    expect(originText("")).toBe("Made in China");
    expect(originText("DE")).toBe("Made in DE");
  });

  it("draws case and unit labels and skips products without a barcode", () => {
    const products: Record<string, CellValue>[] = [
      { sku: "1004", name: "LRS Chest Harness", caseQty: 25, caseIdBarcode: "C1004", unitBarcode: "036000291452", countryOfOrigin: "VN" },
      { sku: "1001", name: "Cam", caseIdBarcode: "N/A", unitBarcode: "" },
    ];
    const c = buildLabels("case", products);
    expect(c.labels).toHaveLength(1);
    expect(c.labels[0]).toMatchObject({ sku: "1004", code: "C1004", caseQty: "25", origin: "Made in Vietnam", symbology: "Code 128" });
    expect(c.labels[0].svg).toMatch(/^<svg/);
    expect(c.skipped).toEqual(["1001: no Case ID Barcode"]);
    const u = buildLabels("unit-origin", products);
    expect(u.labels[0]).toMatchObject({ symbology: "UPC-A", showCodeText: false, origin: "Made in Vietnam" });
    expect(u.skipped).toEqual(["1001: no Unit Barcode"]);
  });
});

describe("OTW upload", () => {
  const full: Record<string, CellValue> = {
    sku: "1004", name: '"LRS Chest Harness"', unitBarcode: "036000291452", countryOfOrigin: "", hsCode: "6307.90",
    cogs: 10, retailPrice: 59.95, customsDescription: "Climbing harness", weightLbs: 0.5, heightIn: 2, widthIn: 6, lengthIn: 8,
  };

  it("fills the ShipHero columns like the old script", () => {
    const { rows, warnings } = otwUploadRows([full]);
    expect(warnings).toEqual([]);
    const r = Object.fromEntries(SHIPHERO_HEADERS.map((h, i) => [h, rows[0][i]]));
    expect(r).toMatchObject({
      Name: "LRS Chest Harness", SKU: "1004", Barcode: "036000291452", Value: 10, "Customs Value": 59.95, Price: 59.95,
      "Country Of Manufacture": "CN", "Tariff Code": "6307.90", Weight: 0.5, Active: 1, "On Hand": "",
    });
  });

  it("warns about missing fields but keeps the row", () => {
    const { rows, warnings } = otwUploadRows([{ sku: "9", name: "New", cogs: 1 }]);
    expect(rows).toHaveLength(1);
    expect(warnings[0]).toMatch(/^9: missing Barcode, Retail Price, Customs Description/);
  });

  it("writes CSV that keeps leading zeros and quotes commas", () => {
    expect(toCsv([["a,b", "036000291452", 1]])).toBe('"a,b",036000291452,1\r\n');
    expect(otwFileName(["1", "2", "3", "4", "5", "6"])).toBe("shiphero_upload - 1, 2, 3, 4 +2 more.csv");
  });
});
