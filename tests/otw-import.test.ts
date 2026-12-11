import { describe, expect, it } from "vitest";
import { countryCode, parseCsv, planOtwFill, readOtwFile } from "@/lib/otw-import";
import type { SheetRecord } from "@/schema/types";

const csv = `Name,SKU,Customs Description,Weight,Height,Width,Length,Country Of Manufacture,Tariff Code
"Shirt, S",SHRT-S,"Logo shirt, cotton",0.3,0.5,8,12,Guatemala,6109.90.10
Brush,1026,Metal brush,0.069,1.5,1.5,6,CN,9506.99
Ghost,9999,x,1,1,1,1,CN,1
`;
const rec = (rowNumber: number, values: Record<string, string | number | null>): SheetRecord => ({ rowNumber, values });

describe("OTW import", () => {
  it("parses quoted CSV", () => {
    expect(parseCsv('a,"b, c","d ""q"""\r\n1,2,3')).toEqual([["a", "b, c", 'd "q"'], ["1", "2", "3"]]);
  });
  it("maps country names to codes", () => {
    expect(countryCode("China")).toBe("CN");
    expect(countryCode("us")).toBe("US");
  });
  it("fills blanks, flags differences, reports unknown SKUs", () => {
    const rows = readOtwFile(csv, "f.csv");
    const plan = planOtwFill(rows, [
      rec(2, { sku: "SHRT-S", name: "Shirt S", countryOfOrigin: null, hsCode: null, weightLbs: null }),
      rec(3, { sku: "1026", name: "Brush", countryOfOrigin: "CN", hsCode: "9506.99", customsDescription: "Metal brush", weightLbs: 0.069, heightIn: 1.5, widthIn: 1.5, lengthIn: 7 }),
    ]);
    expect(plan.unknownSkus).toEqual(["9999"]);
    const shirt = plan.items.find((i) => i.sku === "SHRT-S")!;
    expect(shirt.fills).toMatchObject({ countryOfOrigin: "GT", hsCode: "6109.90.10", customsDescription: "Logo shirt, cotton", weightLbs: 0.3 });
    const brush = plan.items.find((i) => i.sku === "1026")!;
    expect(brush.fills).toEqual({});
    expect(brush.conflicts).toEqual({ lengthIn: { current: 7, file: 6 } });
  });
  it("lets a newer file override an older one without blanking", () => {
    const a = readOtwFile("SKU,Weight,Height\nX,1,2\n", "old");
    const b = readOtwFile("SKU,Weight,Height\nX,3,\n", "new");
    const plan = planOtwFill([...a, ...b], [rec(2, { sku: "X", name: "X" })]);
    expect(plan.items[0].fills).toEqual({ weightLbs: 3, heightIn: 2 });
  });
});
