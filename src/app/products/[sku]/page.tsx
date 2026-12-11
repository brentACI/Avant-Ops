import { Suspense } from "react";
import Link from "next/link";
import { cogsHistory, PRODUCT_EDITABLE_FIELDS, products, vendors } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fieldDefs } from "@/lib/fields";
import { fmtMoney } from "@/lib/po";
import { RecordForm } from "@/components/RecordForm";
import { SheetError } from "@/components/SheetError";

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
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  const sku = decodeURIComponent((await params).sku);

  let all, vendorRows, history;
  try {
    const db = getDb();
    [all, vendorRows, history] = await Promise.all([db.readTable(products), db.readTable(vendors), db.readTable(cogsHistory)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const product = all.find((r) => r.values.sku === sku);
  if (!product) return <p className="error">No product with SKU {sku}.</p>;
  const vendorNames = vendorRows.map((r) => String(r.values.name));
  const cogs = history.filter((r) => r.values.sku === sku).reverse();

  return (
    <>
      <h1>{sku} · {String(product.values.name ?? "")}</h1>
      <p className="muted small">Changing COGS also adds a row to COGS History. Every change is in the Change Log.</p>
      <RecordForm
        mode="edit"
        table="products"
        id={sku}
        rowNumber={product.rowNumber}
        values={product.values}
        fields={fieldDefs(products, PRODUCT_EDITABLE_FIELDS, { primaryVendor: vendorNames })}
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
    </>
  );
}
