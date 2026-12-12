import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, changeLog, jobRuns, poLines, products, reports, settings, shopifyInventory } from "@/schema/db";
import { bucketFulfilledSales, createShopifyClient, fetchVariantCosts, storeUrlMap, type Fetch } from "@/lib/shopify";
import { demoShopify, demoStore } from "@/lib/demo-shopify";
import { compareSkus, syncInventory } from "@/lib/jobs/sync-inventory";
import { runJob } from "@/lib/jobs";
import { latestDailyReport } from "@/lib/jobs/report";
import { MemoryMailer, rawMessage } from "@/lib/mail";
import { compareCosts, costsMatch } from "@/lib/cogs-sync";
import {
  dailyEmailHtml,
  lowCoverAlerts,
  parseRecipients,
  previousWeeks,
  salesSummary,
  subtractBusinessDays,
  weekChange,
  weeklySummary,
} from "@/lib/reports";
import type { ShopifyOrder } from "@/lib/shopify";
import { FakeSheet } from "./fake-sheet";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
  process.env.REPORT_TIME_ZONE = "America/Los_Angeles";
});

async function freshDb() {
  const sheet = new FakeSheet({});
  const db = new SheetsDb(sheet);
  await db.ensureTables(DB_TABLES);
  return { sheet, db };
}

function order(createdAt: string, total: number, customer: string | null = null, country = "US", lines: [string, string, number, number][] = []): ShopifyOrder {
  return {
    createdAt,
    totalPriceSet: { shopMoney: { amount: String(total) } },
    customer: customer ? { id: customer } : null,
    shippingAddress: { countryCodeV2: country },
    lineItems: {
      nodes: lines.map(([sku, name, quantity, amount]) => ({
        name,
        quantity,
        discountedTotalSet: { shopMoney: { amount: String(amount) } },
        variant: { sku, product: { title: name } },
      })),
    },
  };
}

describe("Shopify client", () => {
  it("retries a 429 and a THROTTLED error, then returns data", async () => {
    const replies = [
      { status: 429, body: "", headers: { "retry-after": "1" } },
      { status: 200, body: JSON.stringify({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] }) },
      { status: 200, body: JSON.stringify({ data: { ok: 1 } }) },
    ];
    const waits: number[] = [];
    const fetch: Fetch = async () => {
      const r = replies.shift()!;
      return { status: r.status, headers: { get: (n: string) => (r.headers as Record<string, string> | undefined)?.[n] ?? null }, text: async () => r.body };
    };
    const c = createShopifyClient({ token: "t", fetch, sleep: async (ms) => void waits.push(ms) });
    expect(await c.graphql("{ shop { name } }")).toEqual({ ok: 1 });
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBe(1000);
  });

  it("refuses to call Shopify without a token", async () => {
    delete process.env.SHOPIFY_ACCESS_TOKEN;
    const { clearSecretCache } = await import("@/lib/secrets");
    clearSecretCache();
    await expect(createShopifyClient().graphql("{ shop { name } }")).rejects.toThrow(/Settings → Connections/);
  });

  it("buckets fulfilled sales by the shipping warehouse, skipping cancelled and unfinished ones", () => {
    const f = (status: string, loc: string, sku: string, quantity: number) => ({
      status,
      location: { id: loc },
      fulfillmentLineItems: { nodes: [{ quantity, lineItem: { sku } }] },
    });
    const s = bucketFulfilledSales(
      [
        { cancelledAt: null, fulfillments: [f("SUCCESS", "us", "A", 2), f("SUCCESS", "nl", "A", 3), f("CANCELLED", "us", "A", 9)] },
        { cancelledAt: "2026-12-01", fulfillments: [f("SUCCESS", "us", "A", 50)] },
        { cancelledAt: null, fulfillments: [f("SUCCESS", "x", "B", 1)] },
      ],
      "us",
      "nl",
    );
    expect(s).toEqual({ us: { A: 2 }, nl: { A: 3 }, other: { B: 1 } });
  });
});

