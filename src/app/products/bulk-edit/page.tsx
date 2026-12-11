import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { PRODUCT_EDITABLE_FIELDS, products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { BulkEditForm } from "@/components/BulkEditForm";

export const metadata: Metadata = { title: "Bulk edit products" };

export default function BulkEditPage({ searchParams }: PageProps<"/products/bulk-edit">) {
  return (
    <section>
      <p><Link href="/products" className="back">← Products</Link></p>
      <h1>Bulk edit products</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <BulkEdit searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function BulkEdit({ searchParams }: { searchParams: PageProps<"/products/bulk-edit">["searchParams"] }) {
  const user = await getCurrentUser("products.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  const p = await searchParams;
  const skus = [p.sku].flat().filter((s): s is string => typeof s === "string" && s !== "");
  if (!skus.length) {
    return <p className="error">No products chosen. <Link className="po-link" href="/products">Tick products on the Products page</Link>, then press Bulk edit.</p>;
  }
  let rows;
  try {
    rows = await getDb().readTable(products);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const chosen = rows.filter((r) => skus.includes(String(r.values.sku)));
  const fields = PRODUCT_EDITABLE_FIELDS.map((k) => products.columns.find((c) => c.key === k)!)
    // Fields unique to each product (name, barcodes) can't sensibly be set in bulk.
    .filter((c) => !c.readOnly && !["updatedAt", "updatedBy", "name", "unitBarcode", "caseIdBarcode"].includes(c.key))
    .map((c) => ({ key: c.key, label: c.header, type: c.type, options: c.options }));
  return (
    <>
      <p className="muted">Sets one field to the same value on every product below. Each change is checked, saved in one write, and logged in the product&apos;s History.</p>
      <BulkEditForm skus={chosen.map((r) => String(r.values.sku))} fields={fields} />
      <h2>{chosen.length} product{chosen.length === 1 ? "" : "s"}</h2>
      <ul className="small">
        {chosen.map((r) => (
          <li key={r.rowNumber}><Link className="po-link" href={`/products/${encodeURIComponent(String(r.values.sku))}`}>{String(r.values.sku)}</Link> {String(r.values.name ?? "")}</li>
        ))}
      </ul>
    </>
  );
}
