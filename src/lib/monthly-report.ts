/**
 * The monthly report (roadmap 21): last month's sales by product with gross profit, the US / EU split
 * and top categories (retail and wholesale together), plus 12 months of retail sales and of wholesale
 * sales against the year before.
 * Built as a Draft, Brent edits the key takeaways (Claude can draft them), then Mark final freezes
 * the numbers and emails it. Retail = every order except wholesale-tagged customers; wholesale = theirs.
 */
import { monthlyReports, products as productsTable } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import type { SheetRecord } from "@/schema/types";
import { EU_COUNTRY_CODES, dateInZone, escapeHtml, usd } from "./reports";
import { fetchOrders, paginate, type ShopifyClient, type ShopifyOrder } from "./shopify";

export interface MonthlyProduct {
  name: string;
  category: string;
  units: number;
  sales: number;
  cogs: number;
  gp: number;
  /** Share of the month's retail gross profit, 0–1. */
  gpShare: number;
  usUnits: number;
  euUnits: number;
  otherUnits: number;
  /** Some units had no COGS in Products (their gross profit counts the full sale). */
  missingCogs: boolean;
}

export interface MonthlyRegion {
  sales: number;
  orders: number;
}

export interface MonthlyData {
  month: string;
  retail: MonthlyRegion;
  wholesale: MonthlyRegion;
  /** Retail and wholesale together (regions, products and categories are too). */
  total: { sales: number; orders: number; units: number; gp: number };
  regions: { us: MonthlyRegion; eu: MonthlyRegion; other: MonthlyRegion };
  products: MonthlyProduct[];
  categories: { name: string; units: number; sales: number; gp: number; gpShare: number }[];
  /** The 12 months ending with this one: retail sales and the same month a year before. */
  byMonth: { month: string; sales: number; lastYear: number | null }[];
  /** The same for wholesale. */
  wholesaleByMonth: { month: string; sales: number; lastYear: number | null }[];
  generatedAt: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (s: string | null | undefined) => Number(s ?? 0) || 0;

// ---------------------------------------------------------------------------
// Months

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** First and last day of a month, YYYY-MM-DD. */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/** The month before the one `now` falls in, in the given time zone. */
export function lastMonth(now: Date, tz: string): string {
  return shiftMonth(dateInZone(now, tz).slice(0, 7), -1);
}

export function monthLabel(month: string, style: "long" | "short" = "long"): string {
  return new Date(`${month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: style, year: "numeric", timeZone: "UTC" });
}

// ---------------------------------------------------------------------------
// Categories: "TRS = trs, top rope; LRS = lrs, 1004" (words in the title, or SKU prefixes)

export interface CategoryRule {
  name: string;
  words: string[];
}

export function parseCategories(setting: string | undefined): CategoryRule[] {
  return String(setting ?? "")
    .split(/[;\n]/)
    .map((part) => {
      const [name, words] = part.split("=");
      return {
        name: (name ?? "").trim(),
        words: String(words ?? "")
          .split(",")
          .map((w) => w.trim().toLowerCase())
          .filter(Boolean),
      };
    })
    .filter((c) => c.name && c.words.length);
}

export function categoryOf(title: string, sku: string, rules: CategoryRule[]): string {
  const t = title.toLowerCase();
  const s = sku.toLowerCase();
  for (const r of rules) {
    for (const w of r.words) {
      if (/^\d/.test(w) ? s.startsWith(w) : new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z]|$)`).test(t)) return r.name;
    }
  }
  return "Other";
}

// ---------------------------------------------------------------------------
// Numbers

export interface OrderTotal {
  createdAt: string;
  customer: { id: string } | null;
  shippingAddress: { countryCodeV2: string | null } | null;
  subtotalPriceSet: { shopMoney: { amount: string } } | null;
}

/** Light read of every order in a range (no line items): enough for monthly totals. */
export async function fetchOrderTotals(client: ShopifyClient, fromDate: string, toDate: string): Promise<OrderTotal[]> {
  return paginate<OrderTotal, { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: OrderTotal[] } }>(
    client,
    `query($cursor: String, $query: String!) {
      orders(first: 250, after: $cursor, query: $query, sortKey: CREATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes { createdAt customer { id } shippingAddress { countryCodeV2 } subtotalPriceSet { shopMoney { amount } } }
      }
    }`,
    { query: `created_at:>=${fromDate} created_at:<=${toDate}` },
    (d) => d.orders,
  );
}

