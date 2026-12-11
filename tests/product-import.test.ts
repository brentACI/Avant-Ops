import { describe, expect, it } from "vitest";
import { parseProductData, planProductData } from "@/lib/product-import";
import type { SheetRecord } from "@/schema/types";

describe("product customs & dimensions import", () => {
  it("fills blanks only, reports differences and unknown SKUs", () => {
    const rows = parseProductData([
      { sku: "1016", hsCode: "9506.99", weightLbs: 0.265, lengthIn: 10, countryOfOrigin: "China" },
      { sku: "9999", hsCode: "1" },
      { sku: "", hsCode: "x" },
    ]);
    const products = [{ values: { sku: "1016", hsCode: "", weightLbs: 0.3, lengthIn: 10, countryOfOrigin: "china" } }] as unknown as SheetRecord[];
    const plan = planProductData(rows, products);
    expect(plan.edits.map((e) => e.changes)).toEqual([{ hsCode: "9506.99" }]);
    expect(plan.differs).toEqual(["1016 weightLbs: app 0.3, file 0.265"]);
    expect(plan.unknown).toEqual(["9999"]);
  });
});
