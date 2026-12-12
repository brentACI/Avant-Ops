import { describe, it, expect } from "vitest";
import { findProductDataGaps } from "@/lib/product-data-gaps";
import type { CellValue } from "@/schema/types";

describe("findProductDataGaps", () => {
  it("lists only Active products missing vendor, cost, barcode or case qty", () => {
    const rows: Record<string, CellValue>[] = [
      { sku: "1001", name: "Full", status: "Active", primaryVendor: "V", unitCost: 2, unitBarcode: "123", caseQty: 50 },
      { sku: "1002", name: "No vendor", status: "Active", primaryVendor: "", unitCost: 2, unitBarcode: "123", caseQty: null },
      { sku: "INSERT-1", name: "Insert", status: "Internal" },
      { sku: "1003", name: "Idea", status: "Concept" },
      { sku: "1004", name: "Soon", status: "Draft" },
    ];
    expect(findProductDataGaps(rows)).toEqual([{ sku: "1002", name: "No vendor", missing: ["vendor", "case qty"] }]);
  });
});
