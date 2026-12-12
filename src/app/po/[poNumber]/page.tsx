import { Suspense } from "react";
import Link from "next/link";
import { poLines, products, vendors } from "@/schema/db";
import { PoTimeline } from "@/components/PoTimeline";

import { readSuggestions } from "@/lib/po-suggest";
import { decidePoSuggestion } from "../actions";
import { eventsFor, lateSteps, milestoneDates, paidOn, readPoEvents } from "@/lib/po-timeline";
import { poTrackingNumbers, trackingViews } from "@/lib/tracking";
import { getTrack17 } from "@/lib/services";
import { vendorEmails } from "@/lib/po-email";
import { todayIso } from "@/lib/forms";
import { io } from "next/cache";
import { fmtMoney, outstanding, lineTotals, poShared, poShipping, receivedQty, sumTotals } from "@/lib/po";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { LineEditor } from "@/components/LineEditor";
import { PoStatusForm } from "@/components/PoStatusForm";
import { PoDetailsForm } from "@/components/PoDetailsForm";
import { PoReceiveAllButton } from "@/components/PoReceiveAllButton";
import { PoShipheroButton } from "@/components/PoShipheroButton";
import { usLines } from "@/lib/shiphero-po";
import { getPoMailer, shipheroReady } from "@/lib/services";
import { PoCloseForm, PoReceiveForm } from "@/components/PoReceiveForm";
import type { SheetRecord } from "@/schema/types";

const poMailFrom = () => {
  const p = getPoMailer();
  return p.mailer ? { from: p.address, off: "" } : { from: "", off: p.reason };
};

export default function PoDetailPage({ params }: PageProps<"/po/[poNumber]">) {
  return (
    <section>
      <p><Link href="/po" className="back">← All PO lines</Link></p>
      <Suspense fallback={<p className="muted">Loading from the Avant Ops DB…</p>}>
        <PoDetail params={params} />
      </Suspense>
    </section>
  );
}

async function PoDetail({ params }: { params: PageProps<"/po/[poNumber]">["params"] }) {
  const user = await getCurrentUser("po.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;

  const { poNumber: raw } = await params;
  const poNumber = decodeURIComponent(raw);

  let all: SheetRecord[];
  try {
    all = await getDb().readTable(poLines);
  } catch (error) {
    return <SheetError error={error} />;
  }
  const lines = all.filter((r) => r.values.poNumber === poNumber);
  if (lines.length === 0) {
    return <p className="error">No lines found for PO {poNumber}. </p>;
  }

  const shippingMethods = [...new Set(all.map((r) => String(r.values.shippingMethod ?? "")).filter(Boolean))].sort();
  const ship = poShared(lines.map((l) => l.values), "shippingMethod");
  const over = poShared(lines.map((l) => l.values), "expectedOverride");
  const calculated = lines.map((l) => lineTotals(l.values).calculatedArrival ?? "").filter(Boolean).sort().pop() ?? null;
  const created = lines.map((l) => String(l.values.dateCreated ?? "")).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0] ?? null;
  let leadBySku = new Map<string, number | null>();
  try {
    leadBySku = new Map((await getDb().readTable(products)).map((p) => [String(p.values.sku), typeof p.values.leadTimeDays === "number" ? p.values.leadTimeDays : null]));
  } catch {
    /* fall back to the line's stored lead time */
  }
  const openLines = lines.filter((l) => l.values.status !== "Closed" && l.values.status !== "Canceled");
  const canReceive = lines.some((l) => l.values.status === "Ordered" || (l.values.status === "Received" && outstanding(l.values).total > 0) || receivedQty(l.values) > 0);
  const vendors = [...new Set(lines.map((r) => String(r.values.vendor ?? "")))].join(", ");
  const statuses = [...new Set(lines.map((r) => String(r.values.status ?? "")))];
  const totals = sumTotals(lines.map((r) => r.values));
  const us = usLines(lines.map((l) => l.values));

  return (
    <>
      <div className="page-head">
        <h1>PO {poNumber}</h1>
        <div className="actions">
          <Link className="button secondary" href={`/po/new?po=${encodeURIComponent(poNumber)}`}>Add lines</Link>
          <Link className="button secondary" href={`/po/${encodeURIComponent(poNumber)}/print?type=rfq`}>RFQ</Link>
          <Link className="button" href={`/po/${encodeURIComponent(poNumber)}/print`}>Print / PDF</Link>
        </div>
      </div>
      <p className="muted">
        {vendors} · {lines.length} line{lines.length === 1 ? "" : "s"} · {totals.orderQty.toLocaleString("en-US")} units ·{" "}
        {fmtMoney(totals.landed)} landed · Status: {statuses.join(" / ")}
      </p>
      <PoStatusForm poNumber={poNumber} current={statuses.length === 1 ? statuses[0] : ""} />
      <PoDetailsForm
        poNumber={poNumber}
        method={ship.value}
        override={over.value}
        mixed={[ship.mixed ? "shipping method" : "", over.mixed ? "expected arrival" : ""].filter(Boolean)}
        calculated={calculated}
        created={created}
        choices={shippingMethods}
        shipping={poShipping(lines.map((l) => l.values))}
      />
      {user.can("po.edit") && us.length > 0 && (
        <Suspense fallback={null}>
          <ShipheroSend poNumber={poNumber} lines={lines.map((l) => l.values)} />
        </Suspense>
      )}
      <Suspense fallback={null}>
        <VendorSuggestions poNumber={poNumber} canEdit={user.can("po.edit")} />
      </Suspense>
      <Suspense fallback={null}>
        <Timeline poNumber={poNumber} vendor={String(lines[0].values.vendor ?? "")} total={totals.landed} canEdit={user.can("po.edit")} inShiphero={lines.some((l) => !!l.values.shipheroPo)} />
      </Suspense>
      {/* Receiving starts once a PO is ordered; Close is there until every line is closed. All in one card. */}
      {lines.some((l) => l.values.status !== "Closed" && l.values.status !== "Canceled") ? (
        <section className="card po-receive-card" aria-label={canReceive ? "Receive" : "Close"}>
          <h2>{canReceive ? "Receive" : "Close PO"}</h2>
          {openLines.some((l) => l.values.status === "Ordered" || receivedQty(l.values) > 0) && (
            <PoReceiveAllButton poNumber={poNumber} units={openLines.reduce((s, l) => s + outstanding(l.values).total, 0)} />
          )}
          {canReceive && (
            <PoReceiveForm poNumber={poNumber} lines={lines.map((l) => l.values)} />
          )}
          <PoCloseForm poNumber={poNumber} missing={lines.filter((l) => l.values.status === "Ordered").reduce((s, l) => s + outstanding(l.values).total, 0)} />
        </section>
      ) : (
        <p className="card muted">This PO is closed: it no longer counts in any inventory math. Any units that never arrived are noted on their line.</p>
      )}
      <p className="muted small">
        Order qty, subtotal, landed cost and expected arrival are calculated from the fields below. Status, shipping method, shipping cost and expected arrival are set for the whole PO above; lead time comes from each product. Every save stamps
        Last Updated and Updated By and is recorded in the Change Log.
      </p>
      {lines.map((line) => (
        <LineEditor key={line.rowNumber} rowNumber={line.rowNumber} values={line.values} productLead={leadBySku.has(String(line.values.sku)) ? leadBySku.get(String(line.values.sku))! : null} />
      ))}
    </>
  );
}

