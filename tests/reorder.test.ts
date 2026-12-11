import { describe, expect, it } from "vitest";
import { planReorder, roundUp, incomingBySku } from "@/lib/reorder";
import { buildPoLines, nextPoNumber } from "@/lib/po";

const S = { cycleDays: 30, safetyDays: 15, roundTo: 25 };

describe("reorder", () => {
  it("suggests enough to cover lead time + cycle + safety, minus stock and incoming, in whole cases", () => {
    // 90 sold in 90 days = 1/day; cover = 45 + 30 + 15 = 90 days -> need 90 - 20 - 10 = 60 -> 2 cases of 50 = 100
    const [row] = planReorder(
      [{ sku: "1001", usAvailable: 20, nlAvailable: 500, usSales90: 90, nlSales90: 90, status: "Active" }],
      [{ sku: "1001", name: "Cam", primaryVendor: "Acme", leadTimeDays: 45, caseQty: 50, status: "Active" }],
      [{ sku: "1001", status: "Ordered", usQty: 10 }, { sku: "1001", status: "Closed", usQty: 999 }],
      S,
    );
    expect(row.us).toMatchObject({ available: 20, incoming: 10, suggested: 100, daysOfStock: 30 });
    expect(row.nl.suggested).toBe(0);
    expect(row.vendor).toBe("Acme");
  });

  it("rounds to the default step without a case qty and skips inactive products", () => {
    const rows = planReorder(
      [
        { sku: "A", usAvailable: 0, usSales90: 9, status: "Active" },
        { sku: "B", usAvailable: 0, usSales90: 900, status: "Archived" },
        { sku: "C", usAvailable: 0, usSales90: 900, status: "Active" },
      ],
      [{ sku: "C", status: "Discontinued" }],
      [],
      S,
    );
    expect(rows.map((r) => r.sku)).toEqual(["A"]);
    expect(rows[0].us.suggested).toBe(25); // 0.1/day * 45 days = 5 -> 25
  });

  it("counts office qty as US incoming", () => {
    expect(incomingBySku([{ sku: "A", status: "Draft", usQty: 1, officeQty: 2, nlQty: 3 }]).get("A")).toEqual({ us: 3, nl: 3 });
  });

  it("rounds up", () => {
    expect([roundUp(0, 10), roundUp(-5, 10), roundUp(1, 10), roundUp(10, 10), roundUp(3, 0)]).toEqual([0, 0, 10, 10, 3]);
  });
});

describe("new PO lines", () => {
  it("numbers the next PO after the highest numeric one", () => {
    expect(nextPoNumber(["82", 83, "88-OLD", null])).toBe("84");
    expect(nextPoNumber([])).toBe("1");
  });

  it("copies product data and estimates shipping per unit", () => {
    const ids = new Set(["84-1001"]);
    const lines = buildPoLines({
      poNumber: "84",
      vendor: "Acme",
      items: [{ sku: "1001", usQty: 100, nlQty: 50, officeQty: 0 }, { sku: "1002", usQty: 0, nlQty: 0, officeQty: 0 }],
      products: [{ sku: "1001", name: "Cam", unitCost: 1.2, shippingCostEstimate: 0.1, caseQty: 50, leadTimeDays: 45, unitBarcode: "123" }],
      existingLineIds: ids,
      today: "2026-12-11",
      email: "a@avantclimbing.com",
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ lineId: "84-1001-2", status: "Draft", unitCost: 1.2, shippingCost: 15, nlQty: 50, officeQty: null, updatedBy: "a@avantclimbing.com" });
  });

  it("refuses unknown SKUs", () => {
    expect(() =>
      buildPoLines({ poNumber: "1", vendor: "x", items: [{ sku: "nope", usQty: 1, nlQty: 0, officeQty: 0 }], products: [], existingLineIds: new Set(), today: "2026-12-11", email: "a" }),
    ).toThrow(/isn't in Products/);
  });
});
