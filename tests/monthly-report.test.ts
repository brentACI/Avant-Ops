import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { monthlyReports, products } from "@/schema/db";
import {
  buildMonthlyReport,
  categoryOf,
  change,
  lastMonth,
  monthRange,
  monthlyEmailHtml,
  parseCategories,
  parseTakeaways,
  readMonthlyReports,
  shiftMonth,
  summarizeMonth,
  takeawaysPrompt,
  trailingYear,
  type OrderTotal,
} from "@/lib/monthly-report";
import type { ShopifyClient, ShopifyOrder } from "@/lib/shopify";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const TZ = "America/Los_Angeles";
const W = "gid://shopify/Customer/wholesale";

function order(createdAt: string, customer: string | null, country: string, lines: [string, string, number, number][]): ShopifyOrder {
  const total = lines.reduce((s, l) => s + l[3], 0);
  return {
    createdAt,
    totalPriceSet: { shopMoney: { amount: total.toFixed(2) } },
    customer: customer ? { id: customer } : null,
    shippingAddress: { countryCodeV2: country },
    lineItems: { nodes: lines.map(([sku, title, qty, amount]) => ({ name: title, quantity: qty, discountedTotalSet: { shopMoney: { amount: amount.toFixed(2) } }, variant: { sku, product: { title } } })) },
  };
}
const totalOf = (o: ShopifyOrder): OrderTotal => ({ createdAt: o.createdAt, customer: o.customer, shippingAddress: o.shippingAddress, subtotalPriceSet: o.totalPriceSet });

const NOV = [
  order("2026-11-02T18:00:00Z", null, "US", [["1004", "LRS Chest Harness", 2, 120], ["1001", "Quick-Fire Cam Release", 1, 15]]),
  order("2026-11-10T18:00:00Z", null, "DE", [["1016", "Rip Strip Rope Protector", 3, 75]]),
  order("2026-11-12T18:00:00Z", W, "US", [["1002", "Soft-Cinch", 100, 650]]),
  order("2026-11-20T18:00:00Z", null, "CA", [["1004", "LRS Chest Harness", 1, 60]]),
  // 10 PM Pacific on Oct 31 = Nov 1 in UTC: belongs to October.
  order("2026-11-01T05:00:00Z", null, "US", [["1004", "LRS Chest Harness", 1, 60]]),
];

