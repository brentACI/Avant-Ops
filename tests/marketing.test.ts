import { describe, expect, it } from "vitest";
import {
  currentEntryWeek,
  derive,
  isoWeek,
  linkIcon,
  rollingWeeks,
  isOverdue,
  mdWeeklyCost,
  monthlyBonus,
  parseMarketingImport,
  pendingWeeks,
  retailWeek,
  splitReach,
  summaryEmailHtml,
  weekMonth,
  weekStartOf,
} from "@/lib/marketing";
import type { MarketingOrder } from "@/lib/shopify";

const TZ = "America/Los_Angeles";

function order(id: string, createdAt: string, amount: number, customer: string | null, firstOrderId?: string): MarketingOrder {
  return {
    id,
    createdAt,
    totalPriceSet: { shopMoney: { amount: amount.toFixed(2) } },
    customer: customer ? { id: customer, orders: { nodes: [{ id: firstOrderId ?? "other" }] } } : null,
  };
}

describe("weeks", () => {
  it("finds Monday and last week", () => {
    expect(weekStartOf("2026-12-11")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-07")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-13")).toBe("2026-12-07");
    expect(currentEntryWeek("2026-12-11")).toBe("2026-11-30");
    expect(currentEntryWeek("2026-12-07")).toBe("2026-11-30");
  });

  it("numbers weeks like the sheet (ISO)", () => {
    expect(isoWeek("2024-12-30")).toEqual({ year: 2025, week: 1 });
    expect(isoWeek("2026-11-30")).toEqual({ year: 2026, week: 49 });
    expect(isoWeek("2025-12-29")).toEqual({ year: 2026, week: 1 });
    // ISO 8601: week 1 holds the year's first Thursday; some years have a week 53.
    expect(isoWeek("2020-12-28")).toEqual({ year: 2020, week: 53 });
    expect(isoWeek("2021-01-04")).toEqual({ year: 2021, week: 1 });
    expect(isoWeek("2026-12-07")).toEqual({ year: 2026, week: 50 });
    expect(isoWeek("2026-12-28")).toEqual({ year: 2026, week: 53 });
  });

  it("is due Wednesday 4 pm Pacific", () => {
    expect(isOverdue("2026-11-30", new Date("2026-12-09T23:59:00Z"), TZ)).toBe(false); // Wed 3:59 pm
    expect(isOverdue("2026-11-30", new Date("2026-12-10T00:00:00Z"), TZ)).toBe(true); // Wed 4:00 pm
    expect(isOverdue("2026-11-30", new Date("2026-12-08T18:00:00Z"), TZ)).toBe(false);
    expect(isOverdue("2026-11-30", new Date("2026-12-11T18:00:00Z"), TZ)).toBe(true);
  });

  it("puts a week in the month of its Thursday", () => {
    expect(weekMonth("2026-09-28")).toBe("2026-10"); // Thu Oct 1
    expect(weekMonth("2026-10-26")).toBe("2026-10"); // Thu Oct 29
    expect(weekMonth("2026-11-30")).toBe("2026-12");
  });
});

describe("retailWeek", () => {
  it("counts retail orders over $0 in the week, first-time customers, and AOV", () => {
    const orders = [
      order("o1", "2026-11-30T18:00:00Z", 100, "c1", "o1"), // first order
      order("o2", "2026-12-01T18:00:00Z", 50, "c2"), // repeat
      order("o3", "2026-12-02T18:00:00Z", 500, "w1", "o3"), // wholesale
      order("o4", "2026-12-03T18:00:00Z", 0, "c3", "o4"), // $0 replacement
      order("o5", "2026-12-07T07:30:00Z", 30, "c4", "o5"), // Sun Dec 6, 11:30 pm Pacific: still in the week
      order("o6", "2026-12-07T07:30:00Z", 10, null), // guest
      order("o7", "2026-12-07T07:30:00Z", 0, null),
      order("o8", "2026-12-08T09:00:00Z", 40, "c5", "o8"), // next week
    ];
    expect(retailWeek(orders, new Set(["w1"]), "2026-11-30", TZ)).toEqual({ retailSales: 190, retailOrders: 4, firstTimeCustomers: 2, aov: 47.5 });
    expect(retailWeek([], new Set(), "2026-11-30", TZ).aov).toBeNull();
  });
});

