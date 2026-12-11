/** Builds, saves and emails the daily and weekly sales reports (see src/lib/reports.ts). */
import { poLines as poLinesTable, reports } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import { loadInventory, readStock } from "../inventory-data";
import { computeKpis } from "../kpis";
import type { Mailer } from "../mail";
import { readSettings } from "../records";
import {
  type DailyReport,
  type WeeklyReport,
  dailyEmailHtml,
  dateInZone,
  lowCoverAlerts,
  parseRecipients,
  previousWeeks,
  reportTimeZone,
  salesSummary,
  shiftDate,
  subtractBusinessDays,
  ageUnfulfilled,
  weeklyEmailHtml,
  weeklySummary,
} from "../reports";
import { listUnfulfilled, fetchCustomerIdsWithTag, fetchOrders, type ShopifyClient } from "../shopify";

const appUrl = () => process.env.APP_URL;

async function saveReport(db: SheetsDb, id: string, kind: string, period: string, emailedTo: string, data: unknown) {
  await db.ensureTables([reports]);
  const existing = (await db.readTable(reports)).find((r) => r.values.id === id);
  const values = { kind, period, createdAt: new Date().toISOString(), emailedTo, data: JSON.stringify(data) };
  if (existing) await db.updateFields(reports, existing, values);
  else await db.appendRows(reports, [{ id, ...values }]);
}

export async function buildDailyReport(db: SheetsDb, shopify: ShopifyClient, now = new Date()): Promise<DailyReport> {
  const tz = reportTimeZone();
  const today = dateInZone(now, tz);
  const yesterday = shiftDate(today, -1);
  const weekStart = shiftDate(yesterday, -6);
  const s = (await readSettings(db)).values;
  const [wholesaleIds, orders, unfulfilledLate, { stock }, lines, inv] = await Promise.all([
    fetchCustomerIdsWithTag(shopify, s["shopify.wholesaleTag"]),
    fetchOrders(shopify, weekStart, yesterday),
    listUnfulfilled(shopify).then((list) => ageUnfulfilled(list, tz, now).filter((o) => o.late).length),
    readStock(db),
    db.readTable(poLinesTable),
    loadInventory(db),
  ]);
  const sales = salesSummary(orders, wholesaleIds, yesterday, weekStart, tz);
  const threshold = Number(s["report.lowCoverDays"]) || 90;
  return {
    kind: "daily",
    date: yesterday,
    weekStart,
    ...sales,
    unfulfilledLate,
    unfulfilledBefore: subtractBusinessDays(today, 2),
    lowCover: lowCoverAlerts(stock.map((r) => r.values), lines.map((r) => r.values), threshold),
    kpis: computeKpis(inv.poLines.map((r) => r.values), inv.rows, inv.products.map((r) => r.values), today, inv.settings),
    generatedAt: now.toISOString(),
  };
}

export async function dailyReportJob(db: SheetsDb, shopify: ShopifyClient, mailer: Mailer | null, now = new Date()): Promise<string> {
  const r = await buildDailyReport(db, shopify, now);
  const to = parseRecipients((await readSettings(db)).values["report.dailyTo"]);
  if (mailer && to.length) {
    await mailer.send({ to, subject: `Avant Climbing – Daily Sales Report (${r.date})`, html: dailyEmailHtml(r, appUrl()) });
  }
  await saveReport(db, `daily-${r.date}`, "daily", r.date, mailer ? to.join(", ") : "", r);
  return `Daily report for ${r.date}: retail $${r.retail.yesterday} (7d $${r.retail.week}), wholesale $${r.wholesale.yesterday}; ${
    mailer && to.length ? `emailed to ${to.join(", ")}` : "not emailed"
  }.`;
}

export async function weeklyReportJob(db: SheetsDb, shopify: ShopifyClient, mailer: Mailer | null, now = new Date()): Promise<string> {
  const tz = reportTimeZone();
  const weeks = previousWeeks(dateInZone(now, tz));
  const s = (await readSettings(db)).values;
  const [wholesaleIds, orders] = await Promise.all([
    fetchCustomerIdsWithTag(shopify, s["shopify.wholesaleTag"]),
    fetchOrders(shopify, weeks.prevStart, weeks.end),
  ]);
  const r: WeeklyReport = { kind: "weekly", start: weeks.start, end: weeks.end, top: weeklySummary(orders, wholesaleIds, weeks, tz), generatedAt: now.toISOString() };
  const to = parseRecipients(s["report.weeklyTo"]);
  if (mailer && to.length) {
    await mailer.send({ to, subject: `Avant Climbing – Weekly Retail Sales Report (${r.start} to ${r.end})`, html: weeklyEmailHtml(r, appUrl()) });
  }
  await saveReport(db, `weekly-${r.start}`, "weekly", `${r.start} to ${r.end}`, mailer ? to.join(", ") : "", r);
  return `Weekly report ${r.start} to ${r.end}: ${r.top.length} products; ${mailer && to.length ? `emailed to ${to.join(", ")}` : "not emailed"}.`;
}

/** Latest saved daily report, for the home screen. */
export async function latestDailyReport(db: SheetsDb): Promise<DailyReport | null> {
  const rows = (await db.readTableIfExists(reports)).filter((r) => r.values.kind === "daily");
  const last = rows.sort((a, b) => String(a.values.period).localeCompare(String(b.values.period))).pop();
  if (!last) return null;
  try {
    return JSON.parse(String(last.values.data)) as DailyReport;
  } catch {
    return null;
  }
}

/** Builds last month's monthly report as a Draft, once (it's emailed when someone marks it final). */
export async function monthlyReportJob(db: SheetsDb, shopify: ShopifyClient, now = new Date()): Promise<string> {
  const { buildMonthlyReport, lastMonth, monthLabel } = await import("../monthly-report");
  const tz = reportTimeZone();
  const month = lastMonth(now, tz);
  const s = (await readSettings(db)).values;
  const wholesaleIds = await fetchCustomerIdsWithTag(shopify, s["shopify.wholesaleTag"]);
  const data = await buildMonthlyReport({ db, shopify, month, wholesaleIds, categories: s["report.categories"], tz, now });
  return `Monthly report for ${monthLabel(month)} drafted: retail $${data.retail.sales}, wholesale $${data.wholesale.sales}. Add the key takeaways and mark it final on Finance → Monthly report.`;
}

/** True once last month's report exists (draft or final), so the morning run stops building it. */
export async function monthlyReportDone(db: SheetsDb, now = new Date()): Promise<boolean> {
  const { lastMonth, readMonthlyReports } = await import("../monthly-report");
  const month = lastMonth(now, reportTimeZone());
  return (await readMonthlyReports(db)).some((r) => r.month === month);
}
