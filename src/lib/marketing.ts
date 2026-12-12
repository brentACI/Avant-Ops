/**
 * Marketing weekly metrics (roadmap phase 14), replacing the "Avant Weekly Metrics Tracker" sheet.
 *
 * - Weeks run Monday–Sunday in the report time zone, keyed by the Monday (YYYY-MM-DD).
 * - Each Monday last week opens for Marketing to fill in. It's due Wednesday 4 pm.
 * - Retail sales, orders, first-time customers and AOV come from Shopify: orders over $0 from
 *   customers without a wholesale tag (the same rule as the sales reports).
 * - MD cost = monthly pay × multiplier ÷ 4, frozen on the row when the week is submitted.
 * - Total cost = ad spend + MD cost + hardware + talent. % of sales target < 15 %, CAC target < $15.
 * - Monthly bonus = 1 % × (month retail sales − month marketing cost). A week belongs to the
 *   month its Thursday falls in, like the sheet's monthly rows.
 *
 * Everything here is pure so it's unit tested; the page and actions fetch the data.
 */
import type { CellValue } from "@/schema/types";
import type { MarketingOrder } from "./shopify";
import { dateInZone, escapeHtml, previousWeeks, shiftDate, usd } from "./reports";

type Values = Record<string, CellValue>;

export const TARGET_PCT = 0.15;
export const TARGET_CAC = 15;
/** Ad ROAS target (Brent, 2026-12-11): 4 or more is green, under 4 is red. */
export const TARGET_ROAS = 4;
/** ROAS colors (Brent, 2026-12-11): under 4 red, 4 to 6 yellow, 6 and up green. */
export const GREAT_ROAS = 6;
export const roasTone = (r: number): "hit" | "mid" | "miss" => (r >= GREAT_ROAS ? "hit" : r >= TARGET_ROAS ? "mid" : "miss");
/** Weekly content cadence from the Marketing Director role: 3 reels, 1 photo post, 4 newsletters a month (1 a week). */
export const CONTENT_TARGETS = { reels: 3, photos: 1, emails: 1 } as const;
export const BONUS_RATE = 0.01;

/** Fields Marketing types in, in form order. */
export const ENTERED_FIELDS = [
  { key: "reels", label: "Reels", money: false },
  { key: "photos", label: "Photos", money: false },
  { key: "emails", label: "Emails", money: false },
  { key: "fbReach", label: "FB reach", money: false },
  { key: "igReach", label: "IG reach", money: false },
  { key: "adSpend", label: "Total ad spend ($)", money: true },
  { key: "roas", label: "ROAS average", money: false },
  { key: "hardware", label: "Hardware, shooting gear ($)", money: true },
  { key: "talent", label: "Talent, contractors & other ($)", money: true },
] as const;

export const AUTO_FIELDS = ["retailSales", "retailOrders", "firstTimeCustomers", "aov"] as const;

const num = (v: CellValue | undefined): number => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const round2 = (x: number) => Math.round(x * 100) / 100;

/** Monday of the week a date falls in. */
export function weekStartOf(date: string): string {
  const w = new Date(`${date}T12:00:00Z`).getUTCDay();
  return shiftDate(date, -((w + 6) % 7));
}

/** The week Marketing should be filling in now: last Monday–Sunday. */
export function currentEntryWeek(today: string): string {
  return previousWeeks(today).start;
}

export const weekEnd = (weekStart: string) => shiftDate(weekStart, 6);

/** Wednesday after the week, at 4 pm local time. */
export const dueDate = (weekStart: string) => shiftDate(weekStart, 9);

/** True once the due time (Wednesday 4 pm in `tz`) has passed. */
export function isOverdue(weekStart: string, now: Date, tz: string): boolean {
  const today = dateInZone(now, tz);
  const due = dueDate(weekStart);
  if (today !== due) return today > due;
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(now));
  return hour >= 16;
}

/** ISO week number of a Monday (week 1 holds the year's first Thursday). */
export function isoWeek(weekStart: string): { year: number; week: number } {
  const thursday = new Date(`${shiftDate(weekStart, 3)}T12:00:00Z`);
  const year = thursday.getUTCFullYear();
  const jan1 = new Date(Date.UTC(year, 0, 1, 12));
  return { year, week: Math.floor((thursday.getTime() - jan1.getTime()) / (7 * 86_400_000)) + 1 };
}

/** The month (YYYY-MM) a week counts toward: the month of its Thursday. */
export const weekMonth = (weekStart: string) => shiftDate(weekStart, 3).slice(0, 7);

