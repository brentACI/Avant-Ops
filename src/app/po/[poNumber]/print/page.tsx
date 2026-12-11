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
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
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
  const shipping = mine.reduce((s, l) => s + (typeof l.shippingCost === "number" ? l.shippingCost : 0), 0);
  const has = (k: string) => mine.some((l) => typeof l[k] === "number" && (l[k] as number) > 0);
  const shipTo = [
    has("usQty") && { label: "US warehouse", address: settings["warehouse.us"] },
    has("nlQty") && { label: "NL warehouse", address: settings["warehouse.nl"] },
    has("officeQty") && { label: "Design office", address: settings["warehouse.office"] },
  ].filter(Boolean) as { label: string; address: string }[];
  const dated = mine.map((l) => String(l.dateCreated ?? "")).sort()[0] || todayIso();
  const title = rfq ? "Request for Quote" : "Purchase Order";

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
            <p>Date: {dated}</p>
          </div>
        </header>
        <section className="doc-cols">
          <div>
            <h3>From</h3>
            <p><strong>{settings["company.name"]}</strong>{"\n"}{settings["company.address"]}{settings["company.email"] ? `\n${settings["company.email"]}` : ""}</p>
          </div>
          <div>
            <h3>Vendor</h3>
            <p><strong>{vendorName}</strong>{vendor.contactName ? `\nAttn: ${vendor.contactName}` : ""}{vendor.email ? `\n${vendor.email}` : ""}{vendor.phone ? `\n${vendor.phone}` : ""}</p>
          </div>
          {shipTo.map((s) => (
            <div key={s.label}>
              <h3>Ship to: {s.label}</h3>
              <p>{s.address || <span className="warn no-print">Add this address in Settings</span>}</p>
            </div>
          ))}
        </section>
        <table className="grid">
          <thead>
            <tr>
              <th>SKU</th><th>Product</th><th>Barcode</th><th className="num">Case qty</th>
              {has("usQty") && <th className="num">US</th>}
              {has("nlQty") && <th className="num">NL</th>}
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
                  <td>{l.sku}</td><td>{l.productName}</td><td>{l.unitBarcode}</td><td className="num">{fmtNum(l.caseQty)}</td>
                  {has("usQty") && <td className="num">{fmtNum(l.usQty)}</td>}
                  {has("nlQty") && <td className="num">{fmtNum(l.nlQty)}</td>}
                  {has("officeQty") && <td className="num">{fmtNum(l.officeQty)}</td>}
                  <td className="num">{fmtNum(t.orderQty)}</td>
                  {!rfq && <><td className="num">{fmtMoney(l.unitCost)}</td><td className="num">{fmtMoney(t.subtotal)}</td></>}
                </tr>
              );
            })}
            {!rfq && (
              <>
                <tr className="totals"><td colSpan={99} className="num">Subtotal {fmtMoney(totals.subtotal)} · Shipping {fmtMoney(shipping)} · Total {fmtMoney(totals.landed)}</td></tr>
              </>
            )}
            {rfq && <tr className="totals"><td colSpan={99} className="num">Total units {fmtNum(totals.orderQty)}</td></tr>}
          </tbody>
        </table>
        {rfq && <p className="doc-terms">Please quote unit price, tooling or mold fees, production lead time and shipping options for the quantities above.</p>}
        {settings["po.terms"] && <p className="doc-terms">{settings["po.terms"]}</p>}
        {!rfq && vendor.paymentTerms && <p className="doc-terms">Payment terms: {String(vendor.paymentTerms)}</p>}
      </article>
    </>
  );
}