const regionOf = (country: string | null | undefined): "us" | "eu" | "other" => {
  const c = (country || "US").toUpperCase();
  return c === "US" ? "us" : EU_COUNTRY_CODES.has(c) ? "eu" : "other";
};

/** Retail and wholesale sales (subtotal after discounts, before shipping and tax) per month. */
export function salesByMonth(orders: OrderTotal[], wholesaleIds: Set<string>, tz: string): { retail: Map<string, number>; wholesale: Map<string, number> } {
  const retail = new Map<string, number>();
  const wholesale = new Map<string, number>();
  for (const o of orders) {
    const out = o.customer?.id && wholesaleIds.has(o.customer.id) ? wholesale : retail;
    const m = dateInZone(new Date(o.createdAt), tz).slice(0, 7);
    out.set(m, (out.get(m) ?? 0) + money(o.subtotalPriceSet?.shopMoney?.amount));
  }
  return { retail, wholesale };
}

/** The month's totals, regions, products and categories. */
export function summarizeMonth(input: {
  month: string;
  totals: OrderTotal[];
  orders: ShopifyOrder[];
  wholesaleIds: Set<string>;
  cogsBySku: Map<string, number>;
  categories: CategoryRule[];
  tz: string;
}): Omit<MonthlyData, "byMonth" | "wholesaleByMonth" | "generatedAt"> {
  const { month, wholesaleIds, cogsBySku, categories, tz } = input;
  const inMonth = (createdAt: string) => dateInZone(new Date(createdAt), tz).slice(0, 7) === month;
  const isWholesale = (c: { id: string } | null) => !!c?.id && wholesaleIds.has(c.id);

  const regions = { us: { sales: 0, orders: 0 }, eu: { sales: 0, orders: 0 }, other: { sales: 0, orders: 0 } };
  const retail = { sales: 0, orders: 0 };
  const wholesale = { sales: 0, orders: 0 };
  for (const o of input.totals) {
    if (!inMonth(o.createdAt)) continue;
    const amount = money(o.subtotalPriceSet?.shopMoney?.amount);
    const kind = isWholesale(o.customer) ? wholesale : retail;
    kind.sales += amount;
    kind.orders += 1;
    const r = regions[regionOf(o.shippingAddress?.countryCodeV2)];
    r.sales += amount;
    r.orders += 1;
  }

  const byName = new Map<string, MonthlyProduct>();
  for (const o of input.orders) {
    if (!inMonth(o.createdAt)) continue;
    const region = regionOf(o.shippingAddress?.countryCodeV2);
    for (const li of o.lineItems?.nodes ?? []) {
      const name = li.variant?.product?.title || li.name || "Unknown product";
      const sku = li.variant?.sku ?? "";
      const qty = li.quantity || 0;
      const sales = money(li.discountedTotalSet?.shopMoney?.amount);
      const unitCogs = cogsBySku.get(sku);
      const p = byName.get(name) ?? { name, category: categoryOf(name, sku, categories), units: 0, sales: 0, cogs: 0, gp: 0, gpShare: 0, usUnits: 0, euUnits: 0, otherUnits: 0, missingCogs: false };
      p.units += qty;
      p.sales += sales;
      // $0 lines (free replacements, samples) cost the same but bring nothing in; count their cost too.
      if (unitCogs == null) p.missingCogs = p.missingCogs || sales > 0;
      else p.cogs += unitCogs * qty;
      if (region === "us") p.usUnits += qty;
      else if (region === "eu") p.euUnits += qty;
      else p.otherUnits += qty;
      byName.set(name, p);
    }
  }
  const products = [...byName.values()].map((p) => ({ ...p, sales: round2(p.sales), cogs: round2(p.cogs), gp: round2(p.sales - p.cogs) }));
  const totalGp = products.reduce((s, p) => s + Math.max(0, p.gp), 0);
  for (const p of products) p.gpShare = totalGp > 0 ? Math.max(0, p.gp) / totalGp : 0;
  products.sort((a, b) => b.sales - a.sales);

  const cats = new Map<string, { name: string; units: number; sales: number; gp: number; gpShare: number }>();
  for (const p of products) {
    const c = cats.get(p.category) ?? { name: p.category, units: 0, sales: 0, gp: 0, gpShare: 0 };
    c.units += p.units;
    c.sales += p.sales;
    c.gp += p.gp;
    c.gpShare += p.gpShare;
    cats.set(p.category, c);
  }
  const categoriesOut = [...cats.values()].map((c) => ({ ...c, sales: round2(c.sales), gp: round2(c.gp) })).sort((a, b) => b.gp - a.gp);

  return {
    month,
    retail: { sales: round2(retail.sales), orders: retail.orders },
    wholesale: { sales: round2(wholesale.sales), orders: wholesale.orders },
    total: {
      sales: round2(retail.sales + wholesale.sales),
      orders: retail.orders + wholesale.orders,
      units: products.reduce((s, p) => s + p.units, 0),
      gp: round2(products.reduce((s, p) => s + p.gp, 0)),
    },
    regions: {
      us: { sales: round2(regions.us.sales), orders: regions.us.orders },
      eu: { sales: round2(regions.eu.sales), orders: regions.eu.orders },
      other: { sales: round2(regions.other.sales), orders: regions.other.orders },
    },
    products,
    categories: categoriesOut,
  };
}

