import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { dealPaidSummary, dealPayments, readDeals } from "@/lib/licensing";
import { readBills, type Bill } from "@/lib/bills";
import type { StoredFile } from "@/lib/files";
import { getFiles } from "@/lib/services";
import { todayIso } from "@/lib/forms";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";
import { DealFileUpload, EditDealForm, RemoveDealFile } from "@/components/LicensingForms";

export const metadata: Metadata = { title: "License deal" };

export default function DealPage({ params }: PageProps<"/finance/licensing/[id]">) {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/licensing" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Deal params={params} />
      </Suspense>
    </section>
  );
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

async function Deal({ params }: { params: PageProps<"/finance/licensing/[id]">["params"] }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  const id = decodeURIComponent((await params).id);
  await io(); // today's date
  const today = todayIso();
  let deal, allBills: Bill[];
  try {
    const db = getDb();
    const [deals, b] = await Promise.all([readDeals(db), readBills(db).catch(() => [] as Bill[])]);
    deal = deals.find((d) => d.id === id);
    allBills = b;
  } catch (e) {
    return <SheetError error={e} />;
  }
  if (!deal) return <p className="error">That deal isn&apos;t there any more. <Link href="/finance/licensing">Back to Licensing</Link></p>;
  const canEdit = user.can("finance.edit");
  const store = getFiles();
  const files: StoredFile[] = store ? await store.list(`licensing/${deal.id}/`).catch(() => []) : [];
  const payments = dealPayments(deal.id, allBills);
  const paid = dealPaidSummary(payments, today);
  return (
    <>
      <p className="small">
        <Link href="/finance/licensing">← Licensing</Link>
      </p>
      <article className="card">
        <h2>
          {deal.licensor} · {deal.sku} · {deal.ratePct}%
        </h2>
        <p className="small">
          {deal.startDate || "…"} to {deal.endDate || "no end"} · <Link href={`/vendors/${encodeURIComponent(deal.licensor)}`}>Vendor page</Link>
        </p>
        {deal.note && <p className="small">{deal.note}</p>}
        <p>
          Paid to date: <strong>{usd(paid.total)}</strong> · Paid last month: <strong>{usd(paid.lastMonth)}</strong>
          {paid.owed > 0 && <> · Waiting to pay: <strong>{usd(paid.owed)}</strong></>}
        </p>
        {canEdit && (
          <details>
            <summary className="plain-link small">Edit deal</summary>
            <EditDealForm id={deal.id} ratePct={deal.ratePct} startDate={deal.startDate} endDate={deal.endDate} note={deal.note} />
          </details>
        )}
      </article>

      <article className="card">
        <h2>Contract and files</h2>
        {files.length ? (
          files.map((f) => (
            <p key={f.path} className="small">
              <a href={`/files/${f.path.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer">{f.name}</a>
              {canEdit && <> <RemoveDealFile path={f.path} name={f.name} /></>}
            </p>
          ))
        ) : (
          <p className="muted">No contract saved yet.</p>
        )}
        {!store ? <p className="muted small">File storage isn&apos;t set up.</p> : canEdit ? <DealFileUpload id={deal.id} /> : null}
      </article>

      <article className="card">
        <h2>Payments</h2>
        {payments.length ? (
          <table className="grid">
            <thead>
              <tr>
                <th>Period</th>
                <th className="num">Amount</th>
                <th>Status</th>
                <th>Paid</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{p.invoiceNumber.replace(/^Royalty /, "") || p.period}</td>
                  <td className="num">{p.currency === "USD" ? usd(p.amount) : `${p.amount.toFixed(2)} ${p.currency}`}</td>
                  <td>{p.status}</td>
                  <td className="small">{p.paidAt ? p.paidAt.slice(0, 10) : ""}</td>
                  <td className="small">
                    <Link href="/finance/invoices">Invoices to pay</Link>
                    {p.kind === "Royalty" && p.detail ? <> · <a className="plain-link small" href={`/finance/invoices/statement/${encodeURIComponent(p.id)}`} target="_blank" rel="noreferrer">Statement PDF</a></> : null}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th>Paid to date</th>
                <th className="num">{usd(paid.total)}</th>
                <th colSpan={3}></th>
              </tr>
            </tfoot>
          </table>
        ) : (
          <p className="muted">No royalty payments yet. Each month, once it ends, the morning run adds this deal&apos;s royalty to Invoices to pay.</p>
        )}
      </article>
    </>
  );
}
