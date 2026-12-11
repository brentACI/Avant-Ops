import { Suspense } from "react";
import Link from "next/link";
import { ProductsNav } from "@/components/ProductsNav";
import type { Metadata } from "next";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { fetchVariantCosts } from "@/lib/shopify";
import { compareCosts } from "@/lib/cogs-sync";
import { fetchVariantInfo, findGaps, GAP_SECTIONS, type VariantInfo } from "@/lib/shopify-gaps";
import { CostPushForm } from "@/components/CostPushForm";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "Gaps vs Shopify" };

/** Where the app and Shopify disagree (Brent, 2026-12-11): COGS (with push), then read-only sections. */
export default function ShopifyGapsPage() {
  return (
    <section>
      <h1>Gaps vs Shopify</h1>
      <ProductsNav active="/products/shopify-costs" />
      <p className="muted">
        Compares each active product in this app with the same SKU in Shopify, live. The app is the source of truth: COGS can be pushed to
        Shopify from here; fix the rest in Shopify (or on the product page if the app is wrong).
      </p>
      <Suspense fallback={<p className="muted">Reading Shopify… (takes a few seconds)</p>}>
        <Gaps />
      </Suspense>
    </section>
  );
}

async function Gaps() {
  const user = await getCurrentUser("costs.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let cost, gaps, gapError;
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
  } catch (e) {
    return <SheetError error={e} />;
  }
  const { mismatches, matching, missingInShopify } = cost;
  return (
    <>
      <nav className="gap-jump small">
        Jump to: <a href="#cogs">COGS ({mismatches.length})</a>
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
            {s === "Weight & dimensions" && <p className="muted small">Shopify has no length, width or height, so dimensions only show when they&apos;re missing in the app.</p>}
            {rows.length ? (
              <div className="table-wrap fit">
                <table className="grid compact">
                  <thead><tr><th>SKU</th><th>Product</th><th>Field</th><th>App</th><th>Shopify</th></tr></thead>
                  <tbody>
                    {rows.map((g) => (
                      <tr key={`${g.sku}-${g.field}`}>
                        <td><Link className="po-link" href={`/products/${encodeURIComponent(g.sku)}`}>{g.sku}</Link></td>
                        <td>{g.name}</td>
                        <td>{g.field}</td>
                        <td className={g.app ? "" : "cell-warn"}>{g.app || "blank"}</td>
                        <td className={g.shopify ? "" : "cell-warn"}>{g.shopify || "blank"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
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
