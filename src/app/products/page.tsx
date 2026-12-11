import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { products, PRODUCT_STATUSES } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { fmtMoney, fmtNum } from "@/lib/po";
import { SheetError } from "@/components/SheetError";
import { SortTh } from "@/components/SortTh";
import { SelectAll } from "@/components/SelectAll";
import { ProductsNav } from "@/components/ProductsNav";
import { heatScale } from "@/lib/heat";
import { parseSort, sortBy } from "@/lib/sort";
import { cogsMismatch } from "@/lib/cogs-check";

export const metadata: Metadata = { title: "Products" };

export default function ProductsPage({ searchParams }: PageProps<"/products">) {
  return (
    <section>
      <div className="page-head">
        <h1>Products</h1>
        <span className="head-actions">
          <Link href="/products/new" className="button">New product</Link>
        </span>
      </div>
      <ProductsNav active="/products" />
      <Suspense fallback={<p className="muted">Loading products…</p>}>
        <ProductList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function ProductList({ searchParams }: { searchParams: PageProps<"/products">["searchParams"] }) {
  const user = await getCurrentUser("products.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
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
  const sort = parseSort(params, PRODUCT_SORTS, "sku");
  // Margin colors scale to the spread of all products' margins: lowest red, highest green.
  const marginColor = heatScale(rows.map((r) => margin(r.values)));
  const ordered = sortBy(shown, (r) => productSortValue(r.values, sort.key), sort.dir);
  const th = (label: string, col: ProductSort, num?: boolean) => (
    <SortTh label={label} col={col} path="/products" params={params} sort={sort} num={num} />
  );

  return (
    <>
      <form className="search">
        <input name="q" defaultValue={q} placeholder="Search SKU, name or vendor" />
        <input type="hidden" name="status" value={status} />
        {typeof params.sort === "string" && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button type="submit" className="secondary">Search</button>
      </form>
      <nav className="filters" aria-label="Filter by status">
        {[...PRODUCT_STATUSES, "all"].map((s) => (
          <Link key={s} href={`/products?status=${s}${q ? `&q=${encodeURIComponent(q)}` : ""}${typeof params.sort === "string" ? `&sort=${params.sort}&dir=${sort.dir}` : ""}`} className={s === status ? "active" : ""}>
            {s === "all" ? "All" : s}
            {(s === "Active" || s === "Draft") && <span className="filter-count">{rows.filter((r) => r.values.status === s).length}</span>}
          </Link>
        ))}
      </nav>
      <form method="get" action="/labels">
      <div className="bulk-bar sel-toolbar">
        <span className="sel-hint muted">{shown.length} products. Tick rows (shift-click for a range) to act on them.</span>
        <strong className="sel-count" data-selected-count="" />
        <span className="sel-actions">
          {user.can("products.edit") && (
            <span className="tool-group">
              <span className="tool-label">Edit</span>
              <button type="submit" formAction="/products/bulk-edit">Bulk edit…</button>
            </span>
          )}
          {user.can("labels.edit") && (
            <>
              <span className="tool-group">
                <span className="tool-label">Print labels</span>
                <button type="submit" name="type" value="case" className="secondary">Case labels</button>
                <button type="submit" name="type" value="unit" className="secondary">Unit barcodes</button>
                <button type="submit" name="type" value="unit-origin" className="secondary">Unit barcodes + origin</button>
              </span>
              <span className="tool-group">
                <span className="tool-label">Export</span>
                <button type="submit" formAction="/products/otw-upload" className="secondary">OTW upload file</button>
              </span>
            </>
          )}
        </span>
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr>
              <th><SelectAll name="sku" label="Select all shown products" /></th>{th("SKU", "sku")}{th("Name", "name")}{th("Vendor", "vendor")}{th("Case qty", "caseQty", true)}
              {th("Unit cost", "unitCost", true)}{th("COGS", "cogs", true)}{th("Retail", "retail", true)}
              {th("Margin", "margin", true)}{th("Lead time", "leadTime", true)}{th("Gaps", "gaps")}
            </tr>
          </thead>
          <tbody>
            {ordered.map((r) => {
              const v = r.values;
              const gaps = productGaps(v);
              return (
                <tr key={r.rowNumber}>
                  <td><input type="checkbox" name="sku" value={String(v.sku)} aria-label={`Select ${v.sku}`} /></td>
                  <td><Link className="po-link" href={`/products/${encodeURIComponent(String(v.sku))}`}>{v.sku}</Link></td>
                  <td>{v.name}</td>
                  <td>{v.primaryVendor && user.can("vendors.view") ? <Link className="plain-link" href={`/vendors/${encodeURIComponent(String(v.primaryVendor))}`}>{v.primaryVendor}</Link> : v.primaryVendor}</td>
                  <td className="num">{fmtNum(v.caseQty)}</td>
                  <td className="num">{fmtMoney(v.unitCost)}</td>
                  <td className={`num${cogsMismatch(v) ? " cell-warn" : ""}`} title={cogsMismatch(v) ?? undefined}>{fmtMoney(v.cogs)}</td>
                  <td className="num">{fmtMoney(v.retailPrice)}</td>
                  <td className="num" style={marginColor(margin(v))}>{fmtPct(margin(v))}</td>
                  <td className="num">{fmtNum(v.leadTimeDays)}</td>
                  <td className="warn small">{gaps.length ? `No ${gaps.join(", ")}` : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      </form>
    </>
  );
}

const PRODUCT_SORTS = ["sku", "name", "vendor", "caseQty", "unitCost", "cogs", "retail", "margin", "leadTime", "gaps"] as const;
type ProductSort = (typeof PRODUCT_SORTS)[number];
type Values = Record<string, unknown>;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const missing = (v: unknown) => v === null || v === undefined || v === "";

/** Gross margin on retail: (retail - COGS) / retail. Blank when either is missing. */
function margin(v: Values): number | null {
  const retail = num(v.retailPrice);
  const cogs = num(v.cogs);
  return retail && cogs !== null ? (retail - cogs) / retail : null;
}

const fmtPct = (n: number | null) => (n === null ? "" : `${Math.round(n * 100)}%`);

function productGaps(v: Values): string[] {
  return [
    missing(v.unitBarcode) && "barcode",
    missing(v.unitCost) && "cost",
    missing(v.primaryVendor) && "vendor",
    missing(v.caseQty) && "case qty",
  ].filter((g): g is string => Boolean(g));
}

function productSortValue(v: Values, key: ProductSort): string | number | null {
  switch (key) {
    case "sku": return String(v.sku ?? "");
    case "name": return String(v.name ?? "");
    case "vendor": return String(v.primaryVendor ?? "");
    case "caseQty": return num(v.caseQty);
    case "unitCost": return num(v.unitCost);
    case "cogs": return num(v.cogs);
    case "retail": return num(v.retailPrice);
    case "margin": return margin(v);
    case "leadTime": return num(v.leadTimeDays);
    case "gaps": return productGaps(v).length || null;
  }
}
