import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { poLines, vendors } from "@/schema/db";
import { readSettings } from "@/lib/records";
import { readBills, sortBills, type Bill } from "@/lib/bills";
import { nextPoPayment, paymentPlan } from "@/lib/payment-terms";
import { getWise } from "@/lib/services";
import { wiseStatusLabel, wiseTransferUrl } from "@/lib/wise";
import { setBillAmountAction, setBillStatusAction } from "./actions";
import { CancelDraftButton, CheckWiseButton, DraftAllButton, DraftBillButton, PoPayButton, RecipientPicker } from "@/components/WisePay";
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
  let lines, events, all: Bill[], vendorRows, settings;
  try {
    const db = getDb();
    [lines, events, all, vendorRows, settings] = await Promise.all([db.readTable(poLines), readPoEvents(db).catch(() => []), readBills(db).catch(() => []), db.readTable(vendors), readSettings(db).then((x) => x.values)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const canEdit = user.can("finance.edit");
  const wise = await getWise().catch(() => null);
  const bills = sortBills(all);
  const open = bills.filter((b) => b.status === "To pay" || b.status === "Wise draft");
  const closed = bills.filter((b) => b.status === "Paid" || b.status === "Ignored");
  const toDraft = open.filter((b) => b.status === "To pay");
  const vendorOf = (name: string) => vendorRows.find((r) => String(r.values.name ?? "").trim() === name.trim());
  const recipientOf = (b: Bill) => b.wiseRecipient || (b.kind === "3PL invoice" ? settings["wise.nlRecipient"] ?? "" : String(vendorOf(b.payee)?.values.wiseRecipient ?? ""));
  // One picker per payee with open bills, so each is set once.
  const payees = [...new Map(open.map((b) => [`${b.kind === "3PL invoice" ? "3pl" : "v"}|${b.payee}`, b])).values()];
  const money = (n: number | null, cur: string) => (n == null ? "" : `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`);
  const pos = posToPay(lines.map((r) => r.values));
  const canPo = user.can("po.view");
  const total = pos.reduce((t, p) => t + p.landed, 0);
  const paid = new Map(pos.map((p) => [p.poNumber, paidOn(eventsFor(events, p.poNumber))]));
  // The next payment on each PO from its vendor's payment terms (Vendors → Payment terms).
  const payCell = (p: (typeof pos)[number]) => {
    const ev = eventsFor(events, p.poNumber);
    const pending = all.filter((b) => b.poNumber === p.poNumber && (b.status === "To pay" || b.status === "Wise draft"));
    if (pending.length) return <span className="small muted">{pending.map((b) => `${b.kind === "PO deposit" ? "Deposit" : "Balance"} ${b.status === "Wise draft" ? "drafted in Wise" : "in Invoices to pay"}`).join(", ")}</span>;
    const terms = vendorOf(p.vendor)?.values.paymentTerms;
    const next = nextPoPayment({ goods: p.goods, paidUsd: paid.get(p.poNumber)?.paidUsd ?? 0, draftedUsd: 0, depositDone: ev.some((e) => e.step === "Deposit paid") }, terms);
    if (!next) return <span className="small muted">Paid</span>;
    const known = paymentPlan(terms).known;
    return canEdit ? <PoPayButton poNumber={p.poNumber} amount={next.amount} why={`${next.why}${known ? "" : " · set terms on the vendor"}`} /> : <span className="small">{next.why}: {fmtMoney(next.amount)}</span>;
  };
  const owedTotal = pos.reduce((t, p) => t + Math.max(0, p.landed - (paid.get(p.poNumber)?.paidUsd ?? 0)), 0);
  return (
    <>
      <div className="wise-bar">
        {wise ? (
          <span className="small">
            <span className="dot ok" /> Wise connected{wise.env === "Sandbox" ? " (sandbox: test money only)" : ""}. HQ drafts each payment; you approve and pay it in Wise. HQ never pays anything by itself.
          </span>
        ) : (
          <span className="small">
            <span className="dot off" /> Wise isn&apos;t connected yet. Paste a Wise API token in <Link className="plain-link" href="/settings/connections">Settings → Connections</Link>; until then, bills are listed here to pay by hand.
          </span>
        )}
        <CheckWiseButton />
      </div>

      <h2 className="home-h">Invoices to pay {toDraft.length > 0 && <span className="nav-badge">{toDraft.length}</span>}</h2>
      <p className="muted small">3PL NL invoices arrive here from email every morning (with the warehouse invoice import), plus PO payments drafted below. Create the Wise draft, then approve it in Wise. Paid status comes back from Wise each morning or with Check Wise now.</p>
      {open.length ? (
        <>
          {canEdit && wise && toDraft.length > 1 && <DraftAllButton count={toDraft.length} />}
          <div className="table-wrap">
            <table className="grid bills">
              <thead>
                <tr><th>Payee</th><th>For</th><th>Date</th><th>Due</th><th className="num">Amount</th><th>Status</th><th></th></tr>
              </thead>
              <tbody>
                {open.map((b) => {
                  const rcp = recipientOf(b);
                  return (
                    <tr key={b.id}>
                      <td className="wrap">{b.payee}</td>
                      <td className="wrap">
                        {b.invoiceNumber ? (b.kind === "Royalty" ? b.invoiceNumber : `Invoice ${b.invoiceNumber}`) : b.poNumber ? <>{canPo ? <Link className="po-link" href={`/po/${encodeURIComponent(b.poNumber)}`}>PO {b.poNumber}</Link> : `PO ${b.poNumber}`} {b.kind === "PO deposit" ? "deposit" : "balance"}</> : b.kind}
                        {b.kind === "Royalty" && b.detail ? <> · <a className="plain-link small" href={`/finance/invoices/statement/${encodeURIComponent(b.id)}`} target="_blank" rel="noreferrer">Statement PDF</a></> : null}
                        {b.note && <div className="small cell-warn">{b.note}</div>}
                      </td>
                      <td>{b.invoiceDate}</td>
                      <td>{b.dueDate}</td>
                      <td className="num">
                        {canEdit && b.status === "To pay" ? (
                          <form action={setBillAmountAction} className="inline-form amount-fix">
                            <input type="hidden" name="id" value={b.id} />
                            <input name="amount" type="number" step="0.01" min="0.01" defaultValue={b.amount.toFixed(2)} aria-label="Amount" />
                            <span className="small">{b.currency}</span>
                            <button type="submit" className="link-btn small">save</button>
                          </form>
                        ) : (
                          money(b.amount, b.currency)
                        )}
                        {b.sourceAmount != null && b.sourceCurrency && b.sourceCurrency !== b.currency && <div className="small muted">≈ {money(b.sourceAmount, b.sourceCurrency)} from Wise</div>}
                      </td>
                      <td>
                        {b.status === "Wise draft" ? (
                          <>
                            <strong>Wise draft</strong>
                            <div className="small muted">{wiseStatusLabel(b.wiseStatus || "incoming_payment_waiting")}</div>
                          </>
                        ) : (
                          "To pay"
                        )}
                      </td>
                      <td>
                        {b.status === "Wise draft" && wise && (
                          <div className="row-actions">
                            <a className="button" href={wiseTransferUrl(wise.env, b.wiseTransfer)} target="_blank" rel="noreferrer">Approve in Wise ↗</a>
                            {canEdit && <CancelDraftButton id={b.id} />}
                          </div>
                        )}
                        {b.status === "To pay" && canEdit && (
                          <div className="row-actions">
                            {wise ? <DraftBillButton id={b.id} disabled={!rcp} title={rcp ? undefined : "Pick the Wise recipient below first"} /> : null}
                            <form action={setBillStatusAction} className="inline-form">
                              <input type="hidden" name="id" value={b.id} />
                              <button type="submit" name="status" value="Paid" className="link-btn small">mark paid</button>
                              <button type="submit" name="status" value="Ignored" className="link-btn small">ignore</button>
                            </form>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {canEdit && wise && (
            <div className="card recipients">
              <h3>Wise recipients</h3>
              <p className="muted small">Who each payee is in Wise (from your saved recipients there). Set once; HQ uses it for every draft.</p>
              {payees.map((b) => (
                <div key={b.id} className="recipient-row">
                  <span>{b.payee}</span>
                  <RecipientPicker payee={b.payee} kind={b.kind} currency={b.kind === "3PL invoice" ? b.currency : ""} current={recipientOf(b)} />
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <p className="muted">Nothing to pay right now.</p>
      )}

      <h2 className="home-h">POs to pay</h2>
      <p className="muted">
        Ordered POs that aren&apos;t received yet. Paid comes from the deposit and balance steps on each PO&apos;s timeline (payments in other currencies are listed, not subtracted).
      </p>
      {pos.length ? (
        <div className="table-wrap">
          <table className="grid">
            <thead>
              <tr><th>PO</th><th>Vendor</th><th>Ordered</th><th className="num">Lines</th><th className="num">Goods</th><th className="num">Shipping</th><th className="num">Landed</th><th className="num">Paid</th><th className="num">Still owed</th><th>Expected</th><th>Next payment</th></tr>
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
                  <td>{payCell(p)}</td>
                </tr>
              ))}
              <tr><td colSpan={6}><strong>Total</strong></td><td className="num"><strong>{fmtMoney(total)}</strong></td><td /><td className="num"><strong>{fmtMoney(owedTotal)}</strong></td><td /><td /></tr>
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">No open POs.</p>
      )}
      {closed.length > 0 && (
        <details className="history-box">
          <summary><h2>Paid and ignored <span className="muted small">({closed.length})</span></h2></summary>
          <table className="grid compact">
            <thead><tr><th>Payee</th><th>For</th><th>Date</th><th className="num">Amount</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {closed.map((b) => (
                <tr key={b.id}>
                  <td className="wrap">{b.payee}</td>
                  <td>
                    {b.invoiceNumber ? (b.kind === "Royalty" ? b.invoiceNumber : `Invoice ${b.invoiceNumber}`) : b.poNumber ? `PO ${b.poNumber} ${b.kind === "PO deposit" ? "deposit" : "balance"}` : b.kind}
                    {b.kind === "Royalty" && b.detail ? <> · <a className="plain-link small" href={`/finance/invoices/statement/${encodeURIComponent(b.id)}`} target="_blank" rel="noreferrer">Statement PDF</a></> : null}
                    {b.kind === "Royalty" && b.notifiedAt ? <span className="muted small"> · statement emailed {b.notifiedAt.slice(0, 10)}</span> : null}
                  </td>
                  <td>{b.invoiceDate}</td>
                  <td className="num">{money(b.amount, b.currency)}</td>
                  <td>{b.status}{b.paidAt ? ` ${b.paidAt.slice(0, 10)}` : ""}{b.wiseTransfer && wise ? <> · <a className="plain-link" href={wiseTransferUrl(wise.env, b.wiseTransfer)} target="_blank" rel="noreferrer">Wise ↗</a></> : null}</td>
                  <td>
                    {canEdit && !b.wiseTransfer && (
                      <form action={setBillStatusAction} className="inline-form">
                        <input type="hidden" name="id" value={b.id} />
                        <button type="submit" name="status" value="To pay" className="link-btn small">back to To pay</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </>
  );
}
