"use client";

import { useActionState, useState } from "react";
import { addPoEventAction, emailPoAction, syncShipheroAction, trackPoAction, type ActionResult } from "@/app/po/actions";
import type { TrackView } from "@/lib/tracking-view";
import { PO_EVENT_STEPS } from "@/schema/db";
import type { PoEvent } from "@/lib/po-timeline";

type Step = (typeof PO_EVENT_STEPS)[number];
const MILESTONES = PO_EVENT_STEPS.filter((s) => s !== "Note");
const money = (n: number, cur = "USD") => (cur === "USD" ? `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : `${n.toLocaleString("en-US")} ${cur}`);

/**
 * The PO timeline (roadmap 23/24): a strip of milestones, what's paid and owed, late steps, the event
 * list, and forms to add a step, email the PO and check ShipHero.
 */
export function PoTimeline({
  poNumber,
  events,
  reached,
  late,
  paid,
  total,
  canEdit,
  vendorEmail,
  poMail,
  inShiphero,
  today,
  trackingNumbers = [],
  tracking = {},
  canTrack = false,
}: {
  trackingNumbers?: string[];
  tracking?: Record<string, TrackView>;
  canTrack?: boolean;
  poMail: { from: string; off: string };
  poNumber: string;
  events: PoEvent[];
  reached: Partial<Record<Step, string>>;
  late: string[];
  paid: { paidUsd: number; fees: number; other: { amount: number; currency: string }[] };
  total: number;
  canEdit: boolean;
  vendorEmail: string;
  inShiphero: boolean;
  today: string;
}) {
  const owed = Math.max(0, Math.round((total - paid.paidUsd) * 100) / 100);
  return (
    <section className="card po-timeline">
      <h2 className="home-h">Timeline</h2>
      <ol className="tl-strip">
        {MILESTONES.map((m) => (
          <li key={m} className={reached[m] ? "done" : ""}>
            <span className="tl-dot" aria-hidden="true" />
            <span className="tl-name">{m}</span>
            <span className="tl-date small muted">{reached[m] ?? ""}</span>
          </li>
        ))}
      </ol>
      <p className="small">
        <strong>Paid:</strong> {money(paid.paidUsd)}
        {paid.other.map((o, i) => <span key={i}> + {money(o.amount, o.currency)}</span>)} of {money(total)}
        {paid.other.length === 0 && <> · <strong>Still owed:</strong> {money(owed)}</>}
        {paid.fees > 0 && <> · Payment fees {money(paid.fees)}</>}
      </p>
      {late.map((l) => (
        <p key={l} className="notice small">{l}</p>
      ))}
      {trackingNumbers.length > 0 && <Shipments numbers={trackingNumbers} tracking={tracking} poNumber={poNumber} canTrack={canTrack} />}
      {events.length > 0 && (
        <ul className="tl-events small">
          {[...events].reverse().map((e) => (
            <li key={e.id}>
              <strong>{e.step}</strong> · {e.date}
              {e.amount != null && <> · {money(e.amount, e.currency)}</>}
              {e.fees ? <> (fees {money(e.fees)})</> : null}
              {e.tracking && <> · Tracking <code>{e.tracking}</code></>}
              {e.note && <> · {e.note}</>}
              <span className="muted"> · {e.by}</span>
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="tl-actions">
          <AddStep poNumber={poNumber} today={today} next={MILESTONES.find((m) => !reached[m]) ?? "Note"} />
          <EmailPo poNumber={poNumber} vendorEmail={vendorEmail} sent={!!reached.Sent} poMail={poMail} />
          {inShiphero && <CheckShiphero poNumber={poNumber} />}
        </div>
      )}
    </section>
  );
}

function AddStep({ poNumber, today, next }: { poNumber: string; today: string; next: Step }) {
  const [step, setStep] = useState<Step>(next);
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(addPoEventAction, null);
  const paid = step === "Deposit paid" || step === "Balance paid";
  return (
    <form action={action} className="tl-add inline-form" key={state?.ok ? state.message : "form"}>
      <input type="hidden" name="poNumber" value={poNumber} />
      <select name="step" value={step} onChange={(e) => setStep(e.target.value as Step)} aria-label="Step">
        {PO_EVENT_STEPS.map((s) => <option key={s}>{s}</option>)}
      </select>
      <input type="date" name="date" defaultValue={today} aria-label="Date" />
      {paid && (
        <>
          <input name="amount" inputMode="decimal" placeholder="Amount" aria-label="Amount paid" size={9} required />
          <input name="currency" defaultValue="USD" aria-label="Currency" size={4} />
          <input name="fees" inputMode="decimal" placeholder="Fees (USD)" aria-label="Payment fees in USD" size={9} />
        </>
      )}
      {step === "Shipped" && <input name="tracking" placeholder="Tracking number" aria-label="Tracking number" />}
      <input name="note" placeholder={step === "Note" ? "Note" : "Note (optional)"} aria-label="Note" required={step === "Note"} />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Adding…" : "Add"}</button>
      {state && <span className={state.ok ? "ok small" : "fail small"} role="status">{state.message}</span>}
    </form>
  );
}

function EmailPo({ poNumber, vendorEmail, sent, poMail }: { poNumber: string; vendorEmail: string; sent: boolean; poMail: { from: string; off: string } }) {
  const [asking, setAsking] = useState(false);
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(emailPoAction, null);
  if (state?.ok) return <p className="ok small" role="status">{state.message}</p>;
  if (!vendorEmail) return <p className="muted small">To email this PO, add the vendor&apos;s email on its vendor page.</p>;
  if (poMail.off) return <p className="muted small">Email PO to vendor: {poMail.off}</p>;
  if (!asking) {
    return (
      <p>
        <button type="button" className="secondary" onClick={() => setAsking(true)}>{sent ? "Email PO again" : "Email PO to vendor"}</button>
        <span className="muted small"> From {poMail.from} to {vendorEmail}, with a reply checklist (confirm quantities and price, ready date, invoice, tracking) and a production package zip per product (production specifications PDF, printable barcodes and case labels).</span>
      </p>
    );
  }
  return (
    <form action={action} className="delete-note confirm" role="alertdialog" aria-label="Email this PO to the vendor?">
      <input type="hidden" name="poNumber" value={poNumber} />
      <input type="hidden" name="confirm" value="yes" />
      <p><strong>Email PO {poNumber} to {vendorEmail}?</strong> It goes from {poMail.from}, signed with your name, with a production package zip per product attached (production specifications PDF, barcodes, case labels), and is logged as Sent.</p>
      <div className="row-actions">
        <button type="submit" disabled={pending}>{pending ? "Sending…" : "Yes, email it"}</button>
        <button type="button" className="secondary" onClick={() => setAsking(false)} disabled={pending}>Cancel</button>
        {state && !state.ok && <span className="fail" role="status">{state.message}</span>}
      </div>
    </form>
  );
}

function CheckShiphero({ poNumber }: { poNumber: string }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(syncShipheroAction, null);
  return (
    <form action={action} className="inline-form">
      <input type="hidden" name="poNumber" value={poNumber} />
      <button type="submit" className="secondary" disabled={pending}>{pending ? "Checking…" : "Check ShipHero now"}</button>
      <span className="muted small"> Units received and tracking, read from ShipHero (also every morning).</span>
      {state && <span className={state.ok ? "ok small" : "fail small"} role="status"> {state.message}</span>}
    </form>
  );
}

/** Where the PO's shipment is, from the carrier (17TRACK), with a button to start or refresh it. */
function Shipments({ numbers, tracking, poNumber, canTrack }: { numbers: string[]; tracking: Record<string, TrackView>; poNumber: string; canTrack: boolean }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(trackPoAction, null);
  return (
    <div className="po-shipments small">
      <strong>Shipment tracking</strong>
      <ul>
        {numbers.map((n) => {
          const v = tracking[n];
          return (
            <li key={n}>
              <a href={v?.url ?? `https://t.17track.net/en#nums=${encodeURIComponent(n)}`} target="_blank" rel="noopener noreferrer"><code>{n}</code></a>{" "}
              {v ? (
                <>
                  <span className={v.isProblem ? "fail" : v.delivered ? "ok" : ""}>{v.words}</span>
                  <span className="muted"> · {v.line}</span>
                  {v.events.length > 1 && (
                    <details>
                      <summary className="muted">All scans</summary>
                      <ul>
                        {v.events.map((e, i) => (
                          <li key={i}>{e.at.slice(0, 16).replace("T", " ")} · {e.description}{e.location ? ` (${e.location})` : ""}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                </>
              ) : (
                <span className="muted">Not followed yet.</span>
              )}
            </li>
          );
        })}
      </ul>
      {canTrack && (
        <form action={action} className="inline-form">
          <input type="hidden" name="poNumber" value={poNumber} />
          <button type="submit" className="secondary" disabled={pending}>{pending ? "Asking 17TRACK…" : numbers.every((n) => tracking[n]) ? "Refresh tracking" : "Follow with 17TRACK"}</button>
          <span className="muted"> Updates also arrive by themselves as the carrier scans it.</span>
          {state && <span className={state.ok ? "ok small" : "fail small"} role="status"> {state.message}</span>}
        </form>
      )}
    </div>
  );
}
