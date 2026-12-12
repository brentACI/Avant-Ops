/**
 * QuickBooks Online reports for Finance → P&L and Balance sheet (read only). QuickBooks returns a
 * report as nested sections; flattenReport turns that into plain rows (label, depth, amounts) that a
 * table can show as is.
 */
import { qbGet } from "./quickbooks";

interface QbCol { value?: string; id?: string }
interface QbRow {
  type?: "Section" | "Data";
  group?: string;
  Header?: { ColData?: QbCol[] };
  ColData?: QbCol[];
  Rows?: { Row?: QbRow[] };
  Summary?: { ColData?: QbCol[] };
}
export interface QbReport {
  Header?: { ReportName?: string; StartPeriod?: string; EndPeriod?: string; Currency?: string; Time?: string };
  Columns?: { Column?: { ColTitle?: string; ColType?: string }[] };
  Rows?: { Row?: QbRow[] };
}

export interface ReportRow {
  label: string;
  depth: number;
  kind: "section" | "data" | "total";
  /** One amount per column after the label; null where QuickBooks left it blank. */
  amounts: (number | null)[];
  /** Totals QuickBooks calls out on its own (Gross Profit, Net Income, Total Assets, ...). */
  key: boolean;
}

export interface FlatReport {
  name: string;
  columns: string[];
  rows: ReportRow[];
  period: string;
}

