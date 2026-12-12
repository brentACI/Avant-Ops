import { io } from "next/cache";
import { Suspense } from "react";
import Link from "next/link";
import { poLines, products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { fmtMoney, fmtNum, lineTotals, sumTotals, supplierLines } from "@/lib/po";
import { todayIso } from "@/lib/forms";
import { PrintButton } from "@/components/PrintButton";
import { DocZoom } from "@/components/DocZoom";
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
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  await io(); // reads today's date below
  const poNumber = decodeURIComponent((await params).poNumber);
  const rfq = (await searchParams).type === "rfq";

  let lines, vendorRows, settings, productRows;
  try {
    const db = getDb();
    [lines, vendorRows, { values: settings }, productRows] = await Promise.all([db.readTable(poLines), db.readTable(vendors), readSettings(db), db.readTableIfExists(products)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const mine = lines.filter((l) => l.values.poNumber === poNumber).map((l) => l.values);
  if (!mine.length) return <p className="error">No lines found for PO {poNumber}.</p>;
  const vendorName = String(mine[0].vendor ?? "");
  const vendor = vendorRows.find((v) => v.values.name === vendorName)?.values ?? {};
  const totals = sumTotals(mine);
  // RFQ: unit cost from Products as an estimate for the vendor to confirm; shipping is to be quoted (Brent, 2026-12-12).
  const masterCost = new Map(productRows.map((p) => [String(p.values.sku ?? "").toUpperCase(), typeof p.values.unitCost === "number" ? p.values.unitCost : null]));
  const estCost = (l: (typeof mine)[number]) => masterCost.get(String(l.sku ?? "").toUpperCase()) ?? (typeof l.unitCost === "number" ? l.unitCost : null);
  const estSubtotal = mine.reduce((t, l) => t + (estCost(l) ?? 0) * (lineTotals(l).orderQty), 0);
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
  const supplier = supplierLines({ ...vendor, name: vendorName });
  // Per-destination quantity columns only when the order is split.
  const split = shipTo.length > 1;
  const pages = settings["po.requirements"] ? 2 : 1;
  const docId = `${rfq ? "RFQ" : "PO"} ${poNumber}`;
  const missing = <span className="warn no-print">Add this in Settings</span>;

  return (
    <>
      <div className="print-bar no-print">
        <Link href={`/po/${encodeURIComponent(poNumber)}`} className="button secondary">← Back to PO</Link>
        <Link href={`?type=${rfq ? "po" : "rfq"}`} className="button secondary">Switch to {rfq ? "PO" : "RFQ"}</Link>
        <PrintButton />
      </div>
      <DocZoom>
      <article className="doc po-doc po-sheet">
        <header className="po-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/avant-logo.png" alt={settings["company.name"]} />
          <div className="po-kind">{rfq ? "Request for quote" : "Purchase order"}</div>
          <div className="po-id">
            <strong>#{rfq ? "RFQ" : "PO"}{poNumber}</strong>
            <span>{formatDate(dated)}</span>
          </div>
        </header>

        <table className="po-box">
          <thead>
            <tr>
              <th className="po-supplier">Vendor</th>
              {shipTo.map((s) => <th key={s.label}>Ship to: {s.label}</th>)}
              {!rfq && <th>Bill to</th>}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                {supplier.name}
                {supplier.lines.map((l, i) => <div key={i}>{l}</div>)}
              </td>
              {shipTo.map((s) => <td key={s.label}>{s.address || missing}</td>)}
              {!rfq && <td>{settings["company.billTo"] || missing}</td>}
            </tr>
          </tbody>
          <thead>
            <tr>
              <th className="po-supplier">{rfq ? "" : "Payment terms"}</th>
              <th colSpan={Math.max(1, shipTo.length)}>Shipping method</th>
              {!rfq && <th>Expected arrival</th>}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{rfq ? "" : String(vendor.paymentTerms ?? "") || "—"}</td>
              <td colSpan={Math.max(1, shipTo.length)}><strong>{methods || "—"}</strong></td>
              {!rfq && <td>{arrival ? formatDate(arrival) : "—"}</td>}
            </tr>
          </tbody>
        </table>

        <table className="po-lines">
          <thead>
            <tr>
              <th>SKU</th><th>Product name</th><th>Barcode</th>
              {split && has("usQty") && <th className="num">US qty</th>}
              {split && has("nlQty") && <th className="num">EU qty</th>}
              {split && has("officeQty") && <th className="num">Office qty</th>}
              <th className="num">{split ? "Total qty" : "Unit qty"}</th>
              <th>Case ID</th><th className="num">Case qty</th>
              {rfq ? <><th className="num">Unit cost (est., please confirm)</th><th className="num">Item total (est.)</th></> : <><th className="num">Unit cost</th><th className="num">Item total (USD)</th></>}
            </tr>
          </thead>
          <tbody>
            {mine.map((l) => {
              const t = lineTotals(l);
              return (
                <tr key={String(l.lineId)}>
                  <td>{l.sku}</td><td>{l.productName}</td><td>{l.unitBarcode}</td>
                  {split && has("usQty") && <td className="num">{fmtNum(l.usQty)}</td>}
                  {split && has("nlQty") && <td className="num">{fmtNum(l.nlQty)}</td>}
                  {split && has("officeQty") && <td className="num">{fmtNum(l.officeQty)}</td>}
                  <td className="num">{fmtNum(t.orderQty)}</td>
                  <td>{l.caseIdBarcode}</td><td className="num">{fmtNum(l.caseQty)}</td>
                  {rfq ? (
                    <><td className="num">{estCost(l) == null ? "Please quote" : fmtMoney(estCost(l))}</td><td className="num">{estCost(l) == null ? "—" : fmtMoney((estCost(l) ?? 0) * t.orderQty)}</td></>
                  ) : (
                    <><td className="num">{fmtMoney(l.unitCost)}</td><td className="num">{fmtMoney(t.subtotal)}</td></>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>

        <div className="po-bottom">
          <div className="po-notes">
            <div className="po-label">Notes to vendor:</div>
            {rfq ? "Unit costs shown are our estimates: please confirm or correct them. Please quote tooling or mold fees, production lead time and shipping options for the quantities above.\n" : ""}
            {settings["po.terms"]}
          </div>
          <table className="po-totals">
            <tbody>
              {rfq ? (
                <>
                  <tr><th>Total units</th><td>{fmtNum(totals.orderQty)}</td></tr>
                  <tr><th>Subtotal (est.)</th><td>{fmtMoney(estSubtotal)}</td></tr>
                  <tr><th>Shipping</th><td>Quote</td></tr>
                </>
              ) : (
                <>
                  <tr><th>Subtotal</th><td>{fmtMoney(totals.subtotal)}</td></tr>
                  <tr><th>Shipping cost</th><td>{fmtMoney(shipping)}</td></tr>
                  <tr className="grand"><th>Total</th><td>{fmtMoney(totals.landed)}</td></tr>
                </>
              )}
            </tbody>
          </table>
        </div>

        <PoFooter settings={settings} page={1} pages={pages} docId={docId} />
      </article>
      {settings["po.requirements"] && (
        <article className="doc po-doc po-sheet">
          <section className="doc-page2">
            <Requirements text={settings["po.requirements"]} company={settings["company.name"]} />
          </section>
          <PoFooter settings={settings} page={2} pages={pages} docId={docId} />
        </article>
      )}
      </DocZoom>
    </>
  );
}

/** "2026-12-09" -> "December 9, 2026". */
function formatDate(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

/** Company line on the left, "Page N of M" on the right, at the foot of each printed page. */
function PoFooter({ settings, page, pages, docId }: { settings: Record<string, string>; page: number; pages: number; docId: string }) {
  return (
    <footer className="po-footer">
      <div>
        {settings["company.name"]}
        {settings["company.address"] ? ` · ${settings["company.address"].replace(/\n+/g, ", ")}` : ""}
        {settings["company.email"] ? <><br />{settings["company.email"]}</> : null}
      </div>
      <div className="po-footer-right">
        <strong>{docId}</strong> · Page {page} of {pages}
      </div>
    </footer>
  );
}

/**
 * Page 2. The text is printed in full, as typed in Settings. Its first line
 * is the title when it starts with "PO Requirements"; ALL-CAPS lines and
 * lines ending in ":" are shown as headings.
 */
function Requirements({ text, company }: { text: string; company: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const hasTitle = /^\s*PO Requirements/i.test(lines[0] ?? "");
  const title = hasTitle ? lines.shift()!.trim() : `PO Requirements · ${company}`;
  return (
    <>
      <h2>{title}</h2>
      <div className="doc-terms po-req">
        {lines.map((l, i) => {
          const t = l.trim();
          if (!t) return <div key={i} className="po-req-gap" />;
          const heading = (/^[A-Z0-9 &/()'-]{4,}$/.test(t) && /[A-Z]{3}/.test(t)) || (/:$/.test(t) && !/^[•-]/.test(t));
          return heading ? <h4 key={i}>{t}</h4> : <div key={i}>{l}</div>;
        })}
      </div>
    </>
  );
}