/** 12 months ending `month`, each with the same month a year before (null if no data reaches back that far). */
export function trailingYear(month: string, sales: Map<string, number>, earliest: string): MonthlyData["byMonth"] {
  return Array.from({ length: 12 }, (_, i) => {
    const m = shiftMonth(month, i - 11);
    const ly = shiftMonth(m, -12);
    return { month: m, sales: round2(sales.get(m) ?? 0), lastYear: ly >= earliest ? round2(sales.get(ly) ?? 0) : null };
  });
}

// ---------------------------------------------------------------------------
// Saved reports

export interface SavedMonthly {
  month: string;
  status: "Draft" | "Final";
  data: MonthlyData | null;
  takeaways: string;
  builtAt: string;
  finalizedAt: string;
  finalizedBy: string;
  emailedTo: string;
  record: SheetRecord;
}

export function toSaved(r: SheetRecord): SavedMonthly {
  let data: MonthlyData | null = null;
  try {
    data = r.values.data ? (JSON.parse(String(r.values.data)) as MonthlyData) : null;
    // Built before wholesale was added (2026-12-11): treat as not built, so Refresh rebuilds it.
    if (data && (!data.total || !data.wholesaleByMonth)) data = null;
  } catch {
    data = null;
  }
  const s = (k: string) => String(r.values[k] ?? "");
  return { month: s("month"), status: s("status") === "Final" ? "Final" : "Draft", data, takeaways: s("takeaways"), builtAt: s("builtAt"), finalizedAt: s("finalizedAt"), finalizedBy: s("finalizedBy"), emailedTo: s("emailedTo"), record: r };
}

export async function readMonthlyReports(db: SheetsDb): Promise<SavedMonthly[]> {
  return (await db.readTableIfExists(monthlyReports)).map(toSaved).sort((a, b) => b.month.localeCompare(a.month));
}

/**
 * Builds (or rebuilds) a month's Draft from Shopify. Months already saved in other reports reuse their
 * stored retail and wholesale totals, so only the gap is read from Shopify. Refuses a Final month.
 */
