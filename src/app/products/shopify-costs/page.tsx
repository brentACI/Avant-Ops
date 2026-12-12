import { Suspense } from "react";
import { ProductsNav } from "@/components/ProductsNav";
import type { Metadata } from "next";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { fetchVariantCosts } from "@/lib/shopify";
import { compareCosts } from "@/lib/cogs-sync";
import { fetchVariantInfo, findGaps, GAP_SECTIONS, gapKey, type Gap, type VariantInfo } from "@/lib/shopify-gaps";
import { GapSectionForm, type GapRow } from "@/components/GapSectionForm";
import type { CellValue } from "@/schema/types";
import { CostPushForm } from "@/components/CostPushForm";
import { SheetError } from "@/components/SheetError";
import Link from "next/link";
import { findProductDataGaps } from "@/lib/product-data-gaps";

export const metadata: Metadata = { title: "Gaps" };

/** Gaps (Brent, 2026-12-11/12): missing product data in the app, then where the app and Shopify disagree. */
export default function ShopifyGapsPage() {
  return (
    <section>
      <h1>Gaps</h1>
      <ProductsNav active="/products/shopify-costs" />
      <Suspense fallback={<p className="muted">Reading products…</p>}>
        <ProductData />
      </Suspense>
      <p className="muted">
        Below, each active product in this app is compared with the same SKU in Shopify, live. The app is the source of truth: fix the app&apos;s values
        right here, then push them to Shopify, ticked rows or a whole section at a time. Every save and push asks first.
      </p>
      <Suspense fallback={<p className="muted">Reading Shopify… (takes a few seconds)</p>}>
        <Gaps />
      </Suspense>
    </section>
  );
}

/** Active products missing vendor, unit cost, unit barcode or case qty. No Shopify call. */
async function ProductData() {
  let rows;
  try {
    rows = findProductDataGaps((await getDb().readTable(products)).map((r) => r.values));
  } catch (e) {
    return <SheetError error={e} />;
  }
  return (
    <>
      <h2 id="product-data" className="gap-head">Product data <span className={`pill ${rows.length ? "pill-overdue" : "pill-closed"}`}>{rows.length ? `${rows.length} product${rows.length === 1 ? "" : "s"}` : "Complete"}</span></h2>
      {rows.length ? (
        <table className="grid compact">
          <thead><tr><th>SKU</th><th>Name</th><th>Missing</th></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.sku}>
                <td><Link className="po-link" href={`/products/${encodeURIComponent(g.sku)}`}>{g.sku}</Link></td>
                <td>{g.name}</td>
                <td className="warn small">{g.missing.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="ok">Every active product has a vendor, unit cost, unit barcode and case qty.</p>
      )}
    </>
  );
}

async function Gaps() {
  const user = await getCurrentUser("costs.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let cost, gaps, gapError, byS;
  try {
    const client = getShopify();
    const [prods, costs, info] = await Promise.all([
      getDb().readTable(products),
      fetchVariantCosts(client),
      fetchVariantInfo(client).then(
        (map) => ({ map, error: "" }),
        (e: unknown) => ({ map: new Map<string, VariantInfo>(), error: e instanceof Error ? e.message : String(e) }),
      ),
    ]);
    cost = compareCosts(prods.map((r) => r.values), costs);
    gaps = findGaps(prods.map((r) => r.values), info.map);
    gapError = info.error;
    byS = new Map(prods.map((r) => [String(r.values.sku ?? "").trim(), r.values]));
  } catch (e) {
    return <SheetError error={e} />;
  }
  const { mismatches, matching, missingInShopify } = cost;
  const canEdit = user.can("products.edit");
  const toRow = (g: Gap): GapRow => {
    const v = byS.get(g.sku) ?? {};
    const keys = FIELD_KEYS[g.field] ?? [];
    return {
      key: gapKey(g),
      sku: g.sku,
      name: g.name,
      field: g.field,
      app: g.app,
      shopify: g.shopify,
      pushable: !!g.push,
      inputs: keys.map(([key, label, numeric]) => ({ key, label, numeric, value: cellText(v[key]) })),
    };
  };
  return (
    <>
      <nav className="gap-jump small">
        Jump to: <a href="#product-data">Product data</a> · <a href="#cogs">COGS ({mismatches.length})</a>
        {GAP_SECTIONS.map((s) => <span key={s}> · <a href={`#${slug(s)}`}>{s} ({gaps.sections[s].length})</a></span>)}
      </nav>

      <h2 id="cogs" className="gap-head">COGS <span className={`pill ${mismatches.length ? "pill-overdue" : "pill-closed"}`}>{mismatches.length ? `${mismatches.length} to fix` : "All match"}</span></h2>
      <div className="kpis">
        <div className={`kpi ${mismatches.length ? "alert" : "good"}`}>
          <span className="kpi-label">Mismatches</span>
          <strong className="kpi-value">{mismatches.length}</strong>
          <span className="kpi-note">App COGS ≠ Shopify unit cost</span>
        </div>
        <div className="kpi good">
          <span className="kpi-label">Matching</span>
          <strong className="kpi-value">{matching}</strong>
          <span className="kpi-note">Within half a cent</span>
        </div>
        <div className={`kpi ${missingInShopify.length ? "alert" : "good"}`}>
          <span className="kpi-label">Active, not in Shopify</span>
          <strong className="kpi-value">{missingInShopify.length}</strong>
          <span className="kpi-note">{missingInShopify.slice(0, 6).map((m) => m.sku).join(", ") || "None"}</span>
        </div>
      </div>
      {mismatches.length ? <CostPushForm rows={mismatches} /> : <p className="ok">Every product&apos;s COGS matches Shopify.</p>}

      {gapError && <p className="error">Couldn&apos;t read prices, barcodes, tariff codes and weights from Shopify: {gapError}</p>}
      {!gapError && GAP_SECTIONS.map((s) => {
        const rows = gaps.sections[s];
        return (
          <div key={s}>
            <h2 id={slug(s)} className="gap-head">{s} <span className={`pill ${rows.length ? "pill-overdue" : "pill-closed"}`}>{rows.length ? `${rows.length} gap${rows.length === 1 ? "" : "s"}` : "All match"}</span></h2>
            {rows.length ? (
              <GapSectionForm section={s} rows={rows.map(toRow)} canEdit={canEdit} />
            ) : (
              <p className="ok">No gaps.</p>
            )}
          </div>
        );
      })}
    </>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "");

/** The app fields behind each gap row: [key, label, numeric]. */
const FIELD_KEYS: Record<string, [string, string, boolean][]> = {
  "Retail price": [["retailPrice", "Retail price", true]],
  "Unit barcode": [["unitBarcode", "Unit barcode", false]],
  "HS code": [["hsCode", "HS code", false]],
  "Country of origin": [["countryOfOrigin", "Country", false]],
  "Weight (lbs)": [["weightLbs", "lbs", true]],
};

const cellText = (v: CellValue | undefined) => (v === null || v === undefined ? "" : String(v).trim());
