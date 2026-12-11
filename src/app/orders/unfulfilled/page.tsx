import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { listUnfulfilled, type UnfulfilledOrder } from "@/lib/shopify";
import { dateInZone, reportTimeZone, subtractBusinessDays, usd } from "@/lib/reports";
import { adminOrderUrl } from "@/lib/cs/shopify-ops";

export const metadata: Metadata = { title: "Unfulfilled orders" };

export default function UnfulfilledPage() {
  return (
    <section>
      <h1>Unfulfilled orders</h1>
      <Suspense fallback={<p className="muted">Asking Shopify…</p>}>
        <OrderList />
      </Suspense>
    </section>
  );
}

/** Days since each order was placed, and whether it's past the 2-business-day mark the Home number uses. */
function withAge(orders: UnfulfilledOrder[], tz: string, now: Date) {
  const lateBefore = subtractBusinessDays(dateInZone(now, tz), 2);
  return orders.map((o) => ({ ...o, days: Math.floor((now.getTime() - Date.parse(o.createdAt)) / 86_400_000), late: dateInZone(new Date(o.createdAt), tz) < lateBefore }));
}

const STATUS: Record<string, string> = { UNFULFILLED: "Unfulfilled", PARTIALLY_FULFILLED: "Partly shipped", ON_HOLD: "On hold", SCHEDULED: "Scheduled", IN_PROGRESS: "In progress" };

/** Paid, open orders not fully shipped, straight from Shopify, oldest first. */
async function OrderList() {
  const user = await getCurrentUser("sales.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  await connection(); // live Shopify data and today's date
  let orders;
  try {
    orders = await listUnfulfilled(getShopify());
  } catch (e) {
    return <p className="error">Couldn&apos;t read orders from Shopify: {e instanceof Error ? e.message : String(e)}</p>;
  }
  const tz = reportTimeZone();
  const rows = withAge(orders, tz, new Date());
  const late = rows.filter((r) => r.late).length;
  return (
    <>
      <p className="muted">
        {rows.length} paid order{rows.length === 1 ? "" : "s"} not fully shipped. <strong>{late}</strong> {late === 1 ? "is" : "are"} older
        than 2 business days (the Home number counts those). Order numbers open in Shopify.
      </p>
      {rows.length ? (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr><th>Order</th><th className="num">Days waiting</th><th>Placed</th><th>Customer</th><th>Ship to</th><th>Status</th><th className="num">Total</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={r.late ? "row-order" : undefined}>
                  <td><a className="po-link" href={adminOrderUrl(r.id)} target="_blank" rel="noreferrer">{r.name}</a></td>
                  <td className={`num ${r.late ? "fail" : ""}`}>{r.days}</td>
                  <td>{dateInZone(new Date(r.createdAt), tz)}</td>
                  <td className="wrap">{r.customer}</td>
                  <td className="wrap small">{r.shipTo}{r.tags.includes("NL Fulfillment") ? " · NL warehouse" : ""}</td>
                  <td className="small">{STATUS[r.status] ?? r.status}</td>
                  <td className="num">{usd(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="card muted">Nothing waiting. Every paid order has shipped.</p>
      )}
    </>
  );
}
