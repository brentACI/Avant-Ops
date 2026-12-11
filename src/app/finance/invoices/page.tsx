import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { poLines } from "@/schema/db";
import { posToPay } from "@/lib/finance";
import { fmtMoney } from "@/lib/po";
import { eventsFor, paidOn, readPoEvents } from "@/lib/po-timeline";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Invoices & payments" };

export default function InvoicesPage() {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/invoices" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Invoices />
      </Suspense>
    </section>
  );
}

async function Invoices() {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  let lines, events;
  try {
    [lines, events] = await Promise.all([getDb().readTable(poLines), readPoEvents(getDb()).catch(() => [])]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const pos = posToPay(lines.map((r) => r.values));
  const canPo = user.can("po.view");
  const total = pos.reduce((t, p) => t + p.landed, 0);
  const paid = new Map(pos.map((p) => [p.poNumber, paidOn(eventsFor(events, p.poNumber))]));
  const owedTotal = pos.reduce((t, p) => t + Math.max(0, p.landed - (paid.get(p.poNumber)?.paidUsd ?? 0)), 0);
  return (
    <>
      <h2 className="home-h">POs to pay</h2>
      <p className="muted">
        Ordered POs that aren&apos;t received yet. Paid comes from the deposit and balance steps on each PO&apos;s timeline (payments in other currencies are listed, not subtracted).
      </p>
      {pos.length ? (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr><th>PO</th><th>Vendor</th><th>Ordered</th><th className="num">Lines</th><th className="num">Goods</th><th className="num">Shipping</th><th className="num">Landed</th><th className="num">Paid</th><th className="num">Still owed</th><th>Expected</th></tr>
            </thead>
            <tbody>
              {pos.map((p) => (
                <tr key={p.poNumber}>
                  <td>{canPo ? <Link className="po-link" href={`/po/${encodeURIComponent(p.poNumber)}`}>{p.poNumber}</Link> : p.poNumber}</td>
                  <td className="wrap">{p.vendor}</td>
                  <td>{p.created}</td>
                  <td className="num">{p.lines}</td>
                  <td className="num">{fmtMoney(p.goods)}</td>
                  <td className="num">{fmtMoney(p.shipping)}</td>
                  <td className="num">{fmtMoney(p.landed)}</td>
                  <td className="num">
                    {fmtMoney(paid.get(p.poNumber)?.paidUsd ?? 0)}
                    {paid.get(p.poNumber)?.other.map((o, i) => <div key={i} className="small muted">+ {o.amount.toLocaleString("en-US")} {o.currency}</div>)}
                  </td>
                  <td className="num">{fmtMoney(Math.max(0, p.landed - (paid.get(p.poNumber)?.paidUsd ?? 0)))}</td>
                  <td>{p.expected ?? ""}</td>
                </tr>
              ))}
              <tr><td colSpan={6}><strong>Total</strong></td><td className="num"><strong>{fmtMoney(total)}</strong></td><td /><td className="num"><strong>{fmtMoney(owedTotal)}</strong></td><td /></tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No open POs.</p>
      )}
      <h2 className="home-h">Invoices</h2>
      <div className="card">
        <p><strong>Coming next.</strong> The app will read invoices from email (3PL NL, vendors, freight), match each to its PO or month of fulfillment, and draft a Wise transfer for you to approve. Nothing is paid without your approval in Wise.</p>
      </div>
    </>
  );
}
