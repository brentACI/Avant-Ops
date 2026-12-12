import { Suspense } from "react";
import Link from "next/link";
import { isSubvendorOf } from "@/lib/subvendors";
import { products, VENDOR_EDITABLE_FIELDS, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";
import { ExternalLink, webUrl } from "@/components/ExternalLink";
import { PAYMENT_TERMS } from "@/lib/payment-terms";

export default function VendorPage({ params }: PageProps<"/vendors/[name]">) {
  return (
    <section>
      <p><Link href="/vendors" className="back">← All vendors</Link></p>
      <Suspense fallback={<p className="muted">Loading vendor…</p>}>
        <Vendor params={params} />
      </Suspense>
    </section>
  );
}

async function Vendor({ params }: { params: PageProps<"/vendors/[name]">["params"] }) {
  const user = await getCurrentUser("vendors.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const name = decodeURIComponent((await params).name);
  let all, prods;
  try {
    const db = getDb();
    [all, prods] = await Promise.all([db.readTable(vendors), db.readTable(products)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const vendor = all.find((r) => r.values.name === name);
  if (!vendor) return <p className="error">No vendor named {name}.</p>;
  const theirs = prods.filter((p) => p.values.primaryVendor === name);
  const asSub = prods.filter((p) => isSubvendorOf(p.values, name));
  return (
    <>
      <div className="page-head">
        <h1>{name}</h1>
        {webUrl(vendor.values.website) && (
          <span className="head-link"><ExternalLink url={vendor.values.website} label="Open website / store" /></span>
        )}
        {user.can("po.edit") && <Link className="button" href={`/po/new?vendor=${encodeURIComponent(name)}`}>New PO for this vendor</Link>}
      </div>
      <RecordForm mode="edit" table="vendors" id={name} rowNumber={vendor.rowNumber} values={vendor.values} fields={fieldDefs(vendors, VENDOR_EDITABLE_FIELDS, { paymentTerms: [...PAYMENT_TERMS] })} readOnly={!user.can("vendors.edit")} />
      <h2>Products ({theirs.length})</h2>
      <ul className="small">
        {theirs.map((p) => (
          <li key={p.rowNumber}><Link className="po-link" href={`/products/${encodeURIComponent(String(p.values.sku))}`}>{p.values.sku}</Link> {p.values.name}</li>
        ))}
      </ul>
      {asSub.length > 0 && (
        <>
          <h2>Listed as a subvendor ({asSub.length})</h2>
          <p className="muted small">Reference only: these products have another primary vendor.</p>
          <ul className="small">
            {asSub.map((p) => (
              <li key={p.rowNumber}><Link className="po-link" href={`/products/${encodeURIComponent(String(p.values.sku))}`}>{p.values.sku}</Link> {p.values.name} <span className="muted">(primary: {String(p.values.primaryVendor ?? "none")})</span></li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