const SHORT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const shortDate = (date: string) => SHORT.format(new Date(`${date}T12:00:00Z`));
export const weekLabel = (weekStart: string) => `${shortDate(weekStart)} – ${shortDate(weekEnd(weekStart))}`;
export const monthLabel = (month: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-15T12:00:00Z`));

/** Marketing Director cost per week from Settings: pay × multiplier ÷ 4. */
export function mdWeeklyCost(settings: Record<string, string>): number {
  const pay = Number(settings["marketing.mdMonthly"]) || 0;
  const mult = Number(settings["marketing.mdMultiplier"]) || 1;
  return round2((pay * mult) / 4);
}

export interface RetailWeek {
  retailSales: number;
  retailOrders: number;
  firstTimeCustomers: number;
  aov: number | null;
}

/** Retail numbers for one week from Shopify orders (already fetched for at least that range). */
export function retailWeek(orders: MarketingOrder[], wholesaleIds: Set<string>, weekStart: string, tz: string): RetailWeek {
  const end = weekEnd(weekStart);
  let sales = 0;
  let count = 0;
  const firsts = new Set<string>();
  for (const o of orders) {
    const total = parseFloat(o.totalPriceSet?.shopMoney?.amount ?? "0") || 0;
    if (total === 0) continue;
    const day = dateInZone(new Date(o.createdAt), tz);
    if (day < weekStart || day > end) continue;
    if (o.customer && wholesaleIds.has(o.customer.id)) continue;
    sales += total;
    count++;
    if (o.customer && o.customer.orders.nodes[0]?.id === o.id) firsts.add(o.customer.id);
  }
  return { retailSales: round2(sales), retailOrders: count, firstTimeCustomers: firsts.size, aov: count ? round2(sales / count) : null };
}

export interface Derived {
  mdCost: number;
  totalCost: number;
  pctOfSales: number | null;
  cac: number | null;
}

/** Calculated columns. `mdCost` comes from the row once submitted, otherwise from Settings. */
export function derive(row: Values, mdCostNow: number): Derived {
  const mdCost = row.mdCost != null && row.mdCost !== "" ? num(row.mdCost) : mdCostNow;
  const totalCost = round2(num(row.adSpend) + mdCost + num(row.hardware) + num(row.talent));
  const sales = num(row.retailSales);
  const firsts = num(row.firstTimeCustomers);
  return { mdCost, totalCost, pctOfSales: sales ? totalCost / sales : null, cac: firsts ? round2(totalCost / firsts) : null };
}

export interface MonthTotal {
  month: string;
  weeks: number;
  sales: number;
  cost: number;
  bonus: number;
  /** False while a week of the month is still open, so the bonus may still change. */
  complete: boolean;
}

/** Monthly bonus rows, newest first. A month is complete once all weeks whose Thursday is in it are submitted. */
export function monthlyBonus(rows: Values[], mdCostNow: number): MonthTotal[] {
  const by = new Map<string, MonthTotal>();
  for (const r of rows) {
    const start = String(r.weekStart ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) continue;
    const month = weekMonth(start);
    const m = by.get(month) ?? { month, weeks: 0, sales: 0, cost: 0, bonus: 0, complete: true };
    m.weeks++;
    m.sales += num(r.retailSales);
    m.cost += derive(r, mdCostNow).totalCost;
    if (!r.submittedAt) m.complete = false;
    by.set(month, m);
  }
  return [...by.values()]
    .map((m) => {
      // Every Monday whose Thursday is in the month must be there.
      const first = weekStartOf(`${m.month}-01`);
      let expected = 0;
      for (let d = first; d.slice(0, 7) <= m.month; d = shiftDate(d, 7)) if (weekMonth(d) === m.month) expected++;
      const sales = round2(m.sales);
      const cost = round2(m.cost);
      return { ...m, sales, cost, bonus: round2(Math.max(0, sales - cost) * BONUS_RATE), complete: m.complete && m.weeks >= expected };
    })
    .sort((a, b) => b.month.localeCompare(a.month));
}

export interface Rolling {
  /** Monday of the oldest week and Sunday of the newest. */
  from: string;
  to: string;
  weeks: number;
  sales: number;
  cost: number;
  firstTime: number;
  pctOfSales: number | null;
  cac: number | null;
  /** Ad ROAS weighted by ad spend (a plain average when there was no spend). */
  roas: number | null;
}

/**
 * The headline numbers over a rolling 4 weeks: the 4 most recent SUBMITTED weeks (a draft week's
 * spend may still be missing, so it would flatter the numbers). Null before any week is submitted.
 */
export function rollingWeeks(rows: Values[], mdCostNow: number, n = 4): Rolling | null {
  const done = rows
    .filter((r) => r.submittedAt && /^\d{4}-\d{2}-\d{2}$/.test(String(r.weekStart ?? "")))
    .sort((a, b) => String(b.weekStart).localeCompare(String(a.weekStart)))
    .slice(0, n);
  if (!done.length) return null;
  const sales = round2(done.reduce((t, r) => t + num(r.retailSales), 0));
  const cost = round2(done.reduce((t, r) => t + derive(r, mdCostNow).totalCost, 0));
  const firstTime = done.reduce((t, r) => t + num(r.firstTimeCustomers), 0);
  const withRoas = done.filter((r) => r.roas != null && r.roas !== "");
  const spend = withRoas.reduce((t, r) => t + num(r.adSpend), 0);
  const roas = !withRoas.length
    ? null
    : spend > 0
      ? withRoas.reduce((t, r) => t + num(r.roas) * num(r.adSpend), 0) / spend
      : withRoas.reduce((t, r) => t + num(r.roas), 0) / withRoas.length;
  return {
    from: String(done[done.length - 1].weekStart),
    to: weekEnd(String(done[0].weekStart)),
    weeks: done.length,
    sales,
    cost,
    firstTime,
    pctOfSales: sales ? cost / sales : null,
    cac: firstTime ? round2(cost / firstTime) : null,
    roas,
  };
}

/** Weeks Marketing still has to submit: last week plus any older week saved but never submitted. Oldest first. */
export function pendingWeeks(rows: Values[], today: string): string[] {
  const last = currentEntryWeek(today);
  const out = new Set<string>();
  for (const r of rows) {
    const w = String(r.weekStart ?? "");
    if (!r.submittedAt && w && w <= last) out.add(w);
  }
  if (!rows.some((r) => r.weekStart === last && r.submittedAt)) out.add(last);
  return [...out].sort();
}

/** "FB 1,200 + IG 3,400" style text (or a number) → reach numbers. Used by the sheet import, where J was "=a+b". */
export function splitReach(raw: string): { fbReach: number | null; igReach: number | null } {
  const parts = raw.replace(/^=/, "").split("+").map((p) => Number(p.replace(/[^0-9.]/g, "")));
  if (parts.length === 2 && parts.every((n) => Number.isFinite(n))) return { fbReach: parts[0], igReach: parts[1] };
  const n = Number(raw.replace(/[^0-9.]/g, ""));
  return { fbReach: raw.trim() && Number.isFinite(n) ? n : null, igReach: null };
}

const pctText = (x: number | null) => (x === null ? "–" : `${(x * 100).toFixed(1)}%`);

/** The summary email sent when Marketing submits a week. */
export function summaryEmailHtml(row: Values, d: Derived, month: MonthTotal | undefined, by: string, appUrl?: string): string {
  const start = String(row.weekStart);
  const cell = "padding:4px 10px;border-bottom:1px solid #eee";
  const line = (label: string, value: string, warn = false) =>
    `<tr><td style="${cell}">${escapeHtml(label)}</td><td style="${cell};text-align:right;${warn ? "color:#c3091f;font-weight:bold" : ""}">${escapeHtml(value)}</td></tr>`;
  const n = (k: string) => num(row[k]).toLocaleString("en-US");
  const rows = [
    line("Retail sales", usd(num(row.retailSales))),
    line("Retail orders", n("retailOrders")),
    line("1st-time customers", n("firstTimeCustomers")),
    line("Average order value", row.aov == null || row.aov === "" ? "–" : usd(num(row.aov))),
    line("Reels", n("reels")),
    line("Photos", n("photos")),
    line("Emails", n("emails")),
    line("FB reach", n("fbReach")),
    line("IG reach", n("igReach")),
    line("Ad spend", usd(num(row.adSpend))),
    line(`ROAS average (target ${GREAT_ROAS}+, under ${TARGET_ROAS} is a miss)`, row.roas == null || row.roas === "" ? "–" : String(row.roas), row.roas != null && row.roas !== "" && num(row.roas) < TARGET_ROAS),
    line("MD role cost", usd(d.mdCost)),
    line("Hardware, shooting gear", usd(num(row.hardware))),
    line("Talent, contractors & other", usd(num(row.talent))),
    line("Total marketing cost", usd(d.totalCost)),
    line("% of retail sales (target < 15%)", pctText(d.pctOfSales), d.pctOfSales !== null && d.pctOfSales >= TARGET_PCT),
    line("CAC (target < $15)", d.cac === null ? "–" : usd(d.cac), d.cac !== null && d.cac >= TARGET_CAC),
  ].join("");
  const notes = row.notes ? `<p><b>Notes:</b> ${escapeHtml(row.notes).replace(/\n/g, "<br>")}</p>` : "";
  const bonus = month
    ? `<p>${escapeHtml(monthLabel(month.month))} so far: retail sales ${usd(month.sales)}, marketing cost ${usd(month.cost)}, efficiency bonus ${usd(month.bonus)}${month.complete ? "" : " (month not complete yet)"}.</p>`
    : "";
  const link = appUrl ? `<p><a href="${escapeHtml(appUrl)}/marketing">Open the Marketing tab</a></p>` : "";
  return `<div style="font-family:Arial,sans-serif;font-size:14px">
<h2 style="margin:0 0 4px">Marketing weekly summary</h2>
<p style="margin:0 0 12px;color:#555">Week ${isoWeek(start).week}: ${escapeHtml(weekLabel(start))}, submitted by ${escapeHtml(by)}</p>
<table style="border-collapse:collapse">${rows}</table>${notes}${bonus}${link}</div>`;
}