describe("monthly report", () => {
  it("does month math", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-11", 14)).toBe("2028-01");
    expect(monthRange("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(lastMonth(new Date("2027-01-01T07:30:00Z"), TZ)).toBe("2026-11"); // still Dec 31 in California
    expect(change(110, 100)).toBe("+10%");
    expect(change(90, 0)).toBe("–");
  });

  it("maps products to categories by title words or SKU prefix", () => {
    const rules = parseCategories("TRS = trs, top rope; LRS = lrs, 1016 ; Broken; Multipitch = multipitch");
    expect(rules.map((r) => r.name)).toEqual(["TRS", "LRS", "Multipitch"]);
    expect(categoryOf("LRS Chest Harness", "1004", rules)).toBe("LRS");
    expect(categoryOf("Rip Strip Rope Protector", "1016-RED", rules)).toBe("LRS");
    expect(categoryOf("Top Rope Solo Kit", "1013", rules)).toBe("TRS");
    expect(categoryOf("Constructive Gear", "2000", rules)).toBe("Other"); // "trs" inside a word doesn't count
  });

  it("splits retail and wholesale, and counts both in products, regions and categories", () => {
    const s = summarizeMonth({
      month: "2026-11",
      totals: NOV.map(totalOf),
      orders: NOV,
      wholesaleIds: new Set([W]),
      cogsBySku: new Map([["1004", 20], ["1016", 5]]),
      categories: parseCategories("LRS = lrs"),
      tz: TZ,
    });
    expect(s.retail).toEqual({ sales: 270, orders: 3 });
    expect(s.wholesale).toEqual({ sales: 650, orders: 1 });
    expect(s.total).toEqual({ sales: 920, orders: 4, units: 107, gp: 845 });
    expect(s.regions.us).toEqual({ sales: 785, orders: 2 });
    expect(s.regions.eu).toEqual({ sales: 75, orders: 1 });
    expect(s.regions.other).toEqual({ sales: 60, orders: 1 });
    const lrs = s.products.find((p) => p.name === "LRS Chest Harness")!;
    expect(lrs).toMatchObject({ units: 3, sales: 180, cogs: 60, gp: 120, usUnits: 2, otherUnits: 1, category: "LRS" });
    expect(lrs.gpShare).toBeCloseTo(120 / 845);
    expect(s.products[0]).toMatchObject({ name: "Soft-Cinch", units: 100, sales: 650 });
    expect(s.products.find((p) => p.name === "Quick-Fire Cam Release")!.missingCogs).toBe(true);
    expect(s.categories.find((c) => c.name === "LRS")).toMatchObject({ gp: 120, units: 3 });
  });

  it("lines up 12 months against last year", () => {
    const sales = new Map([["2026-11", 270], ["2025-11", 200], ["2026-10", 100]]);
    const rows = trailingYear("2026-11", sales, "2025-12");
    expect(rows).toHaveLength(12);
    expect(rows[0].month).toBe("2025-12");
    expect(rows.at(-1)).toEqual({ month: "2026-11", sales: 270, lastYear: null }); // 2025-11 is before the data
    expect(trailingYear("2026-11", sales, "2024-12").at(-1)!.lastYear).toBe(200);
  });

  it("builds a draft from Shopify, reuses saved months, and refuses a final one", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([products]);
    await db.appendRows(products, [{ sku: "1004", name: "LRS Chest Harness", status: "Active", cogs: 20 }]);
    const ranges: string[] = [];
    const shopify: ShopifyClient = {
      graphql: async <T,>(query: string, variables?: Record<string, unknown>) => {
        const q = String(variables?.query ?? "");
        const [, from, to] = q.match(/created_at:>=(\S+) created_at:<=(\S+)/)!;
        const inRange = NOV.filter((o) => o.createdAt.slice(0, 10) >= from && o.createdAt.slice(0, 10) <= to);
        if (query.includes("subtotalPriceSet")) ranges.push(q);
        const nodes = query.includes("subtotalPriceSet") ? inRange.map(totalOf) : inRange;
        return { orders: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } as T;
      },
    };
    const data = await buildMonthlyReport({ db, shopify, month: "2026-11", wholesaleIds: new Set([W]), categories: "LRS = lrs", tz: TZ, now: new Date("2026-12-02T12:00:00Z") });
    expect(data.retail.sales).toBe(270);
    expect(data.byMonth.at(-2)).toEqual({ month: "2026-10", sales: 60, lastYear: 0 });
    expect(data.wholesaleByMonth.at(-1)).toEqual({ month: "2026-11", sales: 650, lastYear: 0 });
    expect(ranges[0]).toContain("created_at:>=2024-11-30"); // 24 months back, a day of slack
    let saved = await readMonthlyReports(db);
    expect(saved[0]).toMatchObject({ month: "2026-11", status: "Draft" });

    // December reuses November's saved totals: only reads from the first month it doesn't know.
    await buildMonthlyReport({ db, shopify, month: "2026-12", wholesaleIds: new Set([W]), categories: "", tz: TZ });
    expect(ranges[1]).toContain("created_at:>=2026-11-30");
    ranges.length = 0;
    await db.updateFields(monthlyReports, saved[0].record, { status: "Final" });
    await expect(buildMonthlyReport({ db, shopify, month: "2026-11", wholesaleIds: new Set(), categories: "", tz: TZ })).rejects.toThrow(/final/);
    saved = await readMonthlyReports(db);
    expect(saved.map((r) => r.month)).toEqual(["2026-12", "2026-11"]);
  });

  it("parses Claude's takeaways and writes a safe email", () => {
    expect(parseTakeaways({ takeaways: ["- EU grew — a lot", "US flat"] })).toBe("- EU grew, a lot\n- US flat");
    expect(() => parseTakeaways({})).toThrow();
    const s = summarizeMonth({ month: "2026-11", totals: NOV.map(totalOf), orders: NOV, wholesaleIds: new Set([W]), cogsBySku: new Map(), categories: [], tz: TZ });
    const data = { ...s, byMonth: trailingYear("2026-11", new Map([["2026-11", 270]]), "2024-12"), wholesaleByMonth: trailingYear("2026-11", new Map([["2026-11", 650]]), "2024-12"), generatedAt: "" };
    expect(takeawaysPrompt(data)).toMatch(/^MONTHLY REPORT for November 2026/);
    const html = monthlyEmailHtml(data, "- <b>Big</b> month", "https://hq.example");
    expect(html).toContain("&lt;b&gt;Big&lt;/b&gt; month");
    expect(html).toContain("/finance/monthly-report?month=2026-11");
  });
});
