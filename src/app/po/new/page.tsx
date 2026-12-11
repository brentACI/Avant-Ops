import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { poLines, products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fmtMoney } from "@/lib/po";
import { PoLinesForm, type QtyRow } from "@/components/PoLinesForm";
import { openIssuesBySku } from "@/lib/issues";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "New PO" };

export default function NewPoPage({ searchParams }: PageProps<"/po/new">) {
  return (
    <section>
      <p><Link href="/po" className="back">← All PO lines</Link></p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <NewPo searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function NewPo({ searchParams }: { searchParams: PageProps<"/po/new">["searchParams"] }) {
  const user = await getCurrentUser("po.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const params = await searchParams;
  const po = typeof params.po === "string" ? params.po : "";
  let vendor = typeof params.vendor === "string" ? params.vendor : "";

  let vendorRows, prods, lines;
  try {
    const db = getDb();
    [vendorRows, prods, lines] = await Promise.all([db.readTable(vendors), db.readTable(products), db.readTable(poLines)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  if (po) vendor = String(lines.find((l) => l.values.poNumber === po)?.values.vendor ?? vendor);

  if (!vendor) {
    return (
      <>
        <h1>New PO</h1>
        <form className="card search">
          <label className="fields">
            Vendor
            <select name="vendor" required defaultValue="">
              <option value="" disabled>Pick a vendor</option>
              {vendorRows.map((v) => <option key={v.rowNumber} value={String(v.values.name)}>{v.values.name}</option>)}
            </select>
          </label>
          <button type="submit">Next</button>
        </form>
      </>
    );
  }

  const theirs = prods.filter((p) => p.values.primaryVendor === vendor && p.values.status !== "Discontinued");
  const rows: QtyRow[] = theirs.map((p) => ({
    sku: String(p.values.sku),
    name: String(p.values.name ?? ""),
    group: vendor,
    caseQty: typeof p.values.caseQty === "number" ? p.values.caseQty : null,
    us: 0,
    nl: 0,
    info: [fmtMoney(p.values.unitCost), typeof p.values.leadTimeDays === "number" ? p.values.leadTimeDays : "—"],
  }));

  return (
    <>
      <h1>{po ? `Add lines to PO ${po}` : "New PO"} · {vendor}</h1>
      <p className="muted">
        Enter quantities for the SKUs to order. Lines start as Draft with the product&apos;s current unit cost, lead time,
        barcodes and estimated shipping; edit them on the PO afterwards.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No products list {vendor} as their primary vendor.</p>
      ) : (
        <PoLinesForm rows={rows} infoHeaders={["Unit cost", "Lead"]} useSelection={false} vendor={vendor} po={po || undefined} showOffice submitLabel={po ? `Add to PO ${po}` : "Create PO"} issues={await openIssuesBySku(getDb())} />
      )}
    </>
  );
}