const IMPORT_KEYS = [
  "retailSales", "retailOrders", "firstTimeCustomers", "aov", "reels", "photos", "emails", "fbReach", "igReach",
  "adSpend", "roas", "mdCost", "hardware", "talent",
] as const;

/**
 * Weeks from a .json export of the old Weekly Metrics Tracker ({ kind: "marketing-weekly", rows: [...] }).
 * Keeps only known columns, numbers as numbers, and Monday week starts.
 */
export function parseMarketingImport(text: string): Values[] {
  const data = JSON.parse(text) as { kind?: string; rows?: unknown };
  if (data.kind !== "marketing-weekly" || !Array.isArray(data.rows)) throw new Error("That isn't a marketing weekly history file.");
  return data.rows.map((raw, i) => {
    const r = raw as Record<string, unknown>;
    const weekStart = String(r.weekStart ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart) || weekStartOf(weekStart) !== weekStart) throw new Error(`Row ${i + 1}: week start ${weekStart || "(blank)"} isn't a Monday.`);
    const out: Values = { weekStart };
    for (const k of IMPORT_KEYS) {
      const v = r[k];
      if (v === null || v === undefined || v === "") out[k] = null;
      else if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
      else throw new Error(`Row ${i + 1}: ${k} isn't a number.`);
    }
    for (const k of ["notes", "submittedAt", "submittedBy"] as const) out[k] = r[k] == null || r[k] === "" ? null : String(r[k]);
    return out;
  });
}

