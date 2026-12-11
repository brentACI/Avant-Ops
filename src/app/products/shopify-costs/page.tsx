import { Suspense } from "react";
import { ProductsNav } from "@/components/ProductsNav";
import type { Metadata } from "next";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { fetchVariantCosts } from "@/lib/shopify";
import { compareCosts } from "@/lib/cogs-sync";
import { CostPushForm } from "@/components/CostPushForm";
import { SheetError } from "@/components/SheetError";

export const metadata: Metadata = { title: "COGS vs Shopify" };

export default function ShopifyCostsPage() {
  return (
    <section>
      <h1>COGS vs Shopify</h1>
      <ProductsNav active="/products/shopify-costs" />
      <p className="muted">
        Compares each product&apos;s COGS in this app with the unit cost in Shopify, live. Tick the ones to fix and push the
        app&apos;s COGS to Shopify. Replaces the old &quot;Shopify Sync&quot; menu in Product MASTER.
      </p>
      <Suspense fallback={<p className="muted">Reading Shopify costs… (takes a few seconds)</p>}>
        <Costs />
      </Suspense>
    </section>
  );
}

async function Costs() {
  const user = await getCurrentUser("costs.edit");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let result;
  try {
    const [prods, costs] = await Promise.all([getDb().readTable(products), fetchVariantCosts(getShopify())]);
    result = compareCosts(prods.map((r) => r.values), costs);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const { mismatches, matching, missingInShopify } = result;
  return (
    <>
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
    </>
  );
}