const amount = (c: QbCol | undefined): number | null => {
  const v = c?.value?.trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Groups QuickBooks marks as headline lines of a report. */
const KEY_GROUPS = new Set(["GrossProfit", "NetOperatingIncome", "NetIncome", "TotalAssets", "TotalLiabilitiesAndEquity", "Income", "Expenses", "COGS"]);

export function flattenReport(r: QbReport): FlatReport {
  const columns = (r.Columns?.Column ?? []).slice(1).map((c) => c.ColTitle?.trim() || "");
  const rows: ReportRow[] = [];
  const walk = (list: QbRow[] | undefined, depth: number) => {
    for (const row of list ?? []) {
      const key = !!row.group && KEY_GROUPS.has(row.group);
      if (row.type === "Section" || row.Rows || row.Header || row.Summary) {
        const head = row.Header?.ColData;
        const children = row.Rows?.Row ?? [];
        if (head?.[0]?.value) rows.push({ label: head[0].value, depth, kind: "section", amounts: head.slice(1).map(amount), key: false });
        walk(children, depth + 1);
        const sum = row.Summary?.ColData;
        if (sum?.[0]?.value) rows.push({ label: sum[0].value, depth, kind: "total", amounts: sum.slice(1).map(amount), key });
      } else if (row.ColData?.length) {
        rows.push({ label: row.ColData[0]?.value ?? "", depth, kind: "data", amounts: row.ColData.slice(1).map(amount), key: false });
      }
    }
  };
  walk(r.Rows?.Row, 0);
  const h = r.Header ?? {};
  return { name: h.ReportName ?? "", columns, rows, period: [h.StartPeriod, h.EndPeriod].filter(Boolean).join(" to ") };
}

/** "YYYY-MM-DD" for a date in a time zone. */
export function dayIn(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** The first day of the month `back` months before the month of `today` ("YYYY-MM-DD"). */
export function monthStart(today: string, back: number): string {
  const [y, m] = today.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return d.toISOString().slice(0, 10);
}

/** The last day of the month before `today`'s month. */
export function lastMonthEnd(today: string): string {
  const [y, m] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
}

/** Profit and loss by month: the 12 full months before this one, plus a Total column. Accrual basis. */
export async function profitAndLoss(today: string, get = qbGet<QbReport>): Promise<FlatReport> {
  const q = new URLSearchParams({ start_date: monthStart(today, 12), end_date: lastMonthEnd(today), summarize_column_by: "Month", accounting_method: "Accrual", minorversion: "75" });
  return flattenReport(await get(`reports/ProfitAndLoss?${q}`));
}

/** One-column P&L for the 12 full months before the last 12 (for Home's year-over-year change). */
export async function priorYearProfitAndLoss(today: string, get = qbGet<QbReport>): Promise<FlatReport> {
  const q = new URLSearchParams({ start_date: monthStart(today, 24), end_date: lastMonthEnd(monthStart(today, 12)), summarize_column_by: "Total", accounting_method: "Accrual", minorversion: "75" });
  return flattenReport(await get(`reports/ProfitAndLoss?${q}`));
}

/** Balance sheet at the end of each of the last 12 full months (so trends show), plus today. */
export async function balanceSheet(today: string, get = qbGet<QbReport>): Promise<FlatReport> {
  const q = new URLSearchParams({ start_date: monthStart(today, 12), end_date: today, summarize_column_by: "Month", accounting_method: "Accrual", minorversion: "75" });
  return flattenReport(await get(`reports/BalanceSheet?${q}`));
}

/** Reports kept 10 minutes per server: QuickBooks reports take a second or two. Shared by Finance and Home. */
const cache = new Map<string, { at: number; value: Promise<FlatReport> }>();
export function cachedReport(kind: "pl" | "bs" | "pl-prior", today: string): Promise<FlatReport> {
  const key = `${kind}|${today}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const value = (kind === "pl" ? profitAndLoss : kind === "bs" ? balanceSheet : priorYearProfitAndLoss)(today);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

export interface FinancePeriod {
  /** Column title, e.g. "Nov 2026" or "Total". */
  label: string;
  /** Gross receipts: QuickBooks Total Income. Shown as "Product sales". */
  sales: number;
  netIncome: number;
  /** Net income / sales, or null when there were no sales. */
  margin: number | null;
}

/**
 * Home's finance tiles from the monthly P&L: last full month (the column before Total) and the
 * last 12 months (Total). Null when the report has no Total Income or Net Income line.
 */
export function financeKpis(r: FlatReport): { lastMonth: FinancePeriod; prevMonth: FinancePeriod | null; last12: FinancePeriod } | null {
  const find = (label: string) => r.rows.find((x) => x.kind === "total" && x.label.trim().toLowerCase() === label);
  const income = find("total income");
  const net = find("net income");
  const total = r.columns.findIndex((c) => c.toLowerCase() === "total");
  if (!income || !net || total < 1) return null;
  const at = (i: number): FinancePeriod => {
    const sales = income.amounts[i] ?? 0;
    const netIncome = net.amounts[i] ?? 0;
    return { label: r.columns[i], sales, netIncome, margin: sales ? netIncome / sales : null };
  };
  return { lastMonth: at(total - 1), prevMonth: total >= 2 ? at(total - 2) : null, last12: at(total) };
}

/**
 * Net margin for each month column of the P&L (every column except Total), for Finance → P&L's
 * chart. Same Total Income and Net Income lines as the table. Empty when either line is missing.
 */
export function monthlyMargins(r: FlatReport): FinancePeriod[] {
  const find = (label: string) => r.rows.find((x) => x.kind === "total" && x.label.trim().toLowerCase() === label);
  const income = find("total income");
  const net = find("net income");
  if (!income || !net) return [];
  return r.columns.flatMap((label, i) => {
    if (label.toLowerCase() === "total") return [];
    const sales = income.amounts[i] ?? 0;
    const netIncome = net.amounts[i] ?? 0;
    return [{ label, sales, netIncome, margin: sales ? netIncome / sales : null }];
  });
}

/** A report's last Total Income amount (the Total column), or null. */
export function totalIncome(r: FlatReport): number | null {
  const row = r.rows.find((x) => x.kind === "total" && x.label.trim().toLowerCase() === "total income");
  const a = row?.amounts ?? [];
  return a.length ? (a[a.length - 1] ?? 0) : null;
}

/** Change from `prev` to `cur` as a fraction (0.12 = +12%), or null when there's nothing to compare with. */
export function change(cur: number, prev: number | null | undefined): number | null {
  return prev && prev > 0 ? (cur - prev) / prev : null;
}

/** A small made-up report for demo mode (DEMO_DATA=1), shaped like QuickBooks's. */
export function demoReport(kind: "pl" | "bs", today: string): FlatReport {
  const months = Array.from({ length: 12 }, (_, i) => monthStart(today, 12 - i)).map((d) =>
    new Date(`${d}T12:00:00Z`).toLocaleString("en-US", { month: "short", year: "numeric", timeZone: "UTC" }),
  );
  const series = (base: number, step: number) => months.map((_, i) => Math.round((base + step * i + (i % 3) * base * 0.08) * 100) / 100);
  const sumCols = (...rs: number[][]) => rs[0].map((_, i) => Math.round(rs.reduce((t, r) => t + r[i], 0) * 100) / 100);
  const withTotal = (a: number[]) => (kind === "pl" ? [...a, Math.round(a.reduce((t, x) => t + x, 0) * 100) / 100] : a);
  const row = (label: string, depth: number, kind2: ReportRow["kind"], a: number[], key = false): ReportRow => ({ label, depth, kind: kind2, amounts: withTotal(a), key });
  if (kind === "pl") {
    const retail = series(21000, 400), wholesale = series(6000, 150), cogs = series(8200, 150), ship = series(3100, 60), ads = series(4200, 90), soft = series(900, 5);
    const income = sumCols(retail, wholesale), cost = sumCols(cogs), gross = income.map((x, i) => Math.round((x - cost[i]) * 100) / 100);
    const exp = sumCols(ship, ads, soft), net = gross.map((x, i) => Math.round((x - exp[i]) * 100) / 100);
    return {
      name: "Profit and Loss",
      columns: [...months, "Total"],
      period: `${monthStart(today, 12)} to ${lastMonthEnd(today)}`,
      rows: [
        row("Income", 0, "section", []), row("Sales - Retail", 1, "data", retail), row("Sales - Wholesale", 1, "data", wholesale), row("Total Income", 0, "total", income, true),
        row("Cost of Goods Sold", 0, "section", []), row("Product cost", 1, "data", cogs), row("Total Cost of Goods Sold", 0, "total", cost, true),
        row("Gross Profit", 0, "total", gross, true),
        row("Expenses", 0, "section", []), row("Fulfillment and shipping", 1, "data", ship), row("Advertising", 1, "data", ads), row("Software", 1, "data", soft), row("Total Expenses", 0, "total", exp, true),
        row("Net Income", 0, "total", net, true),
      ].map((r) => (r.kind === "section" ? { ...r, amounts: [] } : r)),
    };
  }
  const cash = series(48000, 1800), inv = series(92000, -900), ar = series(7000, 120), ap = series(11000, 80), card = series(3500, 40);
  const assets = sumCols(cash, inv, ar), liab = sumCols(ap, card), equity = assets.map((x, i) => Math.round((x - liab[i]) * 100) / 100);
  return {
    name: "Balance Sheet",
    columns: months,
    period: `${monthStart(today, 12)} to ${today}`,
    rows: [
      row("ASSETS", 0, "section", []), row("Checking", 1, "data", cash), row("Inventory Asset", 1, "data", inv), row("Accounts Receivable", 1, "data", ar), row("TOTAL ASSETS", 0, "total", assets, true),
      row("LIABILITIES AND EQUITY", 0, "section", []), row("Accounts Payable", 1, "data", ap), row("Credit Card", 1, "data", card), row("Total Liabilities", 1, "total", liab), row("Equity", 1, "data", equity), row("TOTAL LIABILITIES AND EQUITY", 0, "total", sumCols(liab, equity), true),
    ].map((r) => (r.kind === "section" ? { ...r, amounts: [] } : r)),
  };
}
