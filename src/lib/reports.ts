/**
 * Daily and weekly sales reports. Ported from the old "Shopify Daily
 * Automations" scripts (sendDailySalesReportFromShopify and
 * sendWeeklyMarketingSalesReportFromShopify), same numbers and same rules:
 *
 * Daily (yesterday and the 7 days ending yesterday, store time zone):
 * - Orders with a $0 total are skipped.
 * - Wholesale = the customer has any of the wholesale tags; everything else is retail.
 * - Top 5 best sellers: retail only, last 7 days, ranked by line sales after discounts.
 * - Unfulfilled: paid, open, unfulfilled orders created more than 2 business days ago.
 * - Low cover: SKUs with 90-day fulfilled sales and fewer than 90 days of stock
 *   (available ÷ 90-day sales × 90) per warehouse, lowest 10, with units on Ordered POs.
 *
 * Weekly (previous Monday–Sunday): retail only, top 10 products by sales,
 * US / EU split by shipping country, change vs the week before.
 *
 * Everything here is pure so it's unit tested; src/lib/jobs/report.ts fetches the data.
 */
import { outstanding } from "./po";
import type { CellValue } from "@/schema/types";
import type { ShopifyOrder } from "./shopify";
import type { Kpis } from "./kpis";
import { dailyRate, isLowData, salesDaysOf } from "./launch-sales";

type Values = Record<string, CellValue>;

export const EU_COUNTRY_CODES = new Set([
  "AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT", "LT", "LU",
  "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK", "GB",
]);

export function reportTimeZone(): string {
  return process.env.REPORT_TIME_ZONE ?? "America/Los_Angeles";
}

