/**
 * One-time read of product data from ShipHero (Brent, 2026-12-11): SKU, weight, dimensions, tariff code,
 * origin and customs description, as a CSV in the warehouse format the Import page already reads
 * (parseWarehouseCsv). READ ONLY: ShipHero product data is the warehouse's and is never written.
 */
import { shipheroGraphql } from "./shiphero";
import { toCsv } from "./labels";

interface Node {
  sku: string | null;
  name: string | null;
  tariff_code?: string | null;
  country_of_manufacture?: string | null;
  customs_description?: string | null;
  dimensions?: { weight: string | null; height: string | null; width: string | null; length: string | null } | null;
}
type Page = { products: { data: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: { node: Node }[] } } };

const query = (extra: string) => `query($cursor: String) {
  products {
    data(first: 100, after: $cursor) {
      pageInfo { hasNextPage endCursor }
      edges { node { sku name tariff_code country_of_manufacture ${extra} dimensions { weight height width length } } }
    }
  }
}`;

export const EXPORT_HEADERS = ["SKU", "Name", "Weight", "Length", "Width", "Height", "Tariff Code", "Country Of Manufacture", "Customs Description"];

/** Every ShipHero product, paged. */
export async function fetchShipheroProducts(run: <T>(q: string, v: Record<string, unknown>) => Promise<T> = shipheroGraphql): Promise<Node[]> {
  let extra = "customs_description";
  const out: Node[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page++) {
    let data: Page;
    try {
      data = await run<Page>(query(extra), { cursor });
    } catch (e) {
      // Some accounts don't expose customs_description; carry on without it.
      if (extra && /customs_description/i.test(e instanceof Error ? e.message : String(e))) {
        extra = "";
        page--;
        continue;
      }
      throw e;
    }
    out.push(...data.products.data.edges.map((x) => x.node));
    if (!data.products.data.pageInfo.hasNextPage) break;
    cursor = data.products.data.pageInfo.endCursor;
  }
  return out;
}

const n = (v: string | null | undefined) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? String(x) : "";
};

/** The CSV, one row per SKU (first wins), sorted by SKU. Zero dimensions are left blank. */
export function shipheroProductsCsv(nodes: Node[]): { csv: string; count: number } {
  const seen = new Map<string, string[]>();
  for (const p of nodes) {
    const sku = (p.sku ?? "").trim();
    if (!sku || seen.has(sku)) continue;
    const d = p.dimensions ?? null;
    seen.set(sku, [sku, p.name ?? "", n(d?.weight), n(d?.length), n(d?.width), n(d?.height), p.tariff_code ?? "", p.country_of_manufacture ?? "", p.customs_description ?? ""]);
  }
  const rows = [...seen.values()].sort((a, b) => a[0].localeCompare(b[0], "en", { numeric: true }));
  return { csv: toCsv([EXPORT_HEADERS, ...rows]), count: rows.length };
}
