import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { fulfillmentCharges, fulfillmentInvoiceLines } from "@/schema/db";
import { getShopify } from "@/lib/services";
import { reportTimeZone } from "@/lib/reports";
import { fetchYearOrders } from "@/lib/fulfillment";
import { ratios, warehouseKpis, type CostRow, type KpiCharge, type KpiInvoiceLine, type KpiOrder, type WarehouseKpis } from "@/lib/fulfillment-kpi";
import type { ChargeCategory } from "@/lib/fulfillment-detail";
import { fmtMoney } from "@/lib/po";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Fulfillment costs" };

/** A year of orders, kept 10 minutes per server: reading them from Shopify takes a few seconds. */
const cache = new Map<string, { at: number; value: Promise<KpiOrder[]> }>();
function yearOrders(year: number, tag: string): Promise<KpiOrder[]> {
  const key = `${year}|${tag}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  // From Dec 1 of the year before, so a January charge for a December order is known to be last year's.
  const value = fetchYearOrders(getShopify(), tag, `${year - 1}-12-01`, `${year + 1}-01-01`);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

export default function FulfillmentPage({ searchParams }: PageProps<"/finance/fulfillment">) {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/fulfillment" />
      <Suspense fallback={<p className="muted">Reading the year&apos;s orders from Shopify and the warehouse bills…</p>}>
        <Dashboard searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const pct = (r: number | null, digits = 1) => (r == null ? "–" : `${(r * 100).toFixed(digits)}%`);
const money0 = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const NAMES = { NL: "EU warehouse (3PL NL)", US: "US warehouse (OTW)" } as const;

async function Dashboard({ searchParams }: { searchParams: PageProps<"/finance/fulfillment">["searchParams"] }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  await io(); // this year
  const sp = await searchParams;
  const thisYear = new Date().getFullYear();
  const year = Number(sp.year) >= 2024 && Number(sp.year) <= thisYear ? Number(sp.year) : thisYear;
  const db = getDb();
  let lineRows, chargeRows, settings: Record<string, string>;
  try {
    [lineRows, chargeRows, { values: settings }] = await Promise.all([db.readTableIfExists(fulfillmentInvoiceLines), db.readTableIfExists(fulfillmentCharges), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const rate = Number(settings["fulfillment.eurUsd"]) > 0 ? Number(settings["fulfillment.eurUsd"]) : 1.08;
  const tag = settings["vat.tag"] || "NL Fulfillment";
  let orders: KpiOrder[] = [];
  let shopifyProblem = "";
  try {
    orders = await yearOrders(year, tag);
  } catch (e) {
    shopifyProblem = e instanceof Error ? e.message : String(e);
  }
  const charges: KpiCharge[] = chargeRows.map(({ values: v }) => ({
    warehouse: String(v.warehouse ?? ""),
    invoiceNumber: String(v.invoiceNumber ?? ""),
    date: String(v.chargeDate ?? ""),
    category: String(v.category ?? "Other") as ChargeCategory,
    orderRef: String(v.orderRef ?? ""),
    amount: Number(v.amount) || 0,
    currency: String(v.currency || "USD"),
    description: String(v.description ?? ""),
  }));
  const lines: KpiInvoiceLine[] = lineRows.map(({ values: v }) => ({
    warehouse: String(v.warehouse ?? ""),
    invoiceNumber: String(v.invoiceNumber ?? ""),
    invoiceDate: String(v.invoiceDate ?? ""),
    description: String(v.description ?? ""),
    amount: Number(v.amount) || 0,
    currency: String(v.currency || "EUR"),
  }));
  const opt = { year, eurUsd: rate, timeZone: { NL: settings["vat.timeZone"] || "Europe/Amsterdam", US: reportTimeZone() } };
  const nl = warehouseKpis("NL", orders, charges, lines, opt);
  const us = warehouseKpis("US", orders, charges, lines, opt);
  const both = addRows(`${year}`, [nl.year, us.year]);
  const b = ratios(both);

  return (
    <>
      <nav className="filters" aria-label="Year">
        {[thisYear - 1, thisYear].map((y) => (
          <Link key={y} href={y === thisYear ? "/finance/fulfillment" : `/finance/fulfillment?year=${y}`} className={y === year ? "active" : ""}>
            {y}
          </Link>
        ))}
      </nav>
      {shopifyProblem && <p className="notice">Couldn&apos;t read orders from Shopify: {shopifyProblem}</p>}

      <h2 className="home-h">Both warehouses, {year}</h2>
      <div className="kpis">
        <div className={`kpi ${b.deficitPct != null && b.deficitPct < 0 ? "alert" : "good"}`}>
          <span className="kpi-label">Shipping cost deficit (% of gross sales)</span>
          <strong className="kpi-value">{pct(b.deficitPct)}</strong>
          <span className="kpi-note">
            Collected {money0(b.collected)} − cost {money0(both.total)}, on {money0(both.gross)} gross
          </span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Fulfillment cost per order</span>
          <strong className="kpi-value">{b.costPerOrder == null ? "–" : fmtMoney(b.costPerOrder)}</strong>
          <span className="kpi-note">{pct(b.costPct)} of gross sales</span>
        </div>
        <div className={`kpi ${b.recovery != null && b.recovery < 1 ? "alert" : "good"}`}>
          <span className="kpi-label">Collected ÷ cost</span>
          <strong className="kpi-value">{pct(b.recovery, 0)}</strong>
          <span className="kpi-note">Shipping and duties customers paid, against what it cost</span>
        </div>
        <div className={`kpi ${b.coverage != null && b.coverage < 0.9 ? "alert" : "good"}`}>
          <span className="kpi-label">Orders with full cost data</span>
          <strong className="kpi-value">{pct(b.coverage, 0)}</strong>
          <span className="kpi-note">
            {both.withData.toLocaleString("en-US")} of {both.orders.toLocaleString("en-US")} shipped · {pct(b.estimatedShare, 0)} of cost estimated
          </span>
        </div>
      </div>

      {[nl, us].map((k) => (
        <WarehouseSection key={k.warehouse} k={k} rate={rate} />
      ))}

      <details className="card">
        <summary>How these numbers work</summary>
        <ul className="small">
          <li>
            <b>Cost</b> = per-order charges from the warehouse billing files (pick &amp; pack, packaging, postage, DDP duties and broker fees), plus <b>overhead</b> (storage, inbound receiving, account fees, invoices that came without detail files, charges for unknown orders), plus <b>estimates</b> for shipped orders whose charges haven&apos;t been billed yet.
          </li>
          <li>Costs count in the month the order was placed, not when it was billed. The NL warehouse bills a month later, and FedEx bills DDP duties months later.</li>
          <li>A shipped order with no postage or pick charge gets its lane&apos;s average for that month (or the year). A non-EU order from NL with no DDP charge yet gets the year&apos;s average DDP cost. A month whose NL costs came only as invoice totals gets no estimates: that money is already in overhead.</li>
          <li>
            <b>Shipping cost deficit</b> = (shipping + duties customers paid − cost) ÷ gross sales. Negative means fulfillment costs more than customers pay for it.
          </li>
          <li>Orders are shipped orders; ones not shipped yet show as (+n) and count once they ship. $0 orders (warranty, samples) count: they cost fulfillment too.</li>
          <li>Import duties on stock shipped into the EU are inventory cost, not fulfillment, so they&apos;re shown separately and left out.</li>
          <li>Charges for orders from before the year belong to last year and are left out. EUR is converted at €1 = ${rate} (Settings → Fulfillment costs).</li>
          <li>Bills are read every morning from your mailbox, or from Scheduled jobs → Import warehouse invoices.</li>
        </ul>
      </details>
    </>
  );
}

function addRows(key: string, rows: CostRow[]): CostRow {
  const out = { ...rows[0], key, invoiceTotalsOnly: rows.some((r) => r.invoiceTotalsOnly) };
  for (const k of ["orders", "withData", "missing", "ddpMissing", "unshipped", "gross", "collectedShipping", "collectedDuties", "direct", "estimated", "overhead", "total"] as const) {
    out[k] = rows.reduce((s, r) => s + r[k], 0);
  }
  return out;
}

const HEAD = ["Orders", "Full data", "Gross", "Collected", "Direct", "Estimated", "Overhead", "Cost / order", "Collected ÷ cost", "Deficit % gross"];

function Table({ first, rows, label }: { first: string; rows: CostRow[]; label: (r: CostRow) => string }) {
  return (
    <div className="table-wrap">
      <table className="grid">
        <thead>
          <tr>
            <th>{first}</th>
            {HEAD.map((h) => (
              <th key={h} className="num">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <Row key={r.key} row={r} label={label(r)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WarehouseSection({ k, rate }: { k: WarehouseKpis; rate: number }) {
  const y = k.year;
  const r = ratios(y);
  const gaps = k.missingOrders.length + k.unmatched.count + k.priorYear.count + (k.stockImportDuties ? 1 : 0) + (y.invoiceTotalsOnly ? 1 : 0);
  return (
    <>
      <h2 className="home-h">{NAMES[k.warehouse]}</h2>
      {!y.orders && !y.unshipped ? (
        <p className="card muted">No {k.warehouse} orders this year yet.</p>
      ) : (
        <>
          <div className="kpis">
            <div className="kpi">
              <span className="kpi-label">Orders shipped</span>
              <strong className="kpi-value">{y.orders.toLocaleString("en-US")}</strong>
              <span className="kpi-note">
                {fmtMoney(y.gross)} gross{y.unshipped ? ` · ${y.unshipped} not shipped yet` : ""}
              </span>
            </div>
            <div className={`kpi ${r.coverage != null && r.coverage < 0.9 ? "alert" : "good"}`}>
              <span className="kpi-label">With full cost data</span>
              <strong className="kpi-value">{pct(r.coverage, 0)}</strong>
              <span className="kpi-note">
                {y.missing} estimated{y.ddpMissing ? ` · ${y.ddpMissing} awaiting DDP bills` : ""}
              </span>
            </div>
            <div className="kpi">
              <span className="kpi-label">Cost per order</span>
              <strong className="kpi-value">{r.costPerOrder == null ? "–" : fmtMoney(r.costPerOrder)}</strong>
              <span className="kpi-note">
                Direct {money0(y.direct)} · overhead {money0(y.overhead)} · est. {money0(y.estimated)}
              </span>
            </div>
            <div className={`kpi ${r.deficitPct != null && r.deficitPct < 0 ? "alert" : "good"}`}>
              <span className="kpi-label">Deficit (% of gross)</span>
              <strong className="kpi-value">{pct(r.deficitPct)}</strong>
              <span className="kpi-note">Collected ÷ cost {pct(r.recovery, 0)}</span>
            </div>
          </div>
          <Table first="Month" rows={k.months} label={(m) => monthName(m.key)} />
          <Table first="Lane" rows={k.lanes} label={(l) => l.key} />
          {k.countries.length > 1 && (
            <details className="card">
              <summary>By country ({k.countries.length})</summary>
              <Table first="Country" rows={k.countries} label={(c) => c.key} />
            </details>
          )}
        </>
      )}

      {gaps > 0 && (
        <details className="card">
          <summary>Data gaps ({k.warehouse})</summary>
          <ul className="small">
            {k.missingOrders.length > 0 && (
              <li>
                <b>{k.missingOrders.length} shipped orders</b> have no warehouse charge yet, so their cost is estimated. Usually they&apos;re on a bill that hasn&apos;t come in.
                <details>
                  <summary className="muted">Show orders</summary>
                  <p>
                    {k.missingOrders
                      .slice(0, 300)
                      .map((o) => `${o.name} (${o.lacks})`)
                      .join(", ")}
                    {k.missingOrders.length > 300 ? ` and ${k.missingOrders.length - 300} more` : ""}
                  </p>
                </details>
              </li>
            )}
            {y.invoiceTotalsOnly && (
              <li>
                <b>Months marked &quot;totals only&quot;</b> only have invoice totals (no per-order files), so their cost is all overhead and full data there is 0%. The money is complete; only the per-order split is missing.
              </li>
            )}
            {k.unmatched.count > 0 && (
              <li>
                <b>
                  {k.unmatched.count} charges ({money0(k.unmatched.amount)})
                </b>{" "}
                name an order that isn&apos;t in Shopify (a typo, a draft or a manual shipment). They count as overhead.
              </li>
            )}
            {k.priorYear.count > 0 && (
              <li>
                <b>
                  {k.priorYear.count} charges ({money0(k.priorYear.amount)})
                </b>{" "}
                are for orders from before this year. They&apos;re left out.
              </li>
            )}
            {k.stockImportDuties > 0 && (
              <li>
                <b>{money0(k.stockImportDuties)} import duties on stock</b> shipped into the EU (inventory cost, not fulfillment). Left out of these numbers.
              </li>
            )}
          </ul>
          {Object.keys(k.byCategory).length > 0 && (
            <p className="muted small">
              Billed this year by type:{" "}
              {Object.entries(k.byCategory)
                .sort((a, b) => b[1] - a[1])
                .map(([c, n]) => `${c} ${money0(n)}`)
                .join(" · ")}
              {k.warehouse === "NL" ? ` (EUR at $${rate})` : ""}
            </p>
          )}
        </details>
      )}
    </>
  );
}

function Row({ row, label }: { row: CostRow; label: string }) {
  const r = ratios(row);
  return (
    <tr>
      <td>
        {label}
        {row.invoiceTotalsOnly && <span className="muted small"> · totals only</span>}
      </td>
      <td className="num">
        {row.orders}
        {row.unshipped ? <span className="muted small"> (+{row.unshipped})</span> : null}
      </td>
      <td className="num">{pct(r.coverage, 0)}</td>
      <td className="num">{money0(row.gross)}</td>
      <td className="num">{money0(r.collected)}</td>
      <td className="num">{money0(row.direct)}</td>
      <td className="num">{money0(row.estimated)}</td>
      <td className="num">{money0(row.overhead)}</td>
      <td className="num">{r.costPerOrder == null ? "–" : fmtMoney(r.costPerOrder)}</td>
      <td className="num">{pct(r.recovery, 0)}</td>
      <td className={`num${r.deficitPct != null && r.deficitPct < 0 ? " bad" : ""}`}>{pct(r.deficitPct)}</td>
    </tr>
  );
}