export async function buildMonthlyReport(opts: {
  db: SheetsDb;
  shopify: ShopifyClient;
  month: string;
  wholesaleIds: Set<string>;
  categories: string | undefined;
  tz: string;
  now?: Date;
}): Promise<MonthlyData> {
  const { db, shopify, month, tz } = opts;
  if (!MONTH_RE.test(month)) throw new Error(`Not a month: ${month}`);
  await db.ensureTables([monthlyReports]);
  const saved = await readMonthlyReports(db);
  const existing = saved.find((r) => r.month === month);
  if (existing?.status === "Final") throw new Error(`${monthLabel(month)} is final. Its numbers are frozen.`);

  const earliest = shiftMonth(month, -23);
  const known = { retail: new Map<string, number>(), wholesale: new Map<string, number>() };
  const learn = (into: Map<string, number>, rows: MonthlyData["byMonth"]) => {
    for (const b of rows) {
      into.set(b.month, b.sales);
      if (b.lastYear != null) into.set(shiftMonth(b.month, -12), b.lastYear);
    }
  };
  for (const r of saved) {
    if (r.month === month || !r.data) continue;
    learn(known.retail, r.data.byMonth);
    learn(known.wholesale, r.data.wholesaleByMonth);
  }
  const missing = Array.from({ length: 23 }, (_, i) => shiftMonth(earliest, i)).filter((m) => !known.retail.has(m) || !known.wholesale.has(m));
  const readFrom = missing.length ? missing[0] : month;
  const { from, to } = monthRange(month);
  // Order times are read in UTC by Shopify's search; a day either side, then trimmed by time zone.
  const pad = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

  const [totals, orders, productRows] = await Promise.all([
    fetchOrderTotals(shopify, pad(monthRange(readFrom).from, -1), pad(to, 1)),
    fetchOrders(shopify, pad(from, -1), pad(to, 1)),
    db.readTableIfExists(productsTable),
  ]);
  const cogsBySku = new Map<string, number>();
  for (const p of productRows) {
    const c = Number(p.values.cogs);
    if (p.values.sku && Number.isFinite(c) && c > 0) cogsBySku.set(String(p.values.sku), c);
  }
  const retailSales = new Map(known.retail);
  const wholesaleSales = new Map(known.wholesale);
  const read = salesByMonth(totals, opts.wholesaleIds, tz);
  // Every month read from Shopify gets a value (0 if no orders), so it counts as known next time.
  for (let m = readFrom; m <= month; m = shiftMonth(m, 1)) {
    retailSales.set(m, round2(read.retail.get(m) ?? 0));
    wholesaleSales.set(m, round2(read.wholesale.get(m) ?? 0));
  }

  const summary = summarizeMonth({ month, totals, orders, wholesaleIds: opts.wholesaleIds, cogsBySku, categories: parseCategories(opts.categories), tz });
  retailSales.set(month, summary.retail.sales);
  wholesaleSales.set(month, summary.wholesale.sales);
  const data: MonthlyData = {
    ...summary,
    byMonth: trailingYear(month, retailSales, earliest),
    wholesaleByMonth: trailingYear(month, wholesaleSales, earliest),
    generatedAt: (opts.now ?? new Date()).toISOString(),
  };

  const values = { status: "Draft", data: JSON.stringify(data), builtAt: data.generatedAt };
  if (existing) await db.updateFields(monthlyReports, existing.record, values);
  else await db.appendRows(monthlyReports, [{ month, takeaways: "", finalizedAt: "", finalizedBy: "", emailedTo: "", ...values }]);
  return data;
}

// ---------------------------------------------------------------------------
// Key takeaways (Claude drafts, Brent edits)

export const TAKEAWAYS_SYSTEM = `You write the "Key takeaways" slide of Avant Climbing's MONTHLY REPORT for Brent, the founder.
Avant sells climbing gear (rope solo devices: TRS = top rope solo, LRS = lead rope solo; multipitch gear) from a US and an EU (NL) warehouse.
Write 3 to 6 short bullets in Brent's plain, first-person-plural voice ("We…"). Lead with the most important change.
Use only the numbers given. Compare retail and wholesale with last month and the same month last year where they exist. Call out the top profit drivers, the US/EU split and anything unusual.
No em dashes. No hype. Answer ONLY with JSON: {"takeaways": ["…", "…"]}`;