/** Send to ShipHero (US warehouse lines only), or where it already went. */
async function ShipheroSend({ poNumber, lines }: { poNumber: string; lines: SheetRecord["values"][] }) {
  const us = usLines(lines);
  const sentId = lines.map((l) => String(l.shipheroPo ?? "")).find(Boolean) ?? "";
  const configured = sentId ? true : await shipheroReady().catch(() => false);
  return (
    <PoShipheroButton
      poNumber={poNumber}
      skus={new Set(us.map((l) => String(l.sku))).size}
      units={us.reduce((s, l) => s + (Number(l.usQty) || 0), 0)}
      sentId={sentId}
      configured={configured}
    />
  );
}

/** PO updates Claude read from the vendor's emails, waiting for Apply or Dismiss. */
async function VendorSuggestions({ poNumber, canEdit }: { poNumber: string; canEdit: boolean }) {
  const list = (await readSuggestions(getDb()).catch(() => [])).filter((s) => s.poNumber === poNumber && s.status === "New");
  if (!list.length) return null;
  return (
    <section className="card po-suggest" aria-label="Suggested from vendor email">
      <h3>
        Suggested from vendor email <span className="nav-badge inline-badge">{list.length}</span>
      </h3>
      <p className="muted small">Claude read these from the vendor&apos;s replies. Nothing is on the timeline until you apply it.</p>
      <ul className="po-suggest-list">
        {list.map((s) => (
          <li key={s.id}>
            <div>
              <strong>{s.step}</strong> <span className="muted">{s.date}</span>
              {s.amount !== null ? <> · {s.amount.toLocaleString("en-US")} {s.currency}</> : null}
              {s.tracking ? <> · tracking {s.tracking}</> : null}
              {s.note ? <p className="small">{s.note}</p> : null}
              <p className="muted small">From {s.from} · &quot;{s.subject}&quot;</p>
            </div>
            {canEdit && (
              <form action={decidePoSuggestion} className="po-suggest-actions">
                <input type="hidden" name="id" value={s.id} />
                <button type="submit" name="decision" value="apply">Apply</button>
                <button type="submit" name="decision" value="dismiss" className="secondary">Dismiss</button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The PO timeline: steps, payments, late steps, and the email / ShipHero buttons. */
async function Timeline({ poNumber, vendor, total, canEdit, inShiphero }: { poNumber: string; vendor: string; total: number; canEdit: boolean; inShiphero: boolean }) {
  await io(); // today's date
  const db = getDb();
  const [all, vendorRows] = await Promise.all([readPoEvents(db).catch(() => []), db.readTable(vendors).catch(() => [])]);
  const events = eventsFor(all, poNumber);
  const today = todayIso();
  const numbers = poTrackingNumbers(events);
  const [tracking, track17] = numbers.length ? await Promise.all([trackingViews(db, numbers).catch(() => ({})), getTrack17().then(Boolean).catch(() => false)]) : [{}, false];
  const v = vendorRows.find((r) => r.values.name === vendor)?.values ?? {};
  return (
    <PoTimeline
      poNumber={poNumber}
      events={events}
      reached={milestoneDates(events)}
      late={lateSteps(events, today)}
      paid={paidOn(events)}
      total={total}
      canEdit={canEdit}
      vendorEmail={vendorEmails(v).join(", ")}
      poMail={poMailFrom()}
      inShiphero={inShiphero}
      today={today}
      trackingNumbers={numbers}
      tracking={tracking}
      canTrack={canEdit && track17}
    />
  );
}