describe("costs", () => {
  it("MD cost = pay × multiplier ÷ 4", () => {
    expect(mdWeeklyCost({ "marketing.mdMonthly": "3450", "marketing.mdMultiplier": "1.1" })).toBe(948.75);
  });

  it("derives total, % of sales and CAC; a saved MD cost wins", () => {
    const row = { retailSales: 10000, firstTimeCustomers: 100, adSpend: 500, hardware: 50, talent: null, mdCost: 825 };
    expect(derive(row, 948.75)).toEqual({ mdCost: 825, totalCost: 1375, pctOfSales: 0.1375, cac: 13.75 });
    expect(derive({ ...row, mdCost: null }, 948.75).totalCost).toBe(1498.75);
    expect(derive({}, 948.75)).toEqual({ mdCost: 948.75, totalCost: 948.75, pctOfSales: null, cac: null });
  });

  it("monthly bonus = 1% × (sales − cost), complete when every week is submitted", () => {
    const wk = (weekStart: string, retailSales: number, submitted = true) => ({ weekStart, retailSales, adSpend: 0, mdCost: 1000, submittedAt: submitted ? "x" : null });
    // October 2026 has Thursdays in the weeks starting Sep 28, Oct 5, 12, 19, 26.
    const oct = ["2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26"].map((d) => wk(d, 11000));
    const [m] = monthlyBonus(oct, 948.75);
    expect(m).toMatchObject({ month: "2026-10", weeks: 5, sales: 55000, cost: 5000, bonus: 500, complete: true });
    expect(monthlyBonus(oct.slice(0, 4), 948.75)[0].complete).toBe(false);
    expect(monthlyBonus([...oct.slice(0, 4), wk("2026-10-26", 11000, false)], 948.75)[0].complete).toBe(false);
    expect(monthlyBonus([wk("2026-11-30", 500)], 948.75)[0].bonus).toBe(0); // never negative
  });
});

describe("pendingWeeks", () => {
  it("is last week until submitted, plus older drafts", () => {
    expect(pendingWeeks([], "2026-12-11")).toEqual(["2026-11-30"]);
    expect(pendingWeeks([{ weekStart: "2026-11-30", submittedAt: "x" }], "2026-12-11")).toEqual([]);
    expect(pendingWeeks([{ weekStart: "2026-11-23", submittedAt: null }, { weekStart: "2026-11-30", submittedAt: null }], "2026-12-11")).toEqual(["2026-11-23", "2026-11-30"]);
    // This week's row (started early) isn't due yet.
    expect(pendingWeeks([{ weekStart: "2026-12-07", submittedAt: null }, { weekStart: "2026-11-30", submittedAt: "x" }], "2026-12-11")).toEqual([]);
  });
});