describe("nightly inventory sync", () => {
  it("sorts SKUs digit-first like the old sheet", () => {
    expect(["B-1", "1016", "1004-SP1", "1004", "A"].sort(compareSkus)).toEqual(["1004", "1004-SP1", "1016", "A", "B-1"]);
  });

  it("writes one row per SKU into Shopify Inventory, and a shorter rerun blanks leftover rows", async () => {
    const { db, sheet } = await freshDb();
    const store = demoStore(new Date("2026-12-11T12:00:00Z"));
    const msg = await syncInventory(db, demoShopify(store), new Date("2026-12-11T12:00:00Z"));
    expect(msg).toMatch(/Synced 5 SKUs/);
    const rows = await db.readTable(shopifyInventory);
    expect(rows.map((r) => r.values.sku)).toEqual(["1001", "1002", "1004", "1016", "1025"]);
    expect(rows[2].values).toMatchObject({ usAvailable: 150, nlAvailable: 76, usSales90: 211, nlSales90: 137, status: "Active" });

    store.items = store.items.slice(0, 2);
    await syncInventory(db, demoShopify(store), new Date("2026-12-12T12:00:00Z"));
    expect((await db.readTable(shopifyInventory)).map((r) => r.values.sku)).toEqual(["1001", "1002"]);
    expect(sheet.tabs["Shopify Inventory"].length).toBeGreaterThanOrEqual(3);
  });

  it("counts a new product's sales from its first real sale, ignoring promo and sample orders", async () => {
    const { db } = await freshDb();
    const now = new Date("2026-12-12T12:00:00Z");
    const store = demoStore(now);
    const us = store.locations[0].id;
    const at = (d: number) => new Date(now.getTime() - d * 86400_000).toISOString();
    store.items.push({ sku: "2001", title: "New Thing", status: "ACTIVE", inventoryItemId: "gid://shopify/InventoryItem/2001", cost: 1, us: 40, nl: 0 });
    await db.appendRows(settings, [{ key: "sales.sampleCustomer", value: "owner@example.com" }]);
    store.fulfilled.push(
      { sku: "2001", qty: 3, locationId: us, createdAt: at(40), price: 0 }, // free promo
      { sku: "2001", qty: 2, locationId: us, createdAt: at(30), email: "owner@example.com" }, // sample box
      { sku: "2001", qty: 1, locationId: us, createdAt: at(25), tags: ["test"] },
      { sku: "2001", qty: 10, locationId: us, createdAt: at(20) }, // first real sale
      { sku: "2001", qty: 10, locationId: us, createdAt: at(5) },
    );
    const msg = await syncInventory(db, demoShopify(store), now);
    expect(msg).toMatch(/1 new product counted from launch/);
    const rows = await db.readTable(shopifyInventory);
    expect(rows.find((r) => r.values.sku === "2001")?.values).toMatchObject({ usSales90: 20, salesDays: 20, salesStart: at(20).slice(0, 10) });
    expect(rows.find((r) => r.values.sku === "1004")?.values).toMatchObject({ usSales90: 211, salesDays: 90, salesStart: null });
  });

  it("names the missing location setting when a Shopify location isn't found", async () => {
    const { db } = await freshDb();
    await db.appendRows(settings, [{ key: "shopify.nlLocation", value: "Nowhere" }]);
    await expect(syncInventory(db, demoShopify())).rejects.toThrow(/"Nowhere" not found/);
  });
});