/** "Label | URL" lines from Settings → Marketing quick links. Only https links are kept. */
export function parseLinks(text: string): { label: string; url: string }[] {
  return text
    .split("\n")
    .map((l) => l.split("|").map((s) => s.trim()))
    .filter(([, url]) => url && /^https:\/\//.test(url))
    .map(([label, url]) => ({ label: label || url, url }));
}

/** An icon for a quick link, picked from its address (🔗 when nothing fits). */
export function linkIcon(url: string): string {
  let host = "";
  let path = "";
  try {
    const u = new URL(url);
    host = u.hostname.replace(/^www\./, "");
    path = u.pathname;
  } catch {
    return "🔗";
  }
  const rules: [RegExp, string][] = [
    [/(^|\.)air\.inc$/, "🖼️"],
    [/^ads\.google\.com$/, "📈"],
    [/(^|\.)(facebook|meta)\.com$/, "📣"],
    [/(^|\.)instagram\.com$/, "📸"],
    [/(^|\.)trello\.com$/, "📋"],
    [/(^|\.)(shopify|myshopify)\.com$/, "🛍️"],
    [/(^|\.)canva\.com$/, "🎨"],
    [/(^|\.)(youtube\.com|youtu\.be)$/, "▶️"],
    [/(^|\.)analytics\.google\.com$/, "📊"],
  ];
  for (const [re, icon] of rules) if (re.test(host)) return icon;
  if (host === "docs.google.com") return path.startsWith("/spreadsheets") ? "📊" : path.startsWith("/presentation") ? "📽️" : "📝";
  if (host === "drive.google.com") return "📁";
  if (host === "avantclimbing.com") return "🧗";
  return "🔗";
}

/**
 * Active products for Marketing: only what's public anyway (SKU, name, retail price, barcode).
 * Costs, vendors and lead times stay out, since the Marketing role has no Products access.
 */
export function marketingSkus(rows: Record<string, unknown>[]): { sku: string; name: string; retail: number | null; barcode: string }[] {
  return rows
    .filter((r) => r.status === "Active" && r.sku)
    .map((r) => ({
      sku: String(r.sku),
      name: String(r.name ?? ""),
      retail: r.retailPrice === null || r.retailPrice === undefined || r.retailPrice === "" ? null : Number(r.retailPrice),
      barcode: String(r.unitBarcode ?? ""),
    }))
    .sort((a, b) => a.sku.localeCompare(b.sku, "en", { numeric: true }));
}
