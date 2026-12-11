import { describe, expect, it } from "vitest";
import { abcTiers, ceilingTo, inventorySettings, openPoBySku, planInventory } from "@/lib/inventory";
import { buildPoLines, nextPoNumber } from "@/lib/po";

const S = inventorySettings({});

describe("inventory math (old Snapshot formulas)", () => {
  it("reproduces the old US row for 1014: 44 on hand, 52 sold, 45-day lead", () => {
    // Old sheet: K=44, I=76.15, J=76.15, H=31.15, G=0 (not due within 30 days), tier C
    const [row] = planInventory(
      [{ sku: "1014", usAvailable: 44, usSales90: 52, nlAvailable: 0, nlSales90: 0, status: "Active" }, { sku: "BIG", usSales90: 5000, status: "Active" }],
      [{ sku: "1014", leadTimeDays: 45, status: "Active" }],
      [],
      [],
      S,
    );
    expect(row.us.available).toBe(44);
    expect(row.us.daysOfInventory).toBeCloseTo(76.1538, 3);
    expect(row.us.daysToStockout).toBeCloseTo(76.1538, 3);
    expect(row.us.daysUntilOrder).toBeCloseTo(31.1538, 3);
    expect(row.us.tier).toBe("C");
    expect(row.us.suggested).toBe(0);
    expect(row.nl).toMatchObject({ daysOfInventory: 999, daysToStockout: 999, suggested: 0, tier: "C" });
  });

  it("suggests (lead + cycle + 15) × daily − available, rounded up to 25, once due", () => {
    // 90 sold → 1/day. A lone SKU holds 100% of sales, so the old formula tiers it C (cycle 180):
    // (120 + 180 + 15) × 1 − (20 + 10 − 5) = 290 → 300, by Sea
    const [row] = planInventory(
      [{ sku: "1016", usAvailable: 20, usSales90: 90, status: "Active" }],
      [{ sku: "1016", leadTimeDays: 120, status: "Active" }],
      [{ sku: "1016", status: "Ordered", usQty: 10 }, { sku: "1016", status: "Closed", usQty: 500 }],
      [{ sku: "1016", usPreBooks: 5 }],
      S,
    );
    expect(row.us).toMatchObject({ current: 20, openPo: 10, preBooks: 5, available: 25, tier: "C", suggested: 300, shipBy: "Sea" });
    expect(row.us.daysUntilOrder).toBe(25 - 120);
  });

  it("uses a per-SKU order multiple (like 1004-SP1 = 1) and ships by Air under 90 days", () => {
    const [row] = planInventory(
      [{ sku: "1004-SP1", usAvailable: 0, usSales90: 9, status: "Active" }],
      [{ sku: "1004-SP1", leadTimeDays: 30, status: "Active" }],
      [],
      [{ sku: "1004-SP1", orderMultiple: 1 }],
      S,
    );
    // (30 + 180 + 15) × 0.1 = 22.5 → 23
    expect(row.us).toMatchObject({ suggested: 23, shipBy: "Air" });
  });

  it("tiers like the old SUMIF: cumulative share ≤ 80% A, ≤ 95% B, else C", () => {
    // 500 → 50%, 300 → 80%, 100 → 90%, 60 → 96%, 40 → 100%
    expect(abcTiers([500, 300, 100, 60, 40, 0])).toEqual(["A", "A", "B", "C", "C", "C"]);
    expect(abcTiers([0, 0])).toEqual(["C", "C"]);
  });

  it("skips archived and discontinued SKUs", () => {
    const rows = planInventory(
      [{ sku: "A", status: "Active" }, { sku: "B", status: "Archived" }, { sku: "C", status: "Active" }],
      [{ sku: "C", status: "Discontinued" }],
      [],
      [],
      S,
    );
    expect(rows.map((r) => r.sku)).toEqual(["A"]);
  });

  it("counts only open PO lines, by warehouse", () => {
    expect(openPoBySku([{ sku: "A", status: "Draft", usQty: 1, officeQty: 2, nlQty: 3 }, { sku: "A", status: "Received", usQty: 9 }]).get("A")).toEqual({ us: 1, nl: 3 });
  });

  it("rounds up like Excel CEILING", () => {
    expect([ceilingTo(0, 25), ceilingTo(-5, 25), ceilingTo(1, 25), ceilingTo(25, 25), ceilingTo(25.0000000001, 25), ceilingTo(3, 0)]).toEqual([0, 0, 25, 25, 25, 3]);
  });
});