describe("daily report", () => {
  const tz = "America/Los_Angeles";
  it("splits retail and wholesale, skips $0 orders, and ranks retail sellers by sales", () => {
    const orders = [
      order("2026-12-10T20:00:00Z", 100, null, "US", [["1", "Cam", 2, 60], ["2", "Strap", 1, 40]]),
      order("2026-12-10T21:00:00Z", 500, "W", "US", [["9", "Bulk", 100, 500]]),
      order("2026-12-08T20:00:00Z", 75, null, "US", [["2", "Strap", 3, 75]]),
      order("2026-12-09T20:00:00Z", 0, null, "US", [["3", "Free", 1, 0]]),
      order("2026-12-11T09:00:00Z", 999, null, "US", [["1", "Cam", 1, 999]]), // today in LA: excluded
    ];
    const s = salesSummary(orders, new Set(["W"]), "2026-12-10", "2026-12-04", tz);
    expect(s.retail).toEqual({ yesterday: 100, week: 175, yesterdayOrders: 1, weekOrders: 2 });
    expect(s.wholesale).toEqual({ yesterday: 500, week: 500, yesterdayOrders: 1, weekOrders: 1 });
    expect(s.topSellers.map((p) => [p.sku, p.sales, p.qty])).toEqual([["2", 115, 4], ["1", 60, 2]]);
  });

  it("uses the store's time zone for 'yesterday'", () => {
    // 2026-12-11 03:00 UTC is still Dec 10 in Los Angeles.
    const s = salesSummary([order("2026-12-11T03:00:00Z", 50)], new Set(), "2026-12-10", "2026-12-04", tz);
    expect(s.retail.yesterday).toBe(50);
  });

  it("counts business days back over a weekend", () => {
    expect(subtractBusinessDays("2026-12-14", 2)).toBe("2026-12-10"); // Monday → Thursday
    expect(subtractBusinessDays("2026-12-11", 2)).toBe("2026-12-09"); // Friday → Wednesday
  });

  it("lists low-cover SKUs per warehouse with units on Ordered POs, lowest first", () => {
    const stock = [
      { sku: "A", name: "A", usAvailable: 10, nlAvailable: 500, usSales90: 90, nlSales90: 90 },
      { sku: "B", name: "B", usAvailable: 50, nlAvailable: 0, usSales90: 90, nlSales90: 0 },
      { sku: "C", name: "C", usAvailable: 500, nlAvailable: 5, usSales90: 90, nlSales90: 30 },
    ];
    const lines = [
      { sku: "A", status: "Ordered", usQty: 100, nlQty: 0 },
      { sku: "A", status: "Draft", usQty: 999, nlQty: 0 },
    ];
    const low = lowCoverAlerts(stock, lines, 90);
    expect(low.us.map((x) => [x.sku, Math.round(x.days), x.incoming])).toEqual([["A", 10, 100], ["B", 50, 0]]);
    expect(low.nl.map((x) => x.sku)).toEqual(["C"]);
  });

  it("runs end to end against the demo store: saves the report, emails it, logs the run", async () => {
    const { db } = await freshDb();
    await db.appendRows(settings, [{ key: "report.dailyTo", value: "ops@example.com, bad-address" }]);
    const mailer = new MemoryMailer();
    const shopify = demoShopify(demoStore(new Date()));
    await runJob("sync-inventory", { db, shopify: () => shopify, mailer }, "test");
    const { ok, summary } = await runJob("daily-report", { db, shopify: () => shopify, mailer }, "test");
    expect(ok, summary).toBe(true);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toEqual(["ops@example.com"]);
    expect(mailer.sent[0].subject).toMatch(/Daily Sales Report/);
    expect(mailer.sent[0].html).toMatch(/Unfulfilled orders older than 2 business days: 2/);
    const saved = await latestDailyReport(db);
    expect(saved?.retail.yesterdayOrders).toBe(2);
    expect(saved?.wholesale.yesterday).toBe(650);
    expect(saved?.kpis).not.toBeNull();
    expect((await db.readTable(reports))).toHaveLength(1);
    const [, run] = await db.readTable(jobRuns);
    expect(run.values).toMatchObject({ job: "daily-report", status: "OK", trigger: "test" });

    // Running it again the same day updates the saved report instead of adding one.
    await runJob("daily-report", { db, shopify: () => shopify, mailer: null }, "test");
    expect((await db.readTable(reports))).toHaveLength(1);
    expect(mailer.sent).toHaveLength(1);
  });

  it("records a failed run without throwing", async () => {
    const { db } = await freshDb();
    const { ok, summary } = await runJob("sync-inventory", { db, shopify: () => { throw new Error("no token"); }, mailer: null }, "test");
    expect(ok).toBe(false);
    expect(summary).toBe("no token");
    expect((await db.readTable(jobRuns))[0].values.status).toBe("Failed");
  });

  it("escapes product names in the email", () => {
    const html = dailyEmailHtml({
      kind: "daily",
      date: "2026-12-10",
      weekStart: "2026-12-04",
      retail: { yesterday: 1, week: 2, yesterdayOrders: 1, weekOrders: 1 },
      wholesale: { yesterday: 0, week: 0, yesterdayOrders: 0, weekOrders: 0 },
      topSellers: [{ sku: "1", name: "<b>Cam</b>", qty: 1, sales: 1 }],
      unfulfilledLate: 0,
      unfulfilledBefore: "2026-12-08",
      lowCover: { us: [], nl: [], thresholdDays: 90 },
      kpis: null,
      generatedAt: "",
    });
    expect(html).toContain("&lt;b&gt;Cam&lt;/b&gt;");
    expect(html).toContain("None (all SKUs with 90d US-fulfilled sales have ≥ 90 days of US inventory).");
  });

  it("keeps only valid recipient addresses", () => {
    expect(parseRecipients("a@x.com, b@y.org; nope  c@z.io")).toEqual(["a@x.com", "b@y.org", "c@z.io"]);
  });
});

