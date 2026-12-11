import { Suspense } from "react";
import Link from "next/link";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { adminOrderUrl } from "@/lib/shopify";
import { SheetError } from "@/components/SheetError";
import { ACTION_APPLIED, getTicket, type Ticket } from "@/lib/order-changes/service";
import { fmtUsd } from "@/lib/order-changes/guardrails";
import { ticketAction } from "../actions";

export default function TicketPage({ params, searchParams }: PageProps<"/changes/[ticketId]">) {
  return (
    <section>
      <p><Link href="/changes" className="back">← Order changes</Link></p>
      <Suspense fallback={<p className="muted">Loading from the Avant Ops DB…</p>}>
        <TicketDetail params={params} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

function Button({ ticketId, action, label, secondary }: { ticketId: string; action: string; label: string; secondary?: boolean }) {
  return (
    <form action={ticketAction} className="inline">
      <input type="hidden" name="ticketId" value={ticketId} />
      <input type="hidden" name="do" value={action} />
      <button type="submit" className={secondary ? "secondary" : undefined}>{label}</button>
    </form>
  );
}

function safeLink(v: unknown): string | null {
  return typeof v === "string" && v.startsWith("https://") ? v : null;
}

async function TicketDetail({
  params,
  searchParams,
}: {
  params: PageProps<"/changes/[ticketId]">["params"];
  searchParams: PageProps<"/changes/[ticketId]">["searchParams"];
}) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  const { ticketId: raw } = await params;
  const ticketId = decodeURIComponent(raw);
  const sp = await searchParams;
  const ok = typeof sp.ok === "string" ? sp.ok : null;
  const err = typeof sp.err === "string" ? sp.err : null;

  let ticket: Ticket | null;
  try {
    ticket = await getTicket(getDb(), ticketId);
  } catch (error) {
    return <SheetError error={error} />;
  }
  if (!ticket) return <p className="error">No ticket {ticketId}.</p>;

  const v = ticket.record.values;
  const orderUrl = ticket.orderId ? adminOrderUrl(ticket.orderId) : null;
  const source = safeLink(v.sourceLink);
  const waiting = ["Suggested", "Failed", "Check Shopify"].includes(ticket.actionStatus);
  const canUndo = ACTION_APPLIED.includes(ticket.actionStatus) && ticket.undo?.kind === "edit";
  const refunded = ticket.undo?.kind === "edit" && ticket.undo.refund;
  const diff = typeof v.priceDifference === "number" ? v.priceDifference : null;

  return (
    <>
      {ok && <p className="notice ok" role="status">{ok}</p>}
      {err && <p className="error" role="alert">{err}</p>}
      <h1>{ticket.orderNumber}: {ticket.kind === "Cancel" ? "cancel order" : "change products"}</h1>
      <p className="muted">
        {ticket.ticketId} · {String(v.customerName ?? "")} {v.customerEmail ? `· ${String(v.customerEmail)}` : ""} · created{" "}
        {String(v.createdAt ?? "").slice(0, 16).replace("T", " ")} UTC by {String(v.createdBy ?? "")} · Ticket{" "}
        <strong>{ticket.status}</strong>
        {orderUrl && <> · <a href={orderUrl} target="_blank" rel="noopener" className="po-link">Open in Shopify</a></>}
        {source && <> · <a href={source} target="_blank" rel="noopener" className="po-link">Open email</a></>}
      </p>
      {v.summary && <p>{String(v.summary)}</p>}

      <div className="card">
        <h2>Order action</h2>
        <p><strong>{String(v.suggestedAction ?? "")}</strong></p>
        {diff !== null && (
          <p className="muted">{ticket.kind === "Cancel" ? "Refund" : "Price difference"}: {fmtUsd(diff)}</p>
        )}
        <p>
          Status: <span className={`pill pill-${ticket.actionStatus.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{ticket.actionStatus}</span>
        </p>
        {v.actionResult && <pre className="result">{String(v.actionResult)}</pre>}
        <details open={waiting}>
          <summary>Guardrails</summary>
          <pre className="result">{String(v.guardrails ?? "")}</pre>
        </details>
        <div className="line-actions">
          {waiting && (
            <>
              <Button ticketId={ticket.ticketId} action="approve" label={ticket.actionStatus === "Suggested" ? "Approve and do it in Shopify" : "Try again in Shopify"} />
              <Button ticketId={ticket.ticketId} action="skip" label="Skip (handle it myself)" secondary />
            </>
          )}
          {ticket.actionStatus === "Check Shopify" && (
            <span className="fail small">Check the order in Shopify first; trying again could make the change twice.</span>
          )}
          {ticket.kind === "Cancel" && waiting && <span className="small muted">A cancellation can&apos;t be undone.</span>}
          {canUndo && <Button ticketId={ticket.ticketId} action="undo" label="Undo this edit" secondary />}
          {canUndo && refunded && (
            <span className="small muted">The refund stays; undoing re-adds items and Shopify invoices the customer for them.</span>
          )}
        </div>
      </div>

      <div className="card">
        <h2>Reply to the customer</h2>
        <p>Status: <strong>{ticket.replyStatus}</strong></p>
        <form action={ticketAction}>
          <input type="hidden" name="ticketId" value={ticket.ticketId} />
          <input type="hidden" name="o_replyDraft" value={String(v.replyDraft ?? "")} />
          <textarea name="replyDraft" rows={10} defaultValue={String(v.replyDraft ?? "")} />
          <div className="line-actions">
            <button type="submit" name="do" value="saveReply" className="secondary">Save reply</button>
          </div>
        </form>
        <div className="line-actions">
          {ticket.replyStatus === "To send" ? (
            <>
              <Button ticketId={ticket.ticketId} action="sent" label="Mark sent" />
              <Button ticketId={ticket.ticketId} action="noreply" label="No reply needed" secondary />
            </>
          ) : (
            <Button ticketId={ticket.ticketId} action="unsend" label="Reopen reply" secondary />
          )}
        </div>
      </div>

      <div className="line-actions">
        {ticket.status === "Open" ? (
          <Button ticketId={ticket.ticketId} action="close" label="Close ticket" secondary />
        ) : (
          <Button ticketId={ticket.ticketId} action="reopen" label="Reopen ticket" secondary />
        )}
        <span className="small muted">The ticket closes by itself once the order action is finished and the reply is sent.</span>
      </div>
    </>
  );
}
