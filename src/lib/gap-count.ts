/**
 * Total gaps between the app and Shopify (COGS mismatches + every Gaps section), for the badge on the
 * Products → Gaps vs Shopify tab. Reading Shopify takes a few seconds, so the count is kept for
 * 5 minutes per server and dropped after a push or app edit on the Gaps page.
 */
import { io } from "next/cache";
import { products } from "@/schema/db";
import { getDb } from "./sheets";
import { getShopify } from "./services";
import { fetchVariantCosts } from "./shopify";
import { compareCosts } from "./cogs-sync";
import { fetchVariantInfo, findGaps, GAP_SECTIONS } from "./shopify-gaps";

const TTL = 5 * 60_000;
let cached: { at: number; value: Promise<number> } | null = null;

export function clearGapCount() {
  cached = null;
}

export async function countShopifyGaps(): Promise<number> {
  await io(); // the 5-minute clock
  if (cached && Date.now() - cached.at < TTL) return cached.value;
  const value = (async () => {
    const client = getShopify();
    const [prods, costs, info] = await Promise.all([getDb().readTable(products), fetchVariantCosts(client), fetchVariantInfo(client)]);
    const values = prods.map((r) => r.values);
    const { mismatches } = compareCosts(values, costs);
    const { sections } = findGaps(values, info);
    return mismatches.length + GAP_SECTIONS.reduce((n, s) => n + sections[s].length, 0);
  })();
  cached = { at: Date.now(), value };
  value.catch(() => {
    if (cached?.value === value) cached = null;
  });
  return value;
}
