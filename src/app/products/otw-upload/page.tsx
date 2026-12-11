import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { otwFileName, otwUploadRows, SHIPHERO_HEADERS } from "@/lib/labels";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "OTW upload" };

/** Preview and download of the ShipHero product upload for OTW. Replaces the old "Create OTW Upload" menu. */
export default function OtwUploadPage({ searchParams }: PageProps<"/products/otw-upload">) {
  return (
    <section>
      <p><Link href="/products" className="back">← Products</Link></p>
      <h1>OTW product upload</h1>
      <p className="muted">ShipHero&apos;s product import format, for adding new SKUs at the OTW warehouse. Download the CSV and upload it in ShipHero.</p>
      <Suspense fallback={<p className="muted">Building the file…</p>}>
        <Upload searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

async function Upload({ searchParams }: { searchParams: PageProps<"/products/otw-upload">["searchParams"] }) {
  const user = await getCurrentUser("labels.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant Ops admin to give you a role that includes it.</p>;
  const skus = list((await searchParams).sku);
  if (!skus.length) return <p className="error">No products chosen. Tick products on the Products page first.</p>;
  let rows;
  try {
    rows = await getDb().readTable(products);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const chosen = skus.map((s) => rows.find((r) => r.values.sku === s)?.values).filter((v) => !!v);
  const { rows: out, warnings } = otwUploadRows(chosen);
  const show = ["Name", "SKU", "Barcode", "Value", "Price", "Weight", "Height", "Width", "Length", "Country Of Manufacture", "Tariff Code"] as const;
  const idx = show.map((h) => SHIPHERO_HEADERS.indexOf(h));
  const query = skus.map((s) => `sku=${encodeURIComponent(s)}`).join("&");
  return (
    <>
      {warnings.length > 0 && (
        <div className="card fail small">
          <p>Missing data (the file still includes these rows; fix them on the product page if OTW needs them):</p>
          <ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      <div className="line-actions">
        <a className="button" href={`/products/otw-upload/csv?${query}`} download={otwFileName(skus)}>Download CSV ({out.length} row{out.length === 1 ? "" : "s"})</a>
        <span className="muted small">{otwFileName(skus)} · all {SHIPHERO_HEADERS.length} ShipHero columns</span>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead><tr>{show.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>
            {out.map((r) => (
              <tr key={String(r[1])}>{idx.map((i, j) => <td key={j}>{r[i]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