describe("weekly report", () => {
  it("covers the previous Monday–Sunday", () => {
    expect(previousWeeks("2026-12-14")).toEqual({ start: "2026-12-07", end: "2026-12-13", prevStart: "2026-11-30", prevEnd: "2026-12-06" });
    expect(previousWeeks("2026-12-13")).toEqual({ start: "2026-11-30", end: "2026-12-06", prevStart: "2026-11-23", prevEnd: "2026-11-29" });
  });

  it("ranks retail products, splits US/EU by shipping country, compares with the week before", () => {
    const weeks = previousWeeks("2026-12-14");
    const top = weeklySummary(
      [
        order("2026-12-08T20:00:00Z", 1, null, "US", [["1", "Cam", 2, 100]]),
        order("2026-12-09T20:00:00Z", 1, null, "DE", [["1", "Cam", 2, 100]]),
        order("2026-12-09T20:00:00Z", 1, null, "AU", [["2", "Strap", 1, 30]]),
        order("2026-12-10T20:00:00Z", 1, "W", "US", [["1", "Cam", 50, 5000]]),
        order("2026-12-02T20:00:00Z", 1, null, "US", [["1", "Cam", 1, 160]]),
      ],
      new Set(["W"]),
      weeks,
      "America/Los_Angeles",
    );
    expect(top.map((p) => [p.name, p.totalSales, p.usQty, p.euQty, p.otherQty, p.prevSales])).toEqual([
      ["Cam", 200, 2, 2, 0, 160],
      ["Strap", 30, 0, 0, 1, 0],
    ]);
    expect(weekChange(top[0]).text).toBe("+25.0% vs last wk");
    expect(weekChange(top[1]).text).toBe("New vs last wk");
  });
});

describe("COGS vs Shopify", () => {
  it("matches within half a cent and treats both-blank as a match", () => {
    expect(costsMatch(1.27, 1.274)).toBe(true);
    expect(costsMatch(1.27, 1.28)).toBe(false);
    expect(costsMatch(null, null)).toBe(true);
    expect(costsMatch(1, null)).toBe(false);
  });

  it("finds mismatches and active products missing in Shopify", async () => {
    const costs = await fetchVariantCosts(demoShopify());
    const r = compareCosts(
      [
        { sku: "1001", name: "Cam", status: "Active", cogs: 1.27 },
        { sku: "1002", name: "Cinch", status: "Active", cogs: 0.9 },
        { sku: "1004", name: "Harness", status: "Active", cogs: 10 },
        { sku: "9999", name: "New", status: "Active", cogs: 5 },
        { sku: "8888", name: "Old", status: "Discontinued", cogs: 5 },
      ],
      costs,
    );
    expect(r.matching).toBe(1);
    expect(r.mismatches.map((m) => [m.sku, m.appCogs, m.shopifyCost])).toEqual([["1002", 0.9, 0.85], ["1004", 10, null]]);
    expect(r.missingInShopify.map((m) => m.sku)).toEqual(["9999"]);
  });
});

describe("email", () => {
  it("builds a base64url RFC 822 message with an encoded subject", () => {
    const raw = rawMessage("ops@example.com", "Avant Automations", { to: ["a@example.com"], subject: "Daily – Report", html: "<p>Hi</p>" });
    const text = Buffer.from(raw, "base64url").toString("utf8");
    expect(text).toContain("From: Avant Automations <ops@example.com>");
    expect(text).toContain("To: a@example.com");
    expect(text).toMatch(/Subject: =\?UTF-8\?B\?/);
    expect(text).toContain(Buffer.from("<p>Hi</p>").toString("base64"));
  });
});

describe("replaceRows", () => {
  it("re-checks headers and refuses rows that break the schema", async () => {
    const { db } = await freshDb();
    await expect(db.replaceRows(shopifyInventory, [{ sku: "", name: "x" }])).rejects.toThrow();
    await expect(db.replaceRows(products, [{ sku: "1", name: "x", status: "Nope" }])).rejects.toThrow();
  });

  it("leaves other tables alone", async () => {
    const { db } = await freshDb();
    await db.appendRows(poLines, [{ lineId: "1-1", poNumber: "1", sku: "1", status: "Draft", dateCreated: "2026-12-01" }]);
    await db.replaceRows(shopifyInventory, [{ sku: "1", usAvailable: 3 }]);
    expect(await db.readTable(poLines)).toHaveLength(1);
    expect(await db.readTable(changeLog)).toHaveLength(0);
  });
});

describe("storeUrlMap", () => {
  it("links each SKU to its product page with the variant picked", () => {
    const m = storeUrlMap([
      { sku: "1013", id: "gid://shopify/ProductVariant/111", product: { onlineStoreUrl: "https://avantclimbing.com/products/stick-clip" } },
      { sku: "1013", id: "gid://shopify/ProductVariant/222", product: { onlineStoreUrl: "https://avantclimbing.com/products/other" } },
      { sku: "1016", id: "gid://shopify/ProductVariant/333", product: { onlineStoreUrl: null } },
      { sku: null, id: "gid://shopify/ProductVariant/444", product: { onlineStoreUrl: "https://avantclimbing.com/products/x" } },
    ]);
    expect(m.get("1013")).toBe("https://avantclimbing.com/products/stick-clip?variant=111");
    expect(m.has("1016")).toBe(false);
    expect(m.size).toBe(1);
  });
});