export function takeawaysPrompt(data: MonthlyData, previous?: { month: string; takeaways: string }): string {
  const prev = data.byMonth.at(-2);
  const now = data.byMonth.at(-1);
  const wPrev = data.wholesaleByMonth.at(-2);
  const wNow = data.wholesaleByMonth.at(-1);
  const lines = [
    `MONTHLY REPORT for ${monthLabel(data.month)} (retail = webstore; wholesale = wholesale-tagged customers).`,
    `Retail sales ${usd(data.retail.sales)} from ${data.retail.orders} orders.`,
    prev ? `Retail last month (${monthLabel(prev.month)}): ${usd(prev.sales)}.` : "",
    now?.lastYear != null ? `Retail same month last year: ${usd(now.lastYear)}.` : "No retail data for the same month last year.",
    `Wholesale sales ${usd(data.wholesale.sales)} from ${data.wholesale.orders} orders.`,
    wPrev ? `Wholesale last month: ${usd(wPrev.sales)}.` : "",
    wNow?.lastYear != null ? `Wholesale same month last year: ${usd(wNow.lastYear)}.` : "",
    `Together: ${usd(data.total.sales)}, ${data.total.units} units, gross profit ${usd(data.total.gp)}.`,
    `By region (retail and wholesale together): US ${usd(data.regions.us.sales)} (${data.regions.us.orders} orders), EU ${usd(data.regions.eu.sales)} (${data.regions.eu.orders}), rest of world ${usd(data.regions.other.sales)} (${data.regions.other.orders}).`,
    "",
    "Products, retail and wholesale together (units, sales, gross profit share):",
    ...data.products.slice(0, 15).map((p) => `- ${p.name} [${p.category}]: ${p.units} units, ${usd(p.sales)}, ${(p.gpShare * 100).toFixed(1)}% of GP`),
    "",
    "Categories by gross profit:",
    ...data.categories.map((c) => `- ${c.name}: ${usd(c.gp)} GP (${(c.gpShare * 100).toFixed(1)}%), ${usd(c.sales)} sales`),
    "",
    "Retail sales by month (this year vs last year):",
    ...data.byMonth.map((b) => `- ${b.month}: ${usd(b.sales)}${b.lastYear != null ? ` vs ${usd(b.lastYear)}` : ""}`),
    "",
    "Wholesale sales by month (this year vs last year):",
    ...data.wholesaleByMonth.map((b) => `- ${b.month}: ${usd(b.sales)}${b.lastYear != null ? ` vs ${usd(b.lastYear)}` : ""}`),
  ];
  if (previous?.takeaways) lines.push("", `Brent's takeaways for ${monthLabel(previous.month)}, for voice and continuity:`, previous.takeaways);
  return lines.filter((l) => l !== null).join("\n");
}

export function parseTakeaways(json: unknown): string {
  const list = (json as { takeaways?: unknown })?.takeaways;
  if (!Array.isArray(list) || !list.length) throw new Error("Claude didn't return any takeaways.");
  return list
    .map((t) => String(t).replace(/\s*—\s*/g, ", ").replace(/^[-•*]\s*/, "").trim())
    .filter(Boolean)
    .map((t) => `- ${t}`)
    .join("\n");
}

