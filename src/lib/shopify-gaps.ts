/**
 * Gaps vs Shopify (Brent, 2026-12-11): where a product's data in the app and the same SKU in Shopify
 * disagree, or one side is blank. The app is the source of truth: gaps can be pushed to Shopify one section
 * at a time (ticked rows, or all in a section, never every section at once).
 * Sections: retail price, barcode, tariff code & origin, weight & dimensions. COGS has its own push form.
 * Shopify keeps no length/width/height, so dimensions only flag blanks in the app.
 */
import type { CellValue } from "@/schema/types";
import { paginate, type ShopifyClient } from "./shopify";

type Values = Record<string, CellValue>;

export interface VariantInfo {
  sku: string;
  price: number | null;
  barcode: string;
  hsCode: string;
  origin: string; // ISO country code, e.g. "CN"
  weightLbs: number | null;
  /** Every Shopify variant carrying this SKU (pushes update all of them). */
  variants: { id: string; productId: string }[];
}

interface Node {
  id?: string;
  product?: { id: string } | null;
  sku: string | null;
  price: string | null;
  barcode?: string | null;
  barcodes?: { nodes: { value: string }[] } | null;
  inventoryItem: { harmonizedSystemCode: string | null; countryCodeOfOrigin: string | null; measurement: { weight: { unit: string; value: number } | null } | null } | null;
}

const LBS: Record<string, number> = { POUNDS: 1, OUNCES: 1 / 16, GRAMS: 0.00220462, KILOGRAMS: 2.20462 };

const query = (barcodeField: string) => `query($cursor: String) {
  productVariants(first: 250, after: $cursor) {
    pageInfo { hasNextPage endCursor }
    nodes { id product { id } sku price ${barcodeField} inventoryItem { harmonizedSystemCode countryCodeOfOrigin measurement { weight { unit value } } } }
  }
}`;

/** Every variant's price, barcode, tariff code, origin and weight, keyed by SKU (first variant wins). */
export async function fetchVariantInfo(client: ShopifyClient): Promise<Map<string, VariantInfo>> {
  type R = { productVariants: { nodes: Node[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } };
  let nodes: Node[];
  try {
    nodes = await paginate<Node, R>(client, query("barcodes(first: 1) { nodes { value } }"), {}, (d) => d.productVariants);
  } catch (e) {
    // Older Admin API versions only have the single `barcode` field.
    if (!/barcodes/i.test(e instanceof Error ? e.message : String(e))) throw e;
    nodes = await paginate<Node, R>(client, query("barcode"), {}, (d) => d.productVariants);
  }
  return variantInfoMap(nodes);
}

export function variantInfoMap(nodes: Node[]): Map<string, VariantInfo> {
  const map = new Map<string, VariantInfo>();
  for (const n of nodes) {
    const sku = (n.sku ?? "").trim();
    if (!sku) continue;
    const ids = n.id && n.product?.id ? [{ id: n.id, productId: n.product.id }] : [];
    const seen = map.get(sku);
    if (seen) {
      seen.variants.push(...ids);
      continue;
    }
    const w = n.inventoryItem?.measurement?.weight;
    const lbs = w && w.value > 0 ? Math.round(w.value * (LBS[w.unit] ?? 1) * 1000) / 1000 : null;
    const price = n.price === null || n.price === "" ? null : Number(n.price);
    map.set(sku, {
      sku,
      price: Number.isFinite(price) ? price : null,
      barcode: (n.barcodes?.nodes?.[0]?.value ?? n.barcode ?? "").trim(),
      hsCode: (n.inventoryItem?.harmonizedSystemCode ?? "").trim(),
      origin: (n.inventoryItem?.countryCodeOfOrigin ?? "").trim().toUpperCase(),
      weightLbs: lbs,
      variants: ids,
    });
  }
  return map;
}

/** "Vietnam", "China", "CN" → ISO code ("VN", "CN"); "" when unknown. */
export function countryCode(name: string): string {
  const s = name.trim();
  if (!s) return "";
  if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase();
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const want = s.toLowerCase().replace(/^the /, "");
  const aliases: Record<string, string> = { usa: "US", "united states of america": "US", uk: "GB", "great britain": "GB", prc: "CN", "south korea": "KR", korea: "KR", taiwan: "TW" };
  if (aliases[want]) return aliases[want];
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      let n: string | undefined;
      try {
        n = names.of(code);
      } catch {
        continue;
      }
      // Deprecated codes (e.g. "VD") canonicalize to today's ("VN").
      if (n && n !== code && n.toLowerCase() === want) return Intl.getCanonicalLocales(`und-${code}`)[0].split("-")[1] ?? code;
    }
  }
  return "";
}

const digits = (s: string) => s.replace(/\D/g, "");
const str = (v: CellValue | undefined) => (v === null || v === undefined ? "" : String(v).trim());
const num = (v: CellValue | undefined): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** HS codes agree when one is the other with more digits (Shopify often holds 6, the app 8–10). */
export function hsMatch(a: string, b: string): boolean {
  const x = digits(a);
  const y = digits(b);
  if (!x || !y) return x === y;
  return x.startsWith(y) || y.startsWith(x);
}

export interface Gap {
  sku: string;
  name: string;
  field: string;
  app: string;
  shopify: string;
  /** What a push would write to Shopify; absent when the row can't be pushed (blank in the app, dimensions). */
  push?: PushValue;
}

export type PushValue =
  | { kind: "price"; value: number }
  | { kind: "barcode"; value: string }
  | { kind: "hsCode"; value: string }
  | { kind: "origin"; value: string }
  | { kind: "weight"; value: number };

export const gapKey = (g: { sku: string; field: string }) => `${g.sku}|${g.field}`;

