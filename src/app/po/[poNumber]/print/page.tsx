import { io } from "next/cache";
import { Suspense } from "react";
import Link from "next/link";
import { poLines, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { fmtMoney, fmtNum, lineTotals, sumTotals } from "@/lib/po";
import { todayIso } from "@/lib/forms";
import { PrintButton } from "@/components/PrintButton";
import { SheetError } from "@/components/SheetError";

/**
 * Printable purchase order or request for quote. "Print / Save as PDF" uses
 * the browser's print dialog, so there's no PDF library to maintain.
 * The RFQ version shows quantities only, no costs.
 */
export default function PrintPage({ params, searchParams }: PageProps<"/po/[poNumber]/print">) {
  return (
    <Suspense fallback={<p className="muted">Preparing document…</p>}>
      <Doc params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Doc({
  params,
  searchParams,
}: {
  params: PageProps<"/po/[poNumber]/print">["params"];
  searchParams: PageProps<"/po/[poNumber]/print">["searchParams"];
}) {
  const user = await getCurrentUser("po.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  await io(); // reads today's date below
  const poNumber = decodeURIComponent((await params).poNumber);
  const rfq = (await searchParams).type === "rfq";

  let lines, vendorRows, settings;
  try {
    const db = getDb();
    [lines, vendorRows, { values: settings }] = await Promise.all([db.readTable(poLines), db.readTable(vendors), readSettings(db)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const mine = lines.filter((l) => l.values.poNumber === poNumber).map((l) => l.values);
  if (!mine.length) return <p className="error">No lines found for PO {poNumber}.</p>;
  const vendorName = String(mine[0].vendor ?? "");
  const vendor = vendorRows.find((v) => v.values.name === vendorName)?.values ?? {};
  const totals = sumTotals(mine);
  const shipping = mine.reduce((sum, l) => sum + (typeof l.shippingCost === "number" ? l.shippingCost : 0), 0);
  const has = (k: string) => mine.some((l) => typeof l[k] === "number" && (l[k] as number) > 0);
  const shipTo = [
    has("usQty") && { label: "US warehouse", address: settings["warehouse.us"] },
    has("nlQty") && { label: "EU warehouse (NL)", address: settings["warehouse.nl"] },
    has("officeQty") && { label: "US design office", address: settings["warehouse.office"] },
  ].filter(Boolean) as { label: string; address: string }[];
  const dated = mine.map((l) => String(l.dateCreated ?? "")).sort()[0] || todayIso();
  const arrival = mine.map((l) => lineTotals(l).expectedArrival ?? "").sort().pop() || "";
  const methods = [...new Set(mine.map((l) => String(l.shippingMethod ?? "")).filter(Boolean))].join(", ");
  const title = rfq ? "Request for Quote" : "Purchase Order";
  const missing = <span className="warn no-print">Add this in Settings</span>;

  return (
    <>
      <div className="print-bar no-print">
        <Link href={`/po/${encodeURIComponent(poNumber)}`} className="button secondary">← Back to PO</Link>
        <Link href={`?type=${rfq ? "po" : "rfq"}`} className="button secondary">Switch to {rfq ? "PO" : "RFQ"}</Link>
        <PrintButton />
      </div>
      <article className="doc">
        <header className="doc-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/avant-logo.png" alt={settings["company.name"]} />
          <div className="doc-title">
            <h1>{title}</h1>
            <p><strong>{rfq ? "RFQ" : "PO"} #{poNumber}</strong></p>
            <p>{formatDate(dated)}</p>
          </div>
        </header>
        <section className="doc-cols">
          <div>
            <h3>Supplier</h3>
            <p>
              <strong>{vendorName}</strong>
              {vendor.contactName ? `\nAttn: ${vendor.contactName}` : ""}
              {vendor.email ? `\n${vendor.email}` : ""}
              {vendor.phone ? `\n${vendor.phone}` : ""}
              {vendor.addressEnglish ? `\n${vendor.addressEnglish}` : ""}
            </p>
          </div>
          {shipTo.map((s) => (
            <div key={s.label}>
              <h3>Ship to: {s.label}</h3>
              <p>{s.address || missing}</p>
            </div>
          ))}
          {!rfq && (
            <div>
              <h3>Bill to</h3>
              <p>{settings["company.billTo"] || missing}</p>
            </div>
          )}
        </section>
        <section className="doc-cols doc-facts">
          {!rfq && <div><h3>Payment terms</h3><p>{String(vendor.paymentTerms ?? "") || "—"}</p></div>}
          <div><h3>Shipping method</h3><p>{methods || "—"}</p></div>
          {!rfq && <div><h3>Expected arrival</h3><p>{arrival ? formatDate(arrival) : "—"}</p></div>}
        </section>
        <table className="grid">
          <thead>
            <tr>
              <th>SKU</th><th>Product</th><th>Barcode</th><th>Case ID</th><th className="num">Case qty</th>
              {has("usQty") && <th className="num">US</th>}
              {has("nlQty") && <th className="num">EU (NL)</th>}
              {has("officeQty") && <th className="num">Office</th>}
              <th className="num">Total units</th>
              {!rfq && <><th className="num">Unit cost</th><th className="num">Line total</th></>}
            </tr>
          </thead>
          <tbody>
            {mine.map((l) => {
              const t = lineTotals(l);
              return (
                <tr key={String(l.lineId)}>
                  <td>{l.sku}</td><td>{l.productName}</td><td>{l.unitBarcode}</td><td>{l.caseIdBarcode}</td><td className="num">{fmtNum(l.caseQty)}</td>
                  {has("usQty") && <td className="num">{fmtNum(l.usQty)}</td>}
                  {has("nlQty") && <td className="num">{fmtNum(l.nlQty)}</td>}
                  {has("officeQty") && <td className="num">{fmtNum(l.officeQty)}</td>}
                  <td className="num">{fmtNum(t.orderQty)}</td>
                  {!rfq && <><td className="num">{fmtMoney(l.unitCost)}</td><td className="num">{fmtMoney(t.subtotal)}</td></>}
                </tr>
              );
            })}
          </tbody>
        </table>
        <section className="doc-bottom">
          <div className="doc-notes">
            <h3>Notes to supplier</h3>
            <p>
              {rfq ? "Please quote unit price, tooling or mold fees, production lead time and shipping options for the quantities above.\n" : ""}
              {settings["po.terms"]}
              {settings["po.requirements"] ? "\nSee page 2: PO Requirements." : ""}
            </p>
          </div>
          <table className="doc-totals">
            <tbody>
              {rfq ? (
                <tr><th>Total units</th><td>{fmtNum(totals.orderQty)}</td></tr>
              ) : (
                <>
                  <tr><th>Subtotal</th><td>{fmtMoney(totals.subtotal)}</td></tr>
                  <tr><th>Shipping</th><td>{fmtMoney(shipping)}</td></tr>
                  <tr className="grand"><th>Total</th><td>{fmtMoney(totals.landed)}</td></tr>
                </>
              )}
            </tbody>
          </table>
        </section>
        <footer className="doc-footer">
          {settings["company.name"]}
          {settings["company.address"] ? ` · ${settings["company.address"].replace(/\n+/g, ", ")}` : ""}
          {settings["company.email"] ? ` · ${settings["company.email"]}` : ""}
        </footer>
        {settings["po.requirements"] && (
          <section className="doc-page2">
            <h2>PO Requirements</h2>
            <p className="doc-terms">{settings["po.requirements"]}</p>
          </section>
        )}
      </article>
    </>
  );
}

/** "2026-12-09" -> "December 9, 2026". */
function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}