describe("import", () => {
  it("parses the history file and splits FB + IG", () => {
    expect(splitReach("=32898+103582")).toEqual({ fbReach: 32898, igReach: 103582 });
    expect(splitReach("12000")).toEqual({ fbReach: 12000, igReach: null });
    const rows = parseMarketingImport(JSON.stringify({ kind: "marketing-weekly", rows: [{ weekStart: "2026-11-30", retailSales: 13976.43, aov: 54.43, fbReach: 1, extra: "x", submittedBy: "sheet" }] }));
    expect(rows[0]).toMatchObject({ weekStart: "2026-11-30", retailSales: 13976.43, aov: 54.43, fbReach: 1, roas: null, submittedBy: "sheet" });
    expect(rows[0]).not.toHaveProperty("extra");
    expect(() => parseMarketingImport(JSON.stringify({ kind: "marketing-weekly", rows: [{ weekStart: "2026-12-01" }] }))).toThrow(/Monday/);
    expect(() => parseMarketingImport(JSON.stringify({ kind: "marketing-weekly", rows: [{ weekStart: "2026-11-30", reels: "3" }] }))).toThrow(/reels/);
    expect(() => parseMarketingImport("[]")).toThrow(/isn't a marketing/);
  });
});

describe("summary email", () => {
  it("flags misses and escapes notes", () => {
    const row = { weekStart: "2026-11-30", retailSales: 10000, firstTimeCustomers: 50, roas: 3.5, adSpend: 1000, notes: "<b>hi</b>" };
    const d = derive(row, 948.75);
    const html = summaryEmailHtml(row, d, undefined, "Mara", "https://hq.example");
    expect(html).toContain("Week 49: Nov 30 – Dec 6");
    expect(html).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(html).toContain("https://hq.example/marketing");
    expect(html.match(/color:#c3091f/g)?.length).toBe(3); // ROAS 3.5 < 4, 19.5% ≥ 15%, CAC $38.98 ≥ $15
  });
});

describe("marketing submenu", () => {
  it("lists active SKUs only, without costs or vendors", async () => {
    const { marketingSkus, parseLinks } = await import("@/lib/marketing");
    const rows = marketingSkus([
      { sku: "1010", name: "B", status: "Active", retailPrice: 25, unitCost: 3, primaryVendor: "V" },
      { sku: "1002", name: "A", status: "Active", retailPrice: "", unitBarcode: "123" },
      { sku: "1003", name: "Old", status: "Discontinued" },
    ]);
    expect(rows).toEqual([
      { sku: "1002", name: "A", retail: null, barcode: "123" },
      { sku: "1010", name: "B", retail: 25, barcode: "" },
    ]);
    expect(parseLinks("Air | https://app.air.inc\nbad | http://x\nhttps://trello.com")).toEqual([{ label: "Air", url: "https://app.air.inc" }]);
  });
});

describe("rollingWeeks", () => {
  const wk = (weekStart: string, sales: number, spend: number, roas: number, firsts: number, submitted = true) => ({
    weekStart, retailSales: sales, adSpend: spend, roas, firstTimeCustomers: firsts, mdCost: 100, hardware: 0, talent: 0,
    submittedAt: submitted ? "2026-12-01T00:00:00Z" : null,
  });
  it("sums the 4 newest submitted weeks and skips drafts", () => {
    const rows = [
      wk("2026-11-02", 9999, 0, 1, 1),
      wk("2026-11-09", 1000, 100, 2, 10),
      wk("2026-11-16", 1000, 100, 4, 10),
      wk("2026-11-23", 1000, 200, 5, 10),
      wk("2026-11-30", 1000, 100, 6, 10),
      wk("2026-12-07", 5000, 0, 0, 0, false),
    ];
    const r = rollingWeeks(rows, 0)!;
    expect(r).toMatchObject({ from: "2026-11-09", to: "2026-12-06", weeks: 4, sales: 4000, cost: 900, firstTime: 40 });
    expect(r.cac).toBe(22.5);
    expect(r.pctOfSales).toBeCloseTo(0.225);
    expect(r.roas).toBeCloseTo((200 + 400 + 1000 + 600) / 500);
  });
  it("is null before anything is submitted", () => {
    expect(rollingWeeks([wk("2026-11-30", 1, 1, 1, 1, false)], 0)).toBeNull();
  });
});

describe("linkIcon", () => {
  it("picks an icon from the address", () => {
    expect(linkIcon("https://app.air.inc/a/x")).toBe("🖼️");
    expect(linkIcon("https://trello.com/b/123")).toBe("📋");
    expect(linkIcon("https://docs.google.com/spreadsheets/d/1")).toBe("📊");
    expect(linkIcon("https://docs.google.com/document/d/1")).toBe("📝");
    expect(linkIcon("https://example.com")).toBe("🔗");
  });
});