/** YYYY-MM-DD of an instant in a time zone. */
export function dateInZone(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Adds days to a YYYY-MM-DD date. */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekday(date: string): number {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

/** The date `n` business days (Mon–Fri) before `date`. */
export function subtractBusinessDays(date: string, n: number): string {
  let d = date;
  let left = n;
  while (left > 0) {
    d = shiftDate(d, -1);
    const w = weekday(d);
    if (w !== 0 && w !== 6) left--;
  }
  return d;
}

/** Previous full Monday–Sunday week before `today`, and the week before that. */
export function previousWeeks(today: string) {
  const w = weekday(today);
  const lastSunday = shiftDate(today, -(w === 0 ? 7 : w));
  const lastMonday = shiftDate(lastSunday, -6);
  const prevSunday = shiftDate(lastMonday, -1);
  return { start: lastMonday, end: lastSunday, prevStart: shiftDate(prevSunday, -6), prevEnd: prevSunday };
}

const money = (s: string | undefined) => parseFloat(s ?? "0") || 0;
const round2 = (x: number) => Math.round(x * 100) / 100;

export interface Seller {
  sku: string;
  name: string;
  qty: number;
  sales: number;
}

export interface LowCover {
  sku: string;
  name: string;
  available: number;
  incoming: number;
  sales90: number;
  days: number;
}

export interface DailyReport {
  kind: "daily";
  date: string;
  weekStart: string;
  retail: { yesterday: number; week: number; yesterdayOrders: number; weekOrders: number };
  wholesale: { yesterday: number; week: number; yesterdayOrders: number; weekOrders: number };
  topSellers: Seller[];
  unfulfilledLate: number;
  unfulfilledBefore: string;
  lowCover: { us: LowCover[]; nl: LowCover[]; thresholdDays: number };
  kpis: Kpis | null;
  generatedAt: string;
}

export function salesSummary(orders: ShopifyOrder[], wholesaleIds: Set<string>, yesterday: string, weekStart: string, tz: string) {
  const retail = { yesterday: 0, week: 0, yesterdayOrders: 0, weekOrders: 0 };
  const wholesale = { yesterday: 0, week: 0, yesterdayOrders: 0, weekOrders: 0 };
  const products = new Map<string, Seller>();
  for (const o of orders) {
    const total = money(o.totalPriceSet?.shopMoney?.amount);
    if (total === 0) continue;
    const day = dateInZone(new Date(o.createdAt), tz);
    if (day < weekStart || day > yesterday) continue;
    const isWholesale = !!o.customer?.id && wholesaleIds.has(o.customer.id);
    const bucket = isWholesale ? wholesale : retail;
    bucket.week += total;
    bucket.weekOrders++;
    if (day === yesterday) {
      bucket.yesterday += total;
      bucket.yesterdayOrders++;
    }
    if (isWholesale) continue;
    for (const li of o.lineItems?.nodes ?? []) {
      const sku = li.variant?.sku || "(no SKU)";
      const name = li.name || "Unknown item";
      const key = `${sku}|${name}`;
      const p = products.get(key) ?? { sku, name, qty: 0, sales: 0 };
      p.qty += li.quantity || 0;
      p.sales += money(li.discountedTotalSet?.shopMoney?.amount);
      products.set(key, p);
    }
  }
  for (const b of [retail, wholesale]) {
    b.yesterday = round2(b.yesterday);
    b.week = round2(b.week);
  }
  const topSellers = [...products.values()]
    .map((p) => ({ ...p, sales: round2(p.sales) }))
    .sort((a, b) => b.sales - a.sales)
    .slice(0, 5);
  return { retail, wholesale, topSellers };
}

const num = (v: CellValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);

/** Units on Ordered PO lines per SKU and warehouse (the old "Incoming" columns). */
export function orderedIncoming(poLines: Values[]): Map<string, { us: number; nl: number }> {
  const out = new Map<string, { us: number; nl: number }>();
  for (const l of poLines) {
    if (l.status !== "Ordered") continue;
    const sku = String(l.sku ?? "").trim();
    if (!sku) continue;
    const cur = out.get(sku) ?? { us: 0, nl: 0 };
    const left = outstanding(l);
    cur.us += left.us;
    cur.nl += left.nl;
    out.set(sku, cur);
  }
  return out;
}

export function lowCoverAlerts(stock: Values[], poLines: Values[], thresholdDays = 90, limit = 10) {
  const incoming = orderedIncoming(poLines);
  const us: LowCover[] = [];
  const nl: LowCover[] = [];
  for (const r of stock) {
    const sku = String(r.sku ?? "");
    if (!sku) continue;
    const name = String(r.name ?? "");
    const inc = incoming.get(sku) ?? { us: 0, nl: 0 };
    // New products count sales from their launch (launch-sales.ts); under a week is too thin to alert on.
    const salesDays = salesDaysOf(r.salesDays);
    if (isLowData(salesDays)) continue;
    for (const [list, avail, sales, inco] of [
      [us, num(r.usAvailable), num(r.usSales90), inc.us],
      [nl, num(r.nlAvailable), num(r.nlSales90), inc.nl],
    ] as const) {
      if (sales <= 0) continue;
      const days = avail / dailyRate(sales, salesDays);
      if (days < thresholdDays) list.push({ sku, name, available: avail, incoming: inco, sales90: sales, days });
    }
  }
  const by = (a: LowCover, b: LowCover) => a.days - b.days;
  return { us: us.sort(by).slice(0, limit), nl: nl.sort(by).slice(0, limit), thresholdDays };
}

export interface WeeklyProduct {
  name: string;
  totalQty: number;
  totalSales: number;
  usQty: number;
  euQty: number;
  otherQty: number;
  prevSales: number;
}

export interface WeeklyReport {
  kind: "weekly";
  start: string;
  end: string;
  top: WeeklyProduct[];
  generatedAt: string;
}

export function weeklySummary(orders: ShopifyOrder[], wholesaleIds: Set<string>, weeks: ReturnType<typeof previousWeeks>, tz: string): WeeklyProduct[] {
  const cur = new Map<string, WeeklyProduct>();
  const prev = new Map<string, number>();
  for (const o of orders) {
    if (o.customer?.id && wholesaleIds.has(o.customer.id)) continue;
    const day = dateInZone(new Date(o.createdAt), tz);
    const country = (o.shippingAddress?.countryCodeV2 || "US").toUpperCase();
    for (const li of o.lineItems?.nodes ?? []) {
      const name = li.variant?.product?.title || li.name || "Unknown Product";
      const sales = money(li.discountedTotalSet?.shopMoney?.amount);
      const qty = li.quantity || 0;
      if (day >= weeks.start && day <= weeks.end) {
        const p = cur.get(name) ?? { name, totalQty: 0, totalSales: 0, usQty: 0, euQty: 0, otherQty: 0, prevSales: 0 };
        p.totalQty += qty;
        p.totalSales += sales;
        if (country === "US") p.usQty += qty;
        else if (EU_COUNTRY_CODES.has(country)) p.euQty += qty;
        else p.otherQty += qty;
        cur.set(name, p);
      } else if (day >= weeks.prevStart && day <= weeks.prevEnd) {
        prev.set(name, (prev.get(name) ?? 0) + sales);
      }
    }
  }
  return [...cur.values()]
    .map((p) => ({ ...p, totalSales: round2(p.totalSales), prevSales: round2(prev.get(p.name) ?? 0) }))
    .sort((a, b) => b.totalSales - a.totalSales)
    .slice(0, 10);
}

// ---------------------------------------------------------------------------
// Email HTML. Inline styles only (email clients ignore <style>).

export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export const usd = (x: number) => x.toLocaleString("en-US", { style: "currency", currency: "USD" });

const H3 = 'style="margin:25px 0 10px;text-transform:uppercase;font-size:15px;color:#930519"';
const P = 'style="margin:5px 0"';

function lowCoverHtml(list: LowCover[], region: string, threshold: number, appUrl?: string): string {
  if (!list.length) return `<li>None (all SKUs with 90d ${region}-fulfilled sales have ≥ ${threshold} days of ${region} inventory).</li>`;
  return list
    .map(
      (i) =>
        `<li>${escapeHtml(i.name)} (${appUrl ? `<a href="${escapeHtml(`${appUrl.replace(/\/$/, "")}/products/${encodeURIComponent(i.sku)}`)}">${escapeHtml(i.sku)}</a>` : escapeHtml(i.sku)}) – ~${i.days.toFixed(0)} days cover (Avail: ${i.available}, On order: ${i.incoming}, 90d sales: ${i.sales90})</li>`,
    )
    .join("");
}

export function dailyEmailHtml(r: DailyReport, appUrl?: string): string {
  const top = r.topSellers.length
    ? r.topSellers
        .map((p, i) => `${i + 1}. ${escapeHtml(p.name)} (${escapeHtml(p.sku)})<br>&nbsp;&nbsp;• Sales: ${usd(p.sales)}<br>&nbsp;&nbsp;• Units: ${p.qty}`)
        .join("<br><br>")
    : "No retail sales.";
  const k = r.kpis;
  const kpis = k
    ? `<h3 ${H3}>Inventory &amp; POs</h3>
<p ${P}><strong>SKUs to order now:</strong> ${k.skusToOrder} (${k.aSkusToOrder} A tier)</p>
<p ${P}><strong>Stockout risk (${escapeHtml(k.stockoutRule ?? "runs out before a reorder could arrive")}):</strong> ${k.stockoutRisk.length}${k.stockoutRisk.length ? ` – ${escapeHtml(k.stockoutRisk.slice(0, 10).join(", "))}${k.stockoutRisk.length > 10 ? "…" : ""}` : ""}</p>
<p ${P}><strong>Open POs:</strong> ${k.openPos} (${usd(k.openPoValue)} landed, ${k.openPoUnits.toLocaleString("en-US")} units)</p>
<p ${P}><strong>Overdue POs:</strong> ${k.overduePos.length ? escapeHtml(k.overduePos.join(", ")) : "None"}</p>
<p ${P}><strong>Inventory on hand (at COGS):</strong> ${usd(k.inventoryValue)} (${k.inventoryUnits.toLocaleString("en-US")} units)</p>`
    : "";
  return `<html><body style="font-family:Arial,sans-serif;font-size:14px;color:#333;line-height:1.5">
<h2 style="margin-bottom:5px">Avant Climbing – Daily Sales Report</h2>
<p><strong>Unfulfilled orders older than 2 business days: ${r.unfulfilledLate}</strong></p>
<h3 ${H3}>Webstore retail</h3>
<p ${P}><strong>Yesterday (${r.date}) – Total Sales:</strong><br>${usd(r.retail.yesterday)}</p>
<p ${P}><strong>Last 7 Days (${r.weekStart} to ${r.date}) – Total Sales:</strong><br>${usd(r.retail.week)}</p>
<h3 ${H3}>Wholesale</h3>
<p ${P}><strong>Yesterday (${r.date}) – Total Sales:</strong><br>${usd(r.wholesale.yesterday)}</p>
<p ${P}><strong>Last 7 Days (${r.weekStart} to ${r.date}) – Total Sales:</strong><br>${usd(r.wholesale.week)}</p>
<h3 ${H3}>Top 5 best sellers (last 7 days – retail only, ranked by sales)</h3>
<div style="margin-bottom:25px">${top}</div>
<hr style="border:0;border-top:1px solid #ccc;margin:20px 0">
<h3 style="font-size:16px;margin-bottom:10px">SKUs with &lt; ${r.lowCover.thresholdDays} days of US inventory (based on last 90 days US-fulfilled sales)</h3>
<ul style="padding-left:20px;margin-bottom:25px">${lowCoverHtml(r.lowCover.us, "US", r.lowCover.thresholdDays, appUrl)}</ul>
<h3 style="font-size:16px;margin-bottom:10px">SKUs with &lt; ${r.lowCover.thresholdDays} days of NL inventory (based on last 90 days NL-fulfilled sales)</h3>
<ul style="padding-left:20px">${lowCoverHtml(r.lowCover.nl, "NL", r.lowCover.thresholdDays, appUrl)}</ul>
${kpis}
<hr style="border:0;border-top:1px solid #ccc;margin:20px 0">
<p style="color:#777;font-size:12px">Generated automatically by Avant Ops from Shopify orders${appUrl ? ` · <a href="${escapeHtml(appUrl)}">Open the app</a>` : ""}</p>
</body></html>`;
}

export function pct(part: number, total: number): string {
  return total > 0 ? `${((part / total) * 100).toFixed(0)}%` : "0%";
}

export function weekChange(p: WeeklyProduct): { text: string; color: string } {
  if (p.prevSales <= 0) return { text: "New vs last wk", color: "#6b7280" };
  const c = ((p.totalSales - p.prevSales) / p.prevSales) * 100;
  return { text: `${c > 0 ? "+" : ""}${c.toFixed(1)}% vs last wk`, color: c > 0 ? "#16a34a" : c < 0 ? "#dc2626" : "#6b7280" };
}

const SPLIT_US = "#c3091f";
const SPLIT_EU = "#3d3e42";
const SPLIT_OTHER = "#d9d9d6";

/**
 * US / EU share of units as a horizontal bar. Built from table cells with bgcolor so it shows in
 * every mail app (Gmail and Outlook ignore most CSS); the rest of the bar is units not yet fulfilled.
 */
export function splitBar(us: number, eu: number, total: number): string {
  if (!(total > 0)) return "";
  const w = (n: number) => Math.max(0, Math.round((n / total) * 100));
  const usW = Math.min(100, w(us));
  const euW = Math.min(100 - usW, w(eu));
  const rest = 100 - usW - euW;
  const cell = (width: number, color: string) => (width > 0 ? `<td width="${width}%" bgcolor="${color}" style="background:${color};height:10px;line-height:10px;font-size:0">&nbsp;</td>` : "");
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;width:100%;border-radius:3px"><tr>${cell(usW, SPLIT_US)}${cell(euW, SPLIT_EU)}${cell(rest, SPLIT_OTHER)}</tr></table>`;
}

export function weeklyEmailHtml(r: WeeklyReport, appUrl?: string): string {
  const td = 'style="padding:8px;border-bottom:1px solid #eee;vertical-align:top"';
  const rows = r.top.length
    ? r.top
        .map((p, i) => {
          const ch = weekChange(p);
          const first = `style="padding:8px;border-bottom:1px solid #eee;vertical-align:top" rowspan="2"`;
          const top = 'style="padding:8px 8px 2px;vertical-align:top"';
          return `<tr><td ${first}>${i + 1}</td><td ${first}><strong>${escapeHtml(p.name)}</strong></td>
<td ${first}><strong>${usd(p.totalSales)}</strong><br><span style="color:#6b7280">${p.totalQty} units</span><br><span style="color:${ch.color}">${ch.text}</span></td>
<td ${top}><strong>${pct(p.usQty, p.totalQty)}</strong></td><td ${top}><strong>${pct(p.euQty, p.totalQty)}</strong></td></tr>
<tr><td colspan="2" style="padding:0 8px 10px;border-bottom:1px solid #eee;vertical-align:top">${splitBar(p.usQty, p.euQty, p.totalQty)}</td></tr>`;
        })
        .join("")
    : `<tr><td colspan="5" ${td}>No retail sales found for this period.</td></tr>`;
  const th = 'style="text-align:left;padding:8px;border-bottom:2px solid #333"';
  return `<html><body style="font-family:Arial,sans-serif;font-size:14px;color:#333;line-height:1.5">
<h2 style="margin-bottom:5px">Avant Climbing – Weekly Retail Sales Report</h2>
<p>Reporting Period (Mon–Sun): <strong>${r.start}</strong> to <strong>${r.end}</strong></p>
<hr style="border:0;border-top:1px solid #ccc;margin:20px 0">
<h3 ${H3}>Top 10 best sellers (ranked by total sales dollars)</h3>
<p style="margin:0 0 8px;font-size:12px;color:#6b7280">Bar: <span style="color:${SPLIT_US}">■</span> US &nbsp;<span style="color:${SPLIT_EU}">■</span> EU &nbsp;<span style="color:${SPLIT_OTHER}">■</span> not yet fulfilled / other</p>
<table style="border-collapse:collapse;width:100%"><thead><tr><th ${th}>#</th><th ${th}>Product</th><th ${th}>Total Sales</th><th ${th}>US Split</th><th ${th}>EU Split</th></tr></thead>
<tbody>${rows}</tbody></table>
<hr style="border:0;border-top:1px solid #ccc;margin:20px 0">
<p style="color:#777;font-size:12px">Generated automatically by Avant Ops for Marketing from Shopify retail orders${appUrl ? ` · <a href="${escapeHtml(appUrl)}">Open the app</a>` : ""}</p>
</body></html>`;
}

export function parseRecipients(s: string): string[] {
  return s
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
}

/**
 * Days each open order has waited, and whether it's past the 2-business-day mark, longest wait
 * first. Home, the daily email and the Unfulfilled orders page all count "late" with this, so
 * the numbers always agree.
 */
export function ageUnfulfilled<T extends { createdAt: string }>(orders: T[], tz: string, now: Date): (T & { days: number; late: boolean })[] {
  const lateBefore = subtractBusinessDays(dateInZone(now, tz), 2);
  return orders
    .map((o) => ({ ...o, days: Math.floor((now.getTime() - Date.parse(o.createdAt)) / 86_400_000), late: dateInZone(new Date(o.createdAt), tz) < lateBefore }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
