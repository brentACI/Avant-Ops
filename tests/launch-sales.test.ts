import { describe, expect, it } from "vitest";
import { firstRealSales, isRealSale, isoDate, salesStart, unitsSince, type SaleOrder } from "@/lib/launch-sales";
import { atStockoutRisk, inventorySettings, planInventory } from "@/lib/inventory";

const now = new Date("2026-12-12T12:00:00Z");
const ago = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
const order = (createdAt: string, o: Partial<SaleOrder> = {}, lineTotal: number | null = 50, qty = 2): SaleOrder => ({
  createdAt,
  cancelledAt: null,
  total: 55,
  email: "climber@example.com",
  tags: [],
  lines: [{ sku: "NEW", quantity: qty, lineTotal, region: "us" }],
  ...o,
});

describe("real sales", () => {
  it("skips test, staff, sample, $0 and 100%-discounted orders", () => {
    const l = order(ago(1)).lines[0];
    expect(isRealSale(order(ago(1)), l, "brent@example.com")).toBe(true);
    expect(isRealSale(order(ago(1), { test: true }), l, "")).toBe(false);
    expect(isRealSale(order(ago(1), { tags: ["Staff order"] }), l, "")).toBe(false);
    expect(isRealSale(order(ago(1), { tags: ["TEST"] }), l, "")).toBe(false);
    expect(isRealSale(order(ago(1), { email: "Brent@Example.com" }), l, "brent@example.com")).toBe(false);
    expect(isRealSale(order(ago(1), { total: 0 }), l, "")).toBe(false);
    expect(isRealSale(order(ago(1), { cancelledAt: ago(0) }), l, "")).toBe(false);
    const free = order(ago(1), { total: 8 }, 0); // free product, paid shipping
    expect(isRealSale(free, free.lines[0], "")).toBe(false);
  });

  it("finds the first real sale per SKU, ignoring earlier promos", () => {
    const first = firstRealSales([order(ago(30), { total: 0 }, 0), order(ago(20)), order(ago(10))], "");
    expect(first.get("NEW")).toBe(ago(20));
  });
});

describe("sales start", () => {
  it("uses the later of the launch date and the first real sale", () => {
    expect(salesStart(now, "2026-11-22", ago(25), false)).toMatchObject({ start: "2026-11-22", days: 21 });
    expect(salesStart(now, "2026-11-01", ago(25), false)).toMatchObject({ start: ago(25).slice(0, 10), days: 25 });
  });

  it("without a launch date, a first real sale inside the window starts the clock unless it sold before", () => {
    expect(salesStart(now, "", ago(12), false)).toMatchObject({ days: 12 });
    expect(salesStart(now, "", ago(12), true)).toMatchObject({ start: "", days: 90 });
  });

  it("falls back to 90 days for old launches, 90+ days of sales, or no sales", () => {
    expect(salesStart(now, "2025-01-01", ago(5), false)).toMatchObject({ start: "", days: 90 });
    expect(salesStart(now, "", undefined, false)).toMatchObject({ start: "", days: 90 });
    expect(salesStart(now, "", ago(89.99), false).days).toBe(90);
  });

  it("is not started (0 days) when launched recently but no real sale yet, or launching ahead", () => {
    expect(salesStart(now, "2026-12-01", undefined, false)).toMatchObject({ start: "2026-12-01", days: 0 });
    expect(salesStart(now, "2027-01-15", ago(3), false)).toMatchObject({ start: "2027-01-15", days: 0 });
  });

  it("counts every shipped unit from the start, promos included", () => {
    const w = salesStart(now, "", ago(20), false);
    const u = unitsSince([order(ago(40), { total: 0 }, 0, 5), order(ago(20)), order(ago(5), { total: 0 }, 0, 1)], () => w.countFrom);
    expect(u.us.NEW).toBe(3);
  });

  it("reads sheet dates", () => {
    expect(isoDate("2026-12-01")).toBe("2026-12-01");
    expect(isoDate("12/1/2026")).toBe("2026-12-01");
    expect(isoDate(46357)).toBe("2026-12-01");
    expect(isoDate("")).toBe("");
  });
});

describe("inventory math for new products", () => {
  const S = inventorySettings({});
  const plan = (salesDays: number | undefined, sold: number) =>
    planInventory(
      [{ sku: "NEW", usAvailable: 10, usSales90: sold, status: "Active", salesDays: salesDays ?? null, salesStart: salesDays === undefined ? "" : "2026-11-22" }],
      [{ sku: "NEW", leadTimeDays: 30, status: "Active" }],
      [],
      [],
      S,
    )[0];

  it("divides by days since the start, not 90", () => {
    const r = plan(20, 40); // 2/day
    expect(r.us.daily).toBe(2);
    expect(r.us.daysOfInventory).toBe(5);
    expect(r.us.lowData).toBe(false);
    expect(r.us.suggested).toBeGreaterThan(0);
  });

  it("holds the suggestion and the stockout alert under 7 days", () => {
    const r = plan(4, 40);
    expect(r.us.lowData).toBe(true);
    expect(r.us.suggested).toBe(0);
    expect(r.us.heldSuggestion).toBeGreaterThan(0);
    expect(atStockoutRisk(r.us, 30, S)).toBe(false);
  });

  it("treats not-started products as low data with no sales rate", () => {
    const r = plan(0, 3);
    expect(r.us).toMatchObject({ lowData: true, daily: 0, daysOfInventory: 999, suggested: 0, heldSuggestion: 0 });
  });

  it("rows synced before this change use 90 days", () => {
    expect(plan(undefined, 90).us).toMatchObject({ daily: 1, salesDays: 90, lowData: false });
  });
});
