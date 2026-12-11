import { Suspense } from "react";
import type { Metadata } from "next";
import { products } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { marketingSkus } from "@/lib/marketing";
import { usd } from "@/lib/reports";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";
import { getShopify } from "@/lib/services";
import { fetchStoreUrls } from "@/lib/shopify";

export const metadata: Metadata = { title: "Active SKUs · Marketing" };

export default function MarketingSkusPage({ searchParams }: PageProps<"/marketing/skus">) {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/skus" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Skus searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Skus({ searchParams }: { searchParams: PageProps<"/marketing/skus">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const q = String((await searchParams).q ?? "").trim().toLowerCase();
  let all;
  try {
    all = marketingSkus((await getDb().readTable(products)).map((r) => r.values));
  } catch (e) {
    return <SheetError error={e} />;
  }
  // Direct product links from Shopify; if Shopify can't be read, fall back to a store search.
  let urls = new Map<string, string>();
  try {
    urls = await fetchStoreUrls(getShopify());
  } catch {
    /* search links below */
  }
  const shown = q ? all.filter((s) => `${s.sku} ${s.name}`.toLowerCase().includes(q)) : all;
  return (
    <>
      <p className="muted">Every active product, for captions, ads and posts. {all.length} SKUs.</p>
      <form className="search" role="search">
        <input name="q" defaultValue={q} placeholder="Search SKU or name" aria-label="Search SKU or name" />
        <button type="submit" className="secondary">
          Search
        </button>
      </form>
      <div className="table-wrap fit">
        <table className="grid compact mk-skus">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Product</th>
              <th className="num">Retail</th>
              <th>Barcode</th>
              <th>Store</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.sku}>
                <td>{s.sku}</td>
                <td>{s.name}</td>
                <td className="num">{s.retail === null ? "–" : usd(s.retail)}</td>
                <td>{s.barcode}</td>
                <td>
                  {urls.get(s.sku) ? (
                    <a className="plain-link" href={urls.get(s.sku)} target="_blank" rel="noopener noreferrer">View ↗</a>
                  ) : (
                    <a className="plain-link muted" href={`https://avantclimbing.com/search?q=${encodeURIComponent(s.sku)}`} target="_blank" rel="noopener noreferrer" title="Not on the online store, or Shopify couldn't be reached">Search ↗</a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="muted">No active SKUs match.</p>}
    </>
  );
}
