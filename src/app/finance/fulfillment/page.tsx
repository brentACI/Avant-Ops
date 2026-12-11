import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { fulfillmentInvoiceLines } from "@/schema/db";
import { getShopify } from "@/lib/services";
import { fetchNlOrders, monthlyNl, type Category, type NlOrder } from "@/lib/fulfillment";
import { fmtMoney } from "@/lib/po";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Fulfillment costs" };

/** Orders per year, kept 10 minutes per server: reading a year of NL orders from Shopify takes a few seconds. */
const cache = new Map<string, { at: number; value: Promise<NlOrder[]> }>();
function nlOrders(year: number, tag: string): Promise<NlOrder[]> {
  const key = `${year}|${tag}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const value = fetchNlOrders(getShopify(), tag, `${year}-01-01`, `${year + 1}-01-01`);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

export default function FulfillmentPage({ searchParams }: PageProps<"/finance/fulfillment">) {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/fulfillment" />
      <Suspense fallback={<p className="muted">Reading NL orders from Shopify and the 3PL invoices…</p>}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const pct = (r: number | null) => (r == null ? "–" : `${(r * 100).toFixed(1)}%`);
const eur = (n: number) => `€${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });

async function Dashboard({ searchParams }: { searchParams: PageProps<"/finance/fulfillment">["searchParams"] }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  await io(); // this year
  const sp = await searchParams;
  const thisYear = new Date().getFullYear();
  const year = Number(sp.year) >= 2024 && Number(sp.year) <= thisYear ? Number(sp.year) : thisYear;
  const db = getDb();
  let lines, settings;
  try {
    [lines, { values: settings }] = await Promise.all([db.readTableIfExists(fulfillmentInvoiceLines), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const rate = Number(settings["fulfillment.eurUsd"]) > 0 ? Number(settings["fulfillment.eurUsd"]) : 1.08;
  let orders: NlOrder[] = [];
  let shopifyProblem = "";
  try {
    orders = await nlOrders(year, settings["vat.tag"] || "NL Fulfillment");
  } catch (e) {
    shopifyProblem = e instanceof Error ? e.message : String(e);
  }
  const yearLines = lines
    .map((r) => r.values)
    .filter((v) => String(v.invoiceDate ?? "").startsWith(String(year)) && v.warehouse === "NL")
    .map((v) => ({ invoiceDate: String(v.invoiceDate), amount: Number(v.amount) || 0, currency: String(v.currency ?? "EUR"), category: String(v.category) as Category }));
  const months = monthlyNl(orders, yearLines, rate, settings["vat.timeZone"] || "Europe/Amsterdam");
  const sum = (k: keyof (typeof months)[number]) => months.reduce((s, m) => s + (Number(m[k]) || 0), 0);
  const totalFulUsd = sum("invoicedFulfillmentEur") * rate;
  const totalCusUsd = (sum("invoicedCustomsEur") + sum("invoicedBrokerEur")) * rate;
  const invoices = new Set(lines.filter((r) => r.values.warehouse === "NL").map((r) => String(r.values.invoiceNumber))).size;
  const other = lines.filter((r) => r.values.category === "Other" && String(r.values.invoiceDate ?? "").startsWith(String(year)));
  return (
    <>
      <nav className="filters" aria-label="Year">
        {[thisYear - 1, thisYear].map((y) => (
          <Link key={y} href={y === thisYear ? "/finance/fulfillment" : `/finance/fulfillment?year=${y}`} className={y === year ? "active" : ""}>{y}</Link>
        ))}
      </nav>
      <h2 className="home-h">EU warehouse (3PL NL), {year}</h2>
      {shopifyProblem && <p className="notice">Couldn&apos;t read NL orders from Shopify: {shopifyProblem}</p>}
      <div className="kpis">
        <div className="kpi"><span className="kpi-label">NL orders</span><strong className="kpi-value">{sum("orders").toLocaleString("en-US")}</strong><span className="kpi-note">{fmtMoney(sum("gross"))} gross</span></div>
        <div className="kpi"><span className="kpi-label">Collected shipping + duties</span><strong className="kpi-value">{fmtMoney(sum("collectedShipping") + sum("collectedDuties"))}</strong><span className="kpi-note">Shipping {fmtMoney(sum("collectedShipping"))}, duties {fmtMoney(sum("collectedDuties"))}</span></div>
        <div className="kpi"><span className="kpi-label">Invoiced by 3PL NL (USD est.)</span><strong className="kpi-value">{fmtMoney(sum("invoicedUsd"))}</strong><span className="kpi-note">{invoices} invoice{invoices === 1 ? "" : "s"} read · €1 = ${rate}</span></div>
        <div className={`kpi ${totalFulUsd && sum("collectedShipping") / totalFulUsd < 1 ? "alert" : ""}`}><span className="kpi-label">Collected ÷ invoiced shipping</span><strong className="kpi-value">{pct(totalFulUsd ? sum("collectedShipping") / totalFulUsd : null)}</strong><span className="kpi-note">Duties ÷ customs + broker: {pct(totalCusUsd ? sum("collectedDuties") / totalCusUsd : null)}</span></div>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th>Month</th><th className="num">NL orders</th><th className="num">Gross sales</th><th className="num">Collected shipping</th><th className="num">Collected duties</th>
              <th className="num">Fulfillment (EUR)</th><th className="num">Customs (EUR)</th><th className="num">Broker (EUR)</th><th className="num">Invoiced (USD est.)</th>
              <th className="num">Shipping ratio</th><th className="num">Duties ratio</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td>{monthName(m.month)}</td>
                <td className="num">{m.orders}</td>
                <td className="num">{fmtMoney(m.gross)}</td>
                <td className="num">{fmtMoney(m.collectedShipping)}</td>
                <td className="num">{fmtMoney(m.collectedDuties)}</td>
                <td className="num">{eur(m.invoicedFulfillmentEur)}</td>
                <td className="num">{eur(m.invoicedCustomsEur)}</td>
                <td className="num">{eur(m.invoicedBrokerEur)}</td>
                <td className="num">{fmtMoney(m.invoicedUsd)}</td>
                <td className="num">{pct(m.shippingRatio)}</td>
                <td className="num">{pct(m.dutiesRatio)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Orders are NL-fulfilled orders (tag &quot;{settings["vat.tag"] || "NL Fulfillment"}&quot;) by month in Amsterdam time; invoices count in the month they&apos;re dated. Customs are import duties; broker is clearance and advance-payment commission. USD uses one rate (Settings → Fulfillment costs). Invoices are read every morning from your mailbox, or from Scheduled jobs → Import 3PL NL invoices.
      </p>
      {other.length > 0 && (
        <details className="card">
          <summary>{other.length} invoice line{other.length === 1 ? "" : "s"} the app couldn&apos;t place in a category</summary>
          <ul className="small">
            {other.slice(0, 50).map((r) => <li key={String(r.values.id)}>{String(r.values.invoiceNumber)} · {String(r.values.description)} · {String(r.values.amount)} {String(r.values.currency)}</li>)}
          </ul>
        </details>
      )}
      <h2 className="home-h">US warehouse (ShipHero)</h2>
      <p className="card muted">Next: the US warehouse&apos;s weekly bills, read the same way, with cost per order.</p>
    </>
  );
}
