import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "New product" };

export default function NewProductPage() {
  return (
    <section>
      <p><Link href="/products" className="back">← All products</Link></p>
      <h1>New product</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <NewProduct />
      </Suspense>
    </section>
  );
}

async function NewProduct() {
  const user = await getCurrentUser("products.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  let vendorRows;
  try {
    vendorRows = await getDb().readTable(vendors);
  } catch (e) {
    return <SheetError error={e} />;
  }
  return (
    <RecordForm
      mode="create"
      table="products"
      values={{ status: "Draft" }}
      fields={fieldDefs(products, products.columns.map((c) => c.key), { primaryVendor: vendorRows.map((r) => String(r.values.name)) }, { subvendors: vendorRows.map((r) => String(r.values.name)) })}
    />
  );
}
