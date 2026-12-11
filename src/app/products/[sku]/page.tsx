import { Suspense } from "react";
import Link from "next/link";
import { splitVendors } from "@/lib/subvendors";
import { changeLog, cogsHistory, PRODUCT_EDITABLE_FIELDS, products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { fmtMoney } from "@/lib/po";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";
import { cogsMismatch } from "@/lib/cogs-check";

export default function ProductPage({ params }: PageProps<"/products/[sku]">) {
  return (
    <section>
      <p><Link href="/products" className="back">← All products</Link></p>
      <Suspense fallback={<p className="muted">Loading product…</p>}>
        <Product params={params} />
      </Suspense>
    </section>
  );
}

async function Product({ params }: { params: PageProps<"/products/[sku]">["params"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  const sku = decodeURIComponent((await params).sku);

  let all, vendorRows, history, log;
  try {
    const db = getDb();
    [all, vendorRows, history, log] = await Promise.all([
      db.readTable(products),
      db.readTable(vendors),
      db.readTable(cogsHistory),
      db.readTable(changeLog),
    ]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const product = all.find((r) => r.values.sku === sku);
  if (!product) return <p className="error">No product with SKU {sku}.</p>;
  const vendorNames = vendorRows.map((r) => String(r.values.name));
  const cogs = history.filter((r) => r.values.sku === sku).reverse();
  // Every change to this product, from the Change Log: edits here and pushes to Shopify.
  const changes = log
    .filter((r) => (r.values.table === products.name || r.values.table === "Shopify") && r.values.recordId === sku)
    .filter((r) => !["Last Updated", "Updated By"].includes(String(r.values.field)))
    .reverse()
    .slice(0, 100);

  return (
    <>
      <div className="page-head">
        <h1>{sku} · {String(product.values.name ?? "")}</h1>
        {user.can("labels.edit") && <span className="head-actions">
          <Link className="button secondary" href={`/labels?type=case&sku=${encodeURIComponent(sku)}`}>Case label</Link>
          <Link className="button secondary" href={`/labels?type=unit&sku=${encodeURIComponent(sku)}`}>Unit barcode</Link>
          <Link className="button secondary" href={`/labels?type=unit-origin&sku=${encodeURIComponent(sku)}`}>With origin</Link>
          <Link className="button secondary" href={`/products/otw-upload?sku=${encodeURIComponent(sku)}`}>OTW upload</Link>
        </span>}
      </div>
      <VendorLinks primary={product.values.primaryVendor} subs={product.values.subvendors} known={vendorNames} canView={user.can("vendors.view")} />
      {cogsMismatch(product.values) && <p className="cell-warn warn-line">⚠ {cogsMismatch(product.values)}</p>}
      <p className="muted small">Changing COGS also adds a row to COGS History. Every change is listed under History below.</p>
      <RecordForm
        mode="edit"
        table="products"
        id={sku}
        rowNumber={product.rowNumber}
        values={product.values}
        fields={fieldDefs(products, PRODUCT_EDITABLE_FIELDS, { primaryVendor: vendorNames }, { subvendors: vendorNames })}
        readOnly={!user.can("products.edit")}
      />
      <h2>COGS history</h2>
      {cogs.length ? (
        <table className="grid narrow">
          <thead><tr><th>When</th><th className="num">Previous</th><th className="num">New</th><th>By</th><th>Notes</th></tr></thead>
          <tbody>
            {cogs.map((r) => (
              <tr key={r.rowNumber}>
                <td>{String(r.values.timestamp ?? "").slice(0, 10)}</td>
                <td className="num">{fmtMoney(r.values.previousCogs)}</td>
                <td className="num">{fmtMoney(r.values.newCogs)}</td>
                <td>{r.values.changedBy}</td>
                <td className="small">{r.values.notes}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No COGS changes recorded.</p>
      )}
      <h2>History</h2>
      {changes.length ? (
        <table className="grid">
          <thead><tr><th>When (UTC)</th><th>Field</th><th>Old</th><th>New</th><th>By</th></tr></thead>
          <tbody>
            {changes.map((r) => (
              <tr key={r.rowNumber}>
                <td>{String(r.values.timestamp ?? "").replace("T", " ").slice(0, 16)}</td>
                <td>{r.values.table === "Shopify" ? `Shopify: ${r.values.field}` : r.values.field}</td>
                <td className="wrap small">{r.values.oldValue}</td>
                <td className="wrap small">{r.values.newValue}</td>
                <td className="small">{r.values.user}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="muted">No changes recorded since the import.</p>
      )}
    </>
  );
}

/** The product's vendors, each linking to its vendor page (the reverse of the vendor page's product list). */
function VendorLinks({ primary, subs, known, canView }: { primary: unknown; subs: unknown; known: string[]; canView: boolean }) {
  const p = String(primary ?? "").trim();
  const others = splitVendors(subs).filter((s) => s !== p);
  if (!p && !others.length) return <p className="muted small">No vendor yet.</p>;
  const link = (name: string) =>
    canView && known.includes(name) ? (
      <Link className="po-link" href={`/vendors/${encodeURIComponent(name)}`}>{name}</Link>
    ) : (
      <span>{name}</span>
    );
  return (
    <p className="vendor-links">
      {p && <>Vendor: {link(p)}</>}
      {others.length > 0 && (
        <>
          {p ? " · " : ""}Subvendors:{" "}
          {others.map((o, i) => (
            <span key={o}>{i > 0 ? ", " : ""}{link(o)}</span>
          ))}
        </>
      )}
    </p>
  );
}