/** "- one\n- two" → ["one", "two"] (plain lines count as bullets too). */
export function takeawayLines(text: string): string[] {
  return text
    .split("\n")
    .map((l) => l.replace(/^\s*[-•*]\s*/, "").trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Email (inline styles; email clients ignore <style> and SVG is unreliable)

const pctText = (r: number) => `${(r * 100).toFixed(1)}%`;

export function change(now: number, before: number | null | undefined): string {
  if (before == null || before === 0) return "–";
  const r = (now - before) / before;
  return `${r >= 0 ? "+" : ""}${(r * 100).toFixed(0)}%`;
}

export function monthlyEmailHtml(data: MonthlyData, takeaways: string, appUrl?: string): string {
  const th = 'style="text-align:left;padding:4px 8px;border-bottom:2px solid #3d3e42;font-size:12px"';
  const td = 'style="padding:4px 8px;border-bottom:1px solid #ddd;font-size:13px"';
  const tdr = 'style="padding:4px 8px;border-bottom:1px solid #ddd;font-size:13px;text-align:right"';
  const prev = data.byMonth.at(-2);
  const ly = data.byMonth.at(-1)?.lastYear;
  const wPrev = data.wholesaleByMonth.at(-2);
  const wLy = data.wholesaleByMonth.at(-1)?.lastYear;
  const tile = (label: string, value: string, first = false) =>
    `<td style="padding:8px ${first ? "16px 8px 0" : "16px"}"><div style="font-size:12px;color:#555">${label}</div><div style="font-size:22px;font-weight:bold">${value}</div></td>`;
  const monthTable = (rows: MonthlyData["byMonth"]) => {
    const max = Math.max(1, ...rows.flatMap((b) => [b.sales, b.lastYear ?? 0]));
    const bar = (v: number, color: string) => `<div style="height:8px;width:${Math.max(1, Math.round((v / max) * 260))}px;background:${color}"></div>`;
    return `<table style="border-collapse:collapse"><tr><th ${th}>Month</th><th ${th}>This year</th><th ${th}>Last year</th><th ${th}></th></tr>
${rows.map((b) => `<tr><td ${td}>${escapeHtml(monthLabel(b.month, "short"))}</td><td ${tdr}>${usd(b.sales)}</td><td ${tdr}>${b.lastYear == null ? "–" : usd(b.lastYear)}</td><td ${td}>${bar(b.sales, "#c3091f")}${b.lastYear == null ? "" : bar(b.lastYear, "#bbb")}</td></tr>`).join("")}
</table>`;
  };
  return `<div style="font-family:Arial,sans-serif;color:#222;max-width:680px">
<h2 style="color:#930519;margin:0 0 4px">Avant Climbing: ${escapeHtml(monthLabel(data.month))} report</h2>
<table style="border-collapse:collapse;margin-bottom:8px"><tr>
${tile("Retail sales", usd(data.retail.sales), true)}${tile("vs last month", change(data.retail.sales, prev?.sales))}${tile("vs last year", change(data.retail.sales, ly))}
</tr><tr>
${tile("Wholesale sales", usd(data.wholesale.sales), true)}${tile("vs last month", change(data.wholesale.sales, wPrev?.sales))}${tile("vs last year", change(data.wholesale.sales, wLy))}
</tr><tr>
${tile("Total sales", usd(data.total.sales), true)}${tile("Gross profit", usd(data.total.gp))}
</tr></table>
${takeaways.trim() ? `<h3 style="margin:12px 0 4px">Key takeaways</h3><ul style="margin:0 0 16px;padding-left:20px">${takeawayLines(takeaways).map((t) => `<li style="margin-bottom:4px">${escapeHtml(t)}</li>`).join("")}</ul>` : ""}
<p style="margin:12px 0 4px;color:#555">Products, categories and regions are retail and wholesale together.</p>
<h3 style="margin:12px 0 4px">Sales by product</h3>
<table style="border-collapse:collapse;width:100%"><tr><th ${th}>Product</th><th ${th}>Units</th><th ${th}>Sales</th><th ${th}>GP share</th></tr>
${data.products.slice(0, 20).map((p) => `<tr><td ${td}>${escapeHtml(p.name)}</td><td ${tdr}>${p.units}</td><td ${tdr}>${usd(p.sales)}</td><td ${tdr}>${pctText(p.gpShare)}</td></tr>`).join("")}
</table>
<h3 style="margin:16px 0 4px">Top profit drivers by category</h3>
<table style="border-collapse:collapse"><tr><th ${th}>Category</th><th ${th}>Sales</th><th ${th}>Gross profit</th><th ${th}>Share</th></tr>
${data.categories.map((c) => `<tr><td ${td}>${escapeHtml(c.name)}</td><td ${tdr}>${usd(c.sales)}</td><td ${tdr}>${usd(c.gp)}</td><td ${tdr}>${pctText(c.gpShare)}</td></tr>`).join("")}
</table>
<h3 style="margin:16px 0 4px">US vs EU</h3>
<table style="border-collapse:collapse"><tr><th ${th}>Region</th><th ${th}>Sales</th><th ${th}>Orders</th></tr>
<tr><td ${td}>US</td><td ${tdr}>${usd(data.regions.us.sales)}</td><td ${tdr}>${data.regions.us.orders}</td></tr>
<tr><td ${td}>EU</td><td ${tdr}>${usd(data.regions.eu.sales)}</td><td ${tdr}>${data.regions.eu.orders}</td></tr>
<tr><td ${td}>Rest of world</td><td ${tdr}>${usd(data.regions.other.sales)}</td><td ${tdr}>${data.regions.other.orders}</td></tr>
</table>
<h3 style="margin:16px 0 4px">Retail sales by month</h3>
${monthTable(data.byMonth)}
<h3 style="margin:16px 0 4px">Wholesale sales by month</h3>
${monthTable(data.wholesaleByMonth)}
${appUrl ? `<p style="margin-top:16px"><a href="${escapeHtml(appUrl)}/finance/monthly-report?month=${data.month}">Open in Avant HQ</a> (print it to PDF from there).</p>` : ""}
</div>`;
}
