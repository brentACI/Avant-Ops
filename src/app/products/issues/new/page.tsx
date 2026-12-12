import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { ISSUE_EDITABLE_FIELDS, productIssues, products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs, skuLabels } from "@/lib/fields";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "New product issue" };

export default function NewIssuePage({ searchParams }: PageProps<"/products/issues/new">) {
  return (
    <section>
      <p><Link href="/products/issues" className="back">← All product issues</Link></p>
      <h1>New product issue</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <NewIssue searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function NewIssue({ searchParams }: { searchParams: PageProps<"/products/issues/new">["searchParams"] }) {
  const user = await getCurrentUser("products.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sku = (await searchParams).sku;
  let productRows;
  try {
    productRows = await getDb().readTable(products);
  } catch (e) {
    return <SheetError error={e} />;
  }
  return (
    <RecordForm
      mode="create"
      table="issues"
      values={{ sku: typeof sku === "string" ? sku : null, status: "Open", priority: "Fix on Next PO" }}
      fields={fieldDefs(productIssues, ISSUE_EDITABLE_FIELDS, { sku: productRows.map((r) => String(r.values.sku)) }, {}, { sku: skuLabels(productRows) })}
    />
  );
}
