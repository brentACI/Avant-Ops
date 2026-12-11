import { Fragment, Suspense } from "react";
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
import { pickColumns, readPref } from "@/lib/prefs";
import { DEFAULT_PRODUCT_COLUMNS, PRODUCT_COLUMN_KEYS, PRODUCT_COLUMN_LABELS, type ProductColumn } from "@/lib/product-columns";
import { saveProductColumns } from "./actions";
import { PendingButton } from "@/components/PendingButton";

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

  let rows, savedCols;
  try {
    [rows, savedCols] = await Promise.all([getDb().readTable(products), readPref(getDb(), user.email, "products.columns").catch(() => null)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const cols = pickColumns(savedCols, PRODUCT_COLUMN_KEYS, DEFAULT_PRODUCT_COLUMNS) as ProductColumn[];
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

  const cell = (c: ProductColumn, v: Values) => {
    switch (c) {
      case "name": return <td className="name-cell">{String(v.name ?? "")}</td>;
      case "status": return <td>{String(v.status ?? "")}</td>;
      case "vendor": return <td>{v.primaryVendor && user.can("vendors.view") ? <Link className="plain-link" href={`/vendors/${encodeURIComponent(String(v.primaryVendor))}`}>{String(v.primaryVendor)}</Link> : String(v.primaryVendor ?? "")}</td>;
      case "barcode": return <td>{String(v.unitBarcode ?? "")}</td>;
      case "caseQty": return <td className="num">{fmtNum(v.caseQty)}</td>;
      case "unitCost": return <td className="num">{fmtMoney(v.unitCost)}</td>;
      case "shipEst": return <td className="num">{fmtMoney(v.shippingCostEstimate)}</td>;
      case "cogs": return <td className={`num${cogsMismatch(v as never) ? " cell-warn" : ""}`} title={cogsMismatch(v as never) ?? undefined}>{fmtMoney(v.cogs)}</td>;
      case "retail": return <td className="num">{fmtMoney(v.retailPrice)}</td>;
      case "margin": return <td className="num" style={marginColor(margin(v))}>{fmtPct(margin(v))}</td>;
      case "leadTime": return <td className="num">{fmtNum(v.leadTimeDays)}</td>;
      case "origin": return <td>{String(v.countryOfOrigin ?? "")}</td>;
      case "hsCode": return <td>{String(v.hsCode ?? "")}</td>;
      case "weight": return <td className="num">{fmtNum(v.weightLbs)}</td>;
      case "dims": return <td className="num">{dims(v)}</td>;
      case "launchGroup": return <td>{String(v.launchGroup ?? "")}</td>;
      case "gaps": { const g = productGaps(v); return <td className="warn small">{g.length ? `No ${g.join(", ")}` : ""}</td>; }
    }
  };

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
      <details className="col-picker">
        <summary className="button secondary">Columns ({cols.length})</summary>
        <form action={saveProductColumns} className="col-picker-panel">
          <p className="muted small">Pick what the table shows. Saved for you on every device.</p>
          <div className="col-picker-grid">
            {PRODUCT_COLUMN_KEYS.map((k) => (
              <label key={k}><input type="checkbox" name="col" value={k} defaultChecked={cols.includes(k)} /> {PRODUCT_COLUMN_LABELS[k]}</label>
            ))}
          </div>
          <div className="row-actions">
            <PendingButton pendingText="Saving…">Save view</PendingButton>
            <button type="submit" name="reset" value="1" className="secondary">Reset to default</button>
          </div>
        </form>
      </details>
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
        <table className="grid products-table">
          <thead>
            <tr>
              <th><SelectAll name="sku" label="Select all shown products" /></th>{th("SKU", "sku")}
              {cols.map((c) => <Fragment key={c}>{th(PRODUCT_COLUMN_LABELS[c], c, NUMERIC.has(c))}</Fragment>)}
            </tr>
          </thead>
          <tbody>
            {ordered.map((r) => {
              const v = r.values;
              return (
                <tr key={r.rowNumber}>
                  <td><input type="checkbox" name="sku" value={String(v.sku)} aria-label={`Select ${v.sku}`} /></td>
                  <td><Link className="po-link" href={`/products/${encodeURIComponent(String(v.sku))}`}>{v.sku}</Link></td>
                  {cols.map((c) => <Fragment key={c}>{cell(c, v)}</Fragment>)}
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

const PRODUCT_SORTS = ["sku", ...PRODUCT_COLUMN_KEYS] as const;
const NUMERIC = new Set<ProductColumn>(["caseQty", "unitCost", "shipEst", "cogs", "retail", "margin", "leadTime", "weight"]);
const dims = (v: Values) => (["lengthIn", "widthIn", "heightIn"].some((k) => num(v[k]) !== null) ? ["lengthIn", "widthIn", "heightIn"].map((k) => fmtNum(v[k]) || "–").join(" × ") : "");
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
    case "status": return String(v.status ?? "");
    case "barcode": return String(v.unitBarcode ?? "");
    case "shipEst": return num(v.shippingCostEstimate);
    case "origin": return String(v.countryOfOrigin ?? "");
    case "hsCode": return String(v.hsCode ?? "");
    case "weight": return num(v.weightLbs);
    case "dims": return num(v.lengthIn);
    case "launchGroup": return String(v.launchGroup ?? "");
  }
}
