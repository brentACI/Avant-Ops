import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { ProductsNav } from "@/components/ProductsNav";
import { productNotes, products } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { SheetError } from "@/components/SheetError";
import { fmtWhen } from "@/components/ProductNotes";
import { skuFamily, summarize } from "@/lib/product-notes";

export const metadata: Metadata = { title: "Product Developer Notes" };

export default function DevNotesPage({ searchParams }: PageProps<"/products/notes">) {
  return (
    <section>
      <div className="page-head">
        <h1>Product Developer Notes</h1>
      </div>
      <ProductsNav active="/products/notes" />
      <Suspense fallback={<p className="muted">Loading notes…</p>}>
        <List searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/products/notes">["searchParams"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const all = (await searchParams).show === "all";
  let productRows: SheetRecord[], noteRows: SheetRecord[];
  try {
    const db = getDb();
    [productRows, noteRows] = await Promise.all([db.readTable(products), db.readTableIfExists(productNotes)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const summary = summarize(noteRows);
  // One row per product family: its first SKU (for the link), a name, and whether it's still in development.
  const families = new Map<string, { sku: string; name: string; skus: string[]; draft: boolean }>();
  for (const r of productRows) {
    const sku = String(r.values.sku);
    const f = skuFamily(sku);
    const had = families.get(f);
    const draft = r.values.status === "Draft";
    if (!had) families.set(f, { sku, name: String(r.values.name ?? "").replace(/\s+-\s+[^-]+$/, "").replace(/\s*\((?:BLK|Red|Grey|Teal)\)$/i, ""), skus: [sku], draft });
    else {
      had.skus.push(sku);
      had.draft = had.draft && draft;
    }
  }
  const rows = [...families.entries()]
    .filter(([f, v]) => all || summary.has(f) || v.draft)
    .sort(([fa, a], [fb, b]) => (summary.get(fb)?.lastAt ?? "").localeCompare(summary.get(fa)?.lastAt ?? "") || Number(b.draft) - Number(a.draft) || fa.localeCompare(fb));
  const orphans = [...summary.keys()].filter((f) => !families.has(f));
  return (
    <>
      <p className="muted">
        Every product&apos;s running notes: quotes, tests, timelines and decisions, signed by whoever wrote them. Colors and spare
        parts of a product share one feed. {all ? <Link className="plain-link" href="/products/notes">Show only products in development or with notes</Link> : <Link className="plain-link" href="/products/notes?show=all">Show every product</Link>}
      </p>
      <table className="grid dev-list">
        <thead><tr><th>Product</th><th>Stage</th><th className="num">Notes</th><th>Latest note</th></tr></thead>
        <tbody>
          {rows.map(([f, v]) => {
            const s = summary.get(f);
            return (
              <tr key={f}>
                <td><Link className="po-link" href={`/products/${encodeURIComponent(v.sku)}#dev-notes`}>{f} · {v.name}</Link>{v.skus.length > 1 && <span className="muted small">{v.skus.join(", ")}</span>}</td>
                <td>{v.draft ? "In development" : "Launched"}</td>
                <td className="num">{s?.count ?? 0}</td>
                <td className="small">{s ? <><span className="muted">{s.lastBy || "Someone"} · {fmtWhen(s.lastAt)}</span><span>{s.lastText.length > 140 ? `${s.lastText.slice(0, 140)}…` : s.lastText}</span></> : <span className="muted">No notes yet</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {orphans.length > 0 && <p className="muted small">Notes for products not in the product list: {orphans.join(", ")}.</p>}
    </>
  );
}
