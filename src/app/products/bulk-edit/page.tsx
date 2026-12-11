import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { PRODUCT_EDITABLE_FIELDS, products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { BulkEditForm } from "@/components/BulkEditForm";

export const metadata: Metadata = { title: "Edit selected products" };

export default function BulkEditPage({ searchParams }: PageProps<"/products/bulk-edit">) {
  return (
    <section>
      <p><Link href="/products" className="back">← Products</Link></p>
      <h1>Edit selected products</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <BulkEdit searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function BulkEdit({ searchParams }: { searchParams: PageProps<"/products/bulk-edit">["searchParams"] }) {
  const user = await getCurrentUser("products.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const p = await searchParams;
  const skus = [p.sku].flat().filter((s): s is string => typeof s === "string" && s !== "");
  if (!skus.length) {
    return <p className="error">No products chosen. <Link className="po-link" href="/products">Tick products on the Products page</Link>, then press Bulk edit.</p>;
  }
  let rows, vendorNames: string[];
  try {
    const db = getDb();
    const [p, v] = await Promise.all([db.readTable(products), db.readTable(vendors)]);
    rows = p;
    vendorNames = v.map((r) => String(r.values.name));
  } catch (e) {
    return <SheetError error={e} />;
  }
  const chosen = skus.flatMap((sku) => rows.filter((r) => String(r.values.sku) === sku));
  const fields = PRODUCT_EDITABLE_FIELDS.map((k) => products.columns.find((c) => c.key === k)!)
    // Subvendors are a multi-pick and launch checklist ticks are made on the product page.
    .filter((c) => !c.readOnly && !["updatedAt", "updatedBy", "subvendors", "launchChecklist"].includes(c.key))
    .map((c) => ({ key: c.key, label: c.header, type: c.type, options: c.key === "primaryVendor" ? ["", ...vendorNames] : c.options }));
  const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  return (
    <>
      <p className="muted">
        Edit the ticked products like a spreadsheet. Pick the columns you need, change any cell, or type a value in
        &quot;Apply to all&quot; and press ↓ to copy it down the column. Nothing is saved until you press Save changes; every
        change is logged in that product&apos;s History.
      </p>
      <BulkEditForm
        rows={chosen.map((r) => ({ sku: String(r.values.sku), name: str(r.values.name), values: Object.fromEntries(fields.map((f) => [f.key, str(r.values[f.key])])) }))}
        fields={fields}
      />
    </>
  );
}
