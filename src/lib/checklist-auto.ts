/**
 * Development checklist steps HQ can tick by itself (Brent, 2026-12-11), from data it already has.
 * Matched by the step's wording, so Settings can reword other steps freely. Auto ticks are shown, never
 * saved: they don't touch the product row or the Change Log, and they go away if the data does.
 */
import type { CellValue } from "@/schema/types";
import { skuFamily } from "./product-notes";
import { folderIdOf, pickSpec } from "./production-docs";
import { cachedFamilyDocs } from "./docs-cache";

type Values = Record<string, CellValue>;

export interface AutoFacts {
  upcs: boolean;
  specs: boolean;
  quoted: boolean;
  ordered: boolean;
  inShopify: boolean;
  pageLive: boolean;
}

/** Which fact ticks a step, by its wording. */
const RULES: [RegExp, keyof AutoFacts][] = [
  [/\bcreate upcs?\b/i, "upcs"],
  [/production spec/i, "specs"],
  [/factory quot/i, "quoted"],
  [/first production/i, "ordered"],
  [/upload .*(shopify|ship ?hero)/i, "inShopify"],
  [/product page/i, "pageLive"],
];

const ITEM = /^(\s*)[-*] \[( |x|X)\] (.*?)(?: — ✓ (\S+) (\d{4}-\d{2}-\d{2}))?\s*$/;

/** The body with every auto step that's true shown ticked "✓ auto <today>". Steps already ticked by hand stay as they are. */
export function applyAutoTicks(body: string, facts: AutoFacts, today: string): string {
  return body
    .split("\n")
    .map((l) => {
      const m = ITEM.exec(l);
      if (!m || m[2] !== " ") return l;
      const rule = RULES.find(([re]) => re.test(m[3]));
      return rule && facts[rule[1]] ? `${m[1]}- [x] ${m[3]} — ✓ auto ${today}` : l;
    })
    .join("\n");
}

const QUOTED = new Set(["Quote Requested", "Ordered", "Received", "Closed"]);
const ORDERED = new Set(["Ordered", "Received", "Closed"]);

/** Facts for a set of SKUs (a launch group counts only when every SKU qualifies). */
export async function autoFacts(skus: string[], ctx: { products: Values[]; poLines: Values[]; shopify: Values[]; docsRoot: string }): Promise<AutoFacts> {
  const bySku = new Map(ctx.products.map((p) => [String(p.sku), p]));
  const shop = new Map(ctx.shopify.map((s) => [String(s.sku), s]));
  const lines = (sku: string) => ctx.poLines.filter((l) => String(l.sku) === sku);
  const every = (f: (sku: string) => boolean) => skus.length > 0 && skus.every(f);
  const families = [...new Set(skus.map(skuFamily))];
  let specs = false;
  if (ctx.docsRoot) {
    const found = await Promise.all(families.map((f) => cachedFamilyDocs(ctx.docsRoot, f).then((d) => !!pickSpec(d.files)).catch(() => false)));
    specs = found.length > 0 && found.every(Boolean);
  }
  return {
    upcs: every((s) => String(bySku.get(s)?.unitBarcode ?? "").trim() !== ""),
    specs,
    quoted: every((s) => lines(s).some((l) => QUOTED.has(String(l.status)))),
    ordered: every((s) => lines(s).some((l) => ORDERED.has(String(l.status)))),
    inShopify: every((s) => shop.has(s)),
    pageLive: every((s) => String(shop.get(s)?.status ?? "").toUpperCase() === "ACTIVE"),
  };
}

export const docsRootOf = (setting: string | undefined) =>
  process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production" ? "demo-root" : (folderIdOf(setting ?? "") ?? "");
