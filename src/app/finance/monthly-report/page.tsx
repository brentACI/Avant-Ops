import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { parseRecipients, reportTimeZone, usd } from "@/lib/reports";
import { MONTH_RE, change, lastMonth, monthLabel, readMonthlyReports, shiftMonth, takeawayLines, type MonthlyData } from "@/lib/monthly-report";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";
import { PrintButton } from "@/components/PrintButton";
import { BuildMonthlyButton, ReopenMonthlyButton, TakeawaysEditor } from "@/components/MonthlyReportForms";

export const metadata: Metadata = { title: "Monthly report" };

export default function MonthlyReportPage({ searchParams }: PageProps<"/finance/monthly-report">) {
  return (
    <section>
      <h1 className="no-print">Finance</h1>
      <div className="no-print"><FinanceNav active="/finance/monthly-report" /></div>
      <Suspense fallback={<p className="muted">Loading the monthly report…</p>}>
        <Report searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const pct = (r: number) => `${(r * 100).toFixed(1)}%`;

async function Report({ searchParams }: { searchParams: PageProps<"/finance/monthly-report">["searchParams"] }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  await io();
  const sp = await searchParams;
  const db = getDb();
  let saved, settings;
  try {
    [saved, { values: settings }] = await Promise.all([readMonthlyReports(db), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const latest = lastMonth(new Date(), reportTimeZone());
  const month = typeof sp.month === "string" && MONTH_RE.test(sp.month) && sp.month <= latest ? sp.month : (saved[0]?.month ?? latest);
  const row = saved.find((r) => r.month === month);
  const canEdit = user.can("finance.edit");
  const recipients = parseRecipients(settings["report.monthlyTo"] ?? "").join(", ");
  const months = Array.from(new Set([latest, ...saved.map((r) => r.month), ...Array.from({ length: 12 }, (_, i) => shiftMonth(latest, -i))])).sort().reverse();

  return (
    <>
      <form className="row-actions no-print" method="get">
        <label htmlFor="month">Month</label>
        <select id="month" name="month" defaultValue={month}>
          {months.map((m) => {
            const r = saved.find((x) => x.month === m);
            return <option key={m} value={m}>{monthLabel(m)}{r ? ` (${r.status})` : ""}</option>;
          })}
        </select>
        <button type="submit" className="secondary">Show</button>
        {row?.data && <PrintButton />}
      </form>

      {!row?.data ? (
        <div className="card">
          <p>No report for {monthLabel(month)} yet. The morning run drafts last month&apos;s report automatically; you can also build it now.</p>
          {canEdit && <BuildMonthlyButton month={month} label="Build from Shopify" />}
        </div>
      ) : (
        <article className="monthly-report">
          <header className="monthly-head">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/avant-logo.png" alt="Avant Climbing" className="monthly-logo" />
            <div>
              <h2>{monthLabel(month)} report</h2>
              <p className="muted small">
                Retail (webstore) and wholesale sales. {row.status === "Final" ? `Final, ${row.finalizedBy} on ${row.finalizedAt.slice(0, 10)}${row.emailedTo ? `, emailed to ${row.emailedTo}` : ""}.` : `Draft, numbers from ${row.builtAt.slice(0, 16).replace("T", " ")} UTC.`}
              </p>
            </div>
            <span className={`pill ${row.status === "Final" ? "pill-closed" : "pill-draft"} no-print`}>{row.status}</span>
          </header>
          {row.status === "Draft" && canEdit && <BuildMonthlyButton month={month} label="Refresh numbers from Shopify" />}
          {row.status === "Final" && user.can("settings.edit") && <ReopenMonthlyButton month={month} />}
          <Numbers data={row.data} />
          <h3>Key takeaways</h3>
          {row.status === "Draft" && canEdit ? (
            <>
              <TakeawaysEditor month={month} initial={row.takeaways} recipients={recipients} />
              <Takeaways text={row.takeaways} className="print-only" />
            </>
          ) : (
            <Takeaways text={row.takeaways} />
          )}
          <Products data={row.data} />
        </article>
      )}
      <p className="muted small no-print">
        Gross profit uses each SKU&apos;s COGS from Products. Categories come from Settings → Automated reports (words in the product title, or SKU prefixes). Sales are after discounts, before shipping and tax.
      </p>
    </>
  );
}

function Takeaways({ text, className }: { text: string; className?: string }) {
  const lines = takeawayLines(text);
  if (!lines.length) return <p className={`muted ${className ?? ""}`}>No takeaways yet.</p>;
  return <ul className={`takeaways ${className ?? ""}`}>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>;
}

function Numbers({ data }: { data: MonthlyData }) {
  const { us, eu, other } = data.regions;
  const total = data.total.sales || 1;
  const vs = (rows: MonthlyData["byMonth"], now: number) => {
    const prev = rows.at(-2);
    const ly = rows.at(-1)?.lastYear;
    return `${change(now, prev?.sales)} vs last month · ${ly == null ? "no data last year" : `${change(now, ly)} vs last year`}`;
  };
  return (
    <>
      <div className="kpis">
        <div className="kpi"><span className="kpi-label">Retail sales</span><strong className="kpi-value">{usd(data.retail.sales)}</strong><span className="kpi-note">{data.retail.orders} order{data.retail.orders === 1 ? "" : "s"} · {vs(data.byMonth, data.retail.sales)}</span></div>
        <div className="kpi"><span className="kpi-label">Wholesale sales</span><strong className="kpi-value">{usd(data.wholesale.sales)}</strong><span className="kpi-note">{data.wholesale.orders} order{data.wholesale.orders === 1 ? "" : "s"} · {vs(data.wholesaleByMonth, data.wholesale.sales)}</span></div>
        <div className="kpi"><span className="kpi-label">Total sales</span><strong className="kpi-value">{usd(data.total.sales)}</strong><span className="kpi-note">{data.total.units} units</span></div>
        <div className="kpi"><span className="kpi-label">Gross profit</span><strong className="kpi-value">{usd(data.total.gp)}</strong><span className="kpi-note">{pct(data.total.gp / total)} margin, retail and wholesale</span></div>
      </div>
      <h3>Retail sales by month</h3>
      <MonthChart rows={data.byMonth} label="Retail sales by month, this year vs last year" />
      <h3>Wholesale sales by month</h3>
      <MonthChart rows={data.wholesaleByMonth} label="Wholesale sales by month, this year vs last year" />
      <p className="muted small">Below: retail and wholesale together.</p>
      <div className="monthly-cols">
        <div>
          <h3>US vs EU</h3>
          <div className="split-bar" aria-hidden="true">
            <span style={{ width: `${(us.sales / total) * 100}%` }} className="us" />
            <span style={{ width: `${(eu.sales / total) * 100}%` }} className="eu" />
            <span style={{ width: `${(other.sales / total) * 100}%` }} className="other" />
          </div>
          <table className="grid">
            <thead><tr><th>Region</th><th>Sales</th><th>Share</th><th>Orders</th></tr></thead>
            <tbody>
              {([["US", us], ["EU", eu], ["Rest of world", other]] as const).map(([name, r]) => (
                <tr key={name}><td>{name}</td><td className="num">{usd(r.sales)}</td><td className="num">{pct(r.sales / total)}</td><td className="num">{r.orders}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3>Top profit drivers by category</h3>
          <table className="grid">
            <thead><tr><th>Category</th><th>Units</th><th>Sales</th><th>Gross profit</th><th>Share</th></tr></thead>
            <tbody>
              {data.categories.map((c) => (
                <tr key={c.name}><td>{c.name}</td><td className="num">{c.units}</td><td className="num">{usd(c.sales)}</td><td className="num">{usd(c.gp)}</td><td className="num">{pct(c.gpShare)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

/** Server-rendered bars: this year (red) and the same month last year (grey). */
function MonthChart({ rows, label }: { rows: MonthlyData["byMonth"]; label: string }) {
  const W = 720, H = 220, pad = 52, base = H - 28;
  const max = Math.max(1, ...rows.flatMap((b) => [b.sales, b.lastYear ?? 0]));
  const slot = (W - pad) / rows.length;
  const bw = Math.max(4, slot / 2 - 4);
  const y = (v: number) => base - (v / max) * (base - 12);
  const k = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}k` : `$${Math.round(v)}`);
  return (
    <figure className="month-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {[0.5, 1].map((f) => (
          <g key={f}>
            <line x1={pad} x2={W} y1={y(max * f)} y2={y(max * f)} className="gridline" />
            <text x={pad - 4} y={y(max * f) + 4} textAnchor="end" className="axis">{k(max * f)}</text>
          </g>
        ))}
        <line x1={pad} x2={W} y1={base} y2={base} className="baseline" />
        {rows.map((b, i) => {
          const x = pad + i * slot + 4;
          return (
            <g key={b.month}>
              {b.lastYear != null && <rect x={x} y={y(b.lastYear)} width={bw} height={base - y(b.lastYear)} className="ly"><title>{`${monthLabel(shiftMonth(b.month, -12), "short")}: ${usd(b.lastYear)}`}</title></rect>}
              <rect x={x + bw + 2} y={y(b.sales)} width={bw} height={base - y(b.sales)} className="ty"><title>{`${monthLabel(b.month, "short")}: ${usd(b.sales)}`}</title></rect>
              <text x={x + bw + 1} y={H - 10} textAnchor="middle" className="axis">{monthLabel(b.month, "short").replace(/ \d{2}(\d{2})$/, " '$1")}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="small muted"><span className="swatch ty" /> This year <span className="swatch ly" /> Last year</figcaption>
    </figure>
  );
}

function Products({ data }: { data: MonthlyData }) {
  return (
    <>
      <h3>{monthLabel(data.month, "long").split(" ")[0]} sales by product (retail and wholesale)</h3>
      <table className="grid">
        <thead><tr><th>Product</th><th>Category</th><th>Units</th><th>US / EU / other</th><th>Sales</th><th>Gross profit</th><th>GP share</th></tr></thead>
        <tbody>
          {data.products.map((p) => (
            <tr key={p.name}>
              <td>{p.name}</td>
              <td>{p.category}</td>
              <td className="num">{p.units}</td>
              <td className="num small">{p.usUnits} / {p.euUnits} / {p.otherUnits}</td>
              <td className="num">{usd(p.sales)}</td>
              <td className="num">{usd(p.gp)}{p.missingCogs && <span className="fail" title="No COGS in Products for some units: gross profit counts the full sale"> *</span>}</td>
              <td className="num">{pct(p.gpShare)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.products.some((p) => p.missingCogs) && <p className="small muted">* Some units have no COGS in <Link href="/products">Products</Link>, so their gross profit is overstated.</p>}
    </>
  );
}