export type GapSection = "Retail price" | "Barcode" | "Tariff code & origin" | "Weight & dimensions";
export const GAP_SECTIONS: GapSection[] = ["Retail price", "Barcode", "Tariff code & origin", "Weight & dimensions"];

/** Active products' gaps by section. Products not in Shopify are listed separately. */
export function findGaps(products: Values[], shopify: Map<string, VariantInfo>): { sections: Record<GapSection, Gap[]>; notInShopify: string[] } {
  const sections = Object.fromEntries(GAP_SECTIONS.map((s) => [s, [] as Gap[]])) as Record<GapSection, Gap[]>;
  const notInShopify: string[] = [];
  const money = (n: number | null) => (n === null ? "" : `$${n.toFixed(2)}`);
  for (const p of products) {
    const sku = str(p.sku);
    if (!sku || p.status !== "Active") continue;
    const name = str(p.name);
    const v = shopify.get(sku);
    if (!v) {
      notInShopify.push(sku);
      continue;
    }
    const add = (s: GapSection, field: string, app: string, shop: string, push?: PushValue) =>
      sections[s].push({ sku, name, field, app, shopify: shop, ...(push && v.variants.length ? { push } : {}) });

    const retail = num(p.retailPrice);
    if (retail === null || v.price === null || Math.abs(retail - v.price) >= 0.005)
      add("Retail price", "Retail price", money(retail), money(v.price), retail !== null && retail > 0 ? { kind: "price", value: Math.round(retail * 100) / 100 } : undefined);

    const bc = str(p.unitBarcode);
    if (!bc || bc !== v.barcode) add("Barcode", "Unit barcode", bc, v.barcode, bc ? { kind: "barcode", value: bc } : undefined);

    const hs = str(p.hsCode);
    if (!hs || !v.hsCode || !hsMatch(hs, v.hsCode)) add("Tariff code & origin", "HS code", hs, v.hsCode, digits(hs).length >= 6 ? { kind: "hsCode", value: digits(hs) } : undefined);
    const origin = str(p.countryOfOrigin);
    const code = countryCode(origin);
    if (!origin || !v.origin || code !== v.origin)
      add("Tariff code & origin", "Country of origin", origin + (origin && code && code !== origin ? ` (${code})` : ""), v.origin, code ? { kind: "origin", value: code } : undefined);

    const w = num(p.weightLbs);
    if (w === null || v.weightLbs === null || Math.abs(w - v.weightLbs) >= 0.01)
      add("Weight & dimensions", "Weight (lbs)", w === null ? "" : String(w), v.weightLbs === null ? "" : String(v.weightLbs), w !== null && w > 0 ? { kind: "weight", value: w } : undefined);
    const missingDims = (["lengthIn", "widthIn", "heightIn"] as const).filter((k) => num(p[k]) === null);
    if (missingDims.length) add("Weight & dimensions", "Dimensions (in)", `missing ${missingDims.map((k) => k.replace("In", "")).join(", ")}`, "not kept in Shopify");
  }
  return { sections, notInShopify };
}

/** A variant's changes, in the shape productVariantsBulkUpdate takes. */
export interface VariantPatch {
  id: string;
  price?: string;
  barcodes?: { value: string }[];
  inventoryItem?: { harmonizedSystemCode?: string; countryCodeOfOrigin?: string; measurement?: { weight: { unit: "POUNDS"; value: number } } };
}

/**
 * Turns the chosen gaps into one productVariantsBulkUpdate per Shopify product, so a whole section is a
 * handful of calls. Every variant carrying the SKU gets the change.
 */
export function pushPlan(gaps: Gap[], info: Map<string, VariantInfo>): Map<string, VariantPatch[]> {
  const byProduct = new Map<string, Map<string, VariantPatch>>();
  for (const g of gaps) {
    if (!g.push) continue;
    for (const v of info.get(g.sku)?.variants ?? []) {
      const patches = byProduct.get(v.productId) ?? new Map<string, VariantPatch>();
      byProduct.set(v.productId, patches);
      const patch = patches.get(v.id) ?? { id: v.id };
      patches.set(v.id, patch);
      const p = g.push;
      if (p.kind === "price") patch.price = p.value.toFixed(2);
      else if (p.kind === "barcode") patch.barcodes = [{ value: p.value }];
      else {
        const item = (patch.inventoryItem ??= {});
        if (p.kind === "hsCode") item.harmonizedSystemCode = p.value;
        else if (p.kind === "origin") item.countryCodeOfOrigin = p.value;
        else item.measurement = { weight: { unit: "POUNDS", value: p.value } };
      }
    }
  }
  return new Map([...byProduct].map(([k, m]) => [k, [...m.values()]]));
}

/** Writes one product's variant patches. Returns Shopify's error message, or null on success. */
export async function pushVariantPatches(client: ShopifyClient, productId: string, variants: VariantPatch[]): Promise<string | null> {
  const run = (vs: unknown[]) =>
    client.graphql<{ productVariantsBulkUpdate: { userErrors: { field: string[] | null; message: string }[] } }>(
      `mutation($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) { userErrors { field message } }
      }`,
      { productId, variants: vs },
    );
  let data;
  try {
    data = await run(variants);
  } catch (e) {
    // Older Admin API versions take a single `barcode` string instead of `barcodes`.
    if (!/barcodes/i.test(e instanceof Error ? e.message : String(e))) throw e;
    data = await run(variants.map(({ barcodes, ...rest }) => (barcodes ? { ...rest, barcode: barcodes[0].value } : rest)));
  }
  const errs = data.productVariantsBulkUpdate.userErrors;
  return errs.length ? errs.map((e) => e.message).join("; ") : null;
}
