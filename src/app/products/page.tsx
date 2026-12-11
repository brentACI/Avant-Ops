import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products, PRODUCT_STATUSES } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fmtMoney, fmtNum } from "@/lib/po";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage({ searchParams }: PageProps<"/products">) {
  return (
    <section>
      <div className="page-head">
        <h1>Products</h1>
        <span className="head-actions">
          <Link href="/products/shopify-costs" className="button secondary">COGS vs Shopify</Link>
          <Link href="/products/new" className="button">New product</Link>
        </span>
      </div>
      <Suspense fallback={<p className="muted">Loading products…</p>}>
        <ProductList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function ProductList({ searchParams }: { searchParams: PageProps<"/products">["searchParams"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.trim().toLowerCase() : "";
  const status = typeof params.status === "string" ? params.status : "Active";

  let rows;
  try {
    rows = await getDb().readTable(products);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const shown = rows.filter((r) => {
    if (status !== "all" && r.values.status !== status) return false;
    if (!q) return true;
    return [r.values.sku, r.values.name, r.values.primaryVendor].some((v) => String(v ?? "").toLowerCase().includes(q));
  });
  const missing = (v: unknown) => v === null || v === "";

  return (
    <>
      <form className="search">
        <input name="q" defaultValue={q} placeholder="Search SKU, name or vendor" />
        <input type="hidden" name="status" value={status} />
        <button type="submit" className="secondary">Search</button>
      </form>
      <nav className="filters" aria-label="Filter by status">
        {[...PRODUCT_STATUSES, "all"].map((s) => (
          <Link key={s} href={`/products?status=${s}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className={s === status ? "active" : ""}>
            {s === "all" ? "All" : s}
          </Link>
        ))}
      </nav>
      <p className="muted">{shown.length} products</p>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th>SKU</th><th>Name</th><th>Vendor</th><th className="num">Case qty</th><th className="num">Unit cost</th>
              <th className="num">COGS</th><th className="num">Retail</th><th className="num">Lead time</th><th>Gaps</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const v = r.values;
              const gaps = [
                missing(v.unitBarcode) && "barcode",
                missing(v.unitCost) && "cost",
                missing(v.primaryVendor) && "vendor",
                missing(v.caseQty) && "case qty",
              ].filter(Boolean);
              return (
                <tr key={r.rowNumber}>
                  <td><Link className="po-link" href={`/products/${encodeURIComponent(String(v.sku))}`}>{v.sku}</Link></td>
                  <td>{v.name}</td>
                  <td>{v.primaryVendor}</td>
                  <td className="num">{fmtNum(v.caseQty)}</td>
                  <td className="num">{fmtMoney(v.unitCost)}</td>
                  <td className="num">{fmtMoney(v.cogs)}</td>
                  <td className="num">{fmtMoney(v.retailPrice)}</td>
                  <td className="num">{fmtNum(v.leadTimeDays)}</td>
                  <td className="warn small">{gaps.length ? `No ${gaps.join(", ")}` : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