describe("new PO lines", () => {
  it("numbers the next PO after the highest numeric one", () => {
    expect(nextPoNumber(["82", 83, "88-OLD", null])).toBe("84");
    expect(nextPoNumber([])).toBe("1");
  });

  it("copies product data and estimates shipping per unit", () => {
    const lines = buildPoLines({
      poNumber: "84",
      vendor: "Acme",
      items: [{ sku: "1001", usQty: 100, nlQty: 50, officeQty: 0 }, { sku: "1002", usQty: 0, nlQty: 0, officeQty: 0 }],
      products: [{ sku: "1001", name: "Cam", unitCost: 1.2, shippingCostEstimate: 0.1, caseQty: 50, leadTimeDays: 45, unitBarcode: "123" }],
      existingLineIds: new Set(["84-1001"]),
      today: "2026-12-11",
      email: "a@avantclimbing.com",
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ lineId: "84-1001-2", status: "Draft", unitCost: 1.2, shippingCost: 15, nlQty: 50, officeQty: null });
  });
});

describe("home KPIs", () => {
  it("counts open and overdue POs, order needs, stockout risk and gaps", async () => {
    const { computeKpis } = await import("@/lib/kpis");
    const rows = planInventory(
      [{ sku: "1016", usAvailable: 10, usSales90: 90, status: "Active" }, { sku: "1001", usAvailable: 900, usSales90: 9, status: "Active" }],
      [{ sku: "1016", leadTimeDays: 120, cogs: 3, status: "Active" }, { sku: "1001", leadTimeDays: 45, cogs: 1, status: "Active", unitCost: 1, unitBarcode: "1", primaryVendor: "x", caseQty: 50 }],
      [],
      [],
      S,
    );
    const k = computeKpis(
      [
        { poNumber: "83", status: "Ordered", usQty: 10, unitCost: 2, shippingCost: 5, dateCreated: "2026-01-01", leadTimeDays: 30 },
        { poNumber: "84", status: "Draft", usQty: 5, unitCost: 1 },
        { poNumber: "80", status: "Closed", usQty: 99, unitCost: 1 },
      ],
      rows,
      [{ sku: "1016", status: "Active" }, { sku: "1001", status: "Active", unitCost: 1, unitBarcode: "1", primaryVendor: "x", caseQty: 50 }],
      "2026-12-11",
      { stockoutRiskDays: null },
    );
    expect(k).toMatchObject({ openPos: 2, openPoValue: 30, openPoUnits: 15, overduePos: ["83"], skusToOrder: 1, stockoutRisk: ["1016"], inventoryValue: 930, inventoryUnits: 910, sales90: 99, productGaps: 1 });
    // 1016 has 10 days of stock and a 120-day lead: flagged by lead time, and under a 45-day threshold, not under 7.
    expect(computeKpis([], rows, [], "2026-12-11", { stockoutRiskDays: 45 }).stockoutRisk).toEqual(["1016"]);
    expect(computeKpis([], rows, [], "2026-12-11", { stockoutRiskDays: 7 }).stockoutRisk).toEqual([]);
    // Units in transit count: an Ordered PO for 200 units (200 more days) clears 1016; a Draft PO doesn't.
    const withPo = (status: string) =>
      planInventory(
        [{ sku: "1016", usAvailable: 10, usSales90: 90, status: "Active" }],
        [{ sku: "1016", leadTimeDays: 120, status: "Active" }],
        [{ sku: "1016", poNumber: "90", status, usQty: 200 }],
        [],
        S,
      );
    expect(computeKpis([], withPo("Ordered"), [], "2026-12-11", { stockoutRiskDays: null }).stockoutRisk).toEqual([]);
    expect(computeKpis([], withPo("Draft"), [], "2026-12-11", { stockoutRiskDays: null }).stockoutRisk).toEqual(["1016"]);
  });
});
