/**
 * Read-only Shopify export for the off-site backup: products (one row per variant), customers, orders,
 * order lines and inventory per location. Uses Shopify bulk operations, which run on Shopify's side and
 * hand back a JSONL file, so years of orders don't need thousands of paged requests.
 * Orders older than 60 days need the read_all_orders scope (the app's token has it).
 */
import type { ShopifyClient } from "./shopify";

type Cell = string | number | boolean;
export interface ExportFile {
  name: string;
  rows: Cell[][];
}
type Obj = Record<string, unknown>;

const money = "{ shopMoney { amount currencyCode } }";
export const EXPORTS = {
  products: `{ products { edges { node { id title handle status vendor productType tags createdAt updatedAt
    variants { edges { node { id sku title price compareAtPrice barcode inventoryQuantity inventoryItem { id unitCost { amount currencyCode } } } } } } } } }`,
  customers: `{ customers { edges { node { id email firstName lastName phone tags numberOfOrders amountSpent { amount currencyCode } createdAt updatedAt
    defaultAddress { company address1 address2 city provinceCode zip countryCodeV2 phone } } } } }`,
  orders: `{ orders { edges { node { id name createdAt processedAt cancelledAt closedAt displayFinancialStatus displayFulfillmentStatus email tags currencyCode
    discountCodes customer { id } shippingAddress { name company city provinceCode zip countryCodeV2 }
    subtotalPriceSet ${money} totalShippingPriceSet ${money} totalTaxSet ${money} totalDiscountsSet ${money} totalPriceSet ${money} totalRefundedSet ${money}
    lineItems { edges { node { id sku name quantity originalUnitPriceSet ${money} discountedTotalSet ${money} } } } } } } }`,
  inventory: `{ inventoryItems { edges { node { id sku tracked
    inventoryLevels { edges { node { id location { name } quantities(names: ["available", "on_hand", "committed", "incoming"]) { name quantity } } } } } } } }`,
} as const;

/** Nested objects become dot.keys; lists of scalars are joined with "; ". */
export function flatten(o: Obj, prefix = ""): Record<string, Cell> {
  const out: Record<string, Cell> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === "__parentId") continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v === null || v === undefined) out[key] = "";
    else if (Array.isArray(v)) {
      if (v.every((x) => x === null || typeof x !== "object")) out[key] = v.join("; ");
      else if (v.every((x) => x && typeof x === "object" && "name" in x && "quantity" in x)) for (const q of v as { name: string; quantity: number }[]) out[`${key}.${q.name}`] = q.quantity;
      else out[key] = JSON.stringify(v);
    } else if (typeof v === "object") Object.assign(out, flatten(v as Obj, key));
    else out[key] = v as Cell;
  }
  return out;
}

/** Rows (header first) from flat records; columns in first-seen order. */
export function toRows(records: Record<string, Cell>[]): Cell[][] {
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const r of records) {
    for (const k of Object.keys(r)) {
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return [cols, ...records.map((r) => cols.map((c) => r[c] ?? ""))];
}

const kind = (gid: unknown) => String(gid ?? "").split("/")[3] ?? "";
const prefixed = (p: string, o: Record<string, Cell>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [`${p}.${k}`, v]));

/** Turns bulk JSONL lines into the backup's CSV tables. Child lines point at their parent with __parentId. */
export function shape(name: keyof typeof EXPORTS, lines: Obj[]): ExportFile[] {
  const parents = new Map<string, Obj>();
  for (const l of lines) if (!l.__parentId) parents.set(String(l.id), l);
  const childrenOf = (k: string) => lines.filter((l) => l.__parentId && kind(l.id) === k);
  const parentFlat = (l: Obj, p: string) => prefixed(p, flatten(parents.get(String(l.__parentId)) ?? {}));
  if (name === "products") {
    const variants = childrenOf("ProductVariant");
    const withVariants = new Set(variants.map((v) => String(v.__parentId)));
    const rows = [
      ...variants.map((v) => ({ ...parentFlat(v, "product"), ...prefixed("variant", flatten(v)) })),
      ...[...parents.values()].filter((p) => !withVariants.has(String(p.id))).map((p) => prefixed("product", flatten(p))),
    ];
    return [{ name: "products", rows: toRows(rows) }];
  }
  if (name === "orders") {
    return [
      { name: "orders", rows: toRows([...parents.values()].map((o) => flatten(o))) },
      { name: "order lines", rows: toRows(childrenOf("LineItem").map((li) => ({ "order.id": String(li.__parentId), "order.name": String(parents.get(String(li.__parentId))?.name ?? ""), ...flatten(li) }))) },
    ];
  }
  if (name === "inventory") {
    return [{ name: "inventory", rows: toRows(childrenOf("InventoryLevel").map((lv) => ({ ...parentFlat(lv, "item"), ...flatten(lv) }))) }];
  }
  return [{ name, rows: toRows([...parents.values()].map((o) => flatten(o))) }];
}

interface BulkOp {
  id: string;
  status: string;
  errorCode: string | null;
  url: string | null;
}

/** Runs one bulk query and returns its JSONL lines. Waits up to 40 minutes. */
export async function bulkQuery(
  client: ShopifyClient,
  query: string,
  opts: { fetchText?: (url: string) => Promise<string>; sleep?: (ms: number) => Promise<void>; maxWaitMs?: number } = {},
): Promise<Obj[]> {
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const fetchText = opts.fetchText ?? (async (url) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`Couldn't download the Shopify export (HTTP ${r.status}).`);
    return r.text();
  });
  const start = await client.graphql<{ bulkOperationRunQuery: { bulkOperation: { id: string } | null; userErrors: { message: string }[] } }>(
    `mutation BackupBulkStart($q: String!) { bulkOperationRunQuery(query: $q) { bulkOperation { id status } userErrors { field message } } }`,
    { q: query },
  );
  const errs = start.bulkOperationRunQuery.userErrors;
  if (errs.length || !start.bulkOperationRunQuery.bulkOperation) throw new Error(`Shopify didn't start the export: ${errs.map((e) => e.message).join("; ") || "no operation"}`);
  const id = start.bulkOperationRunQuery.bulkOperation.id;
  const deadline = Date.now() + (opts.maxWaitMs ?? 40 * 60_000);
  let op: BulkOp | null = null;
  for (let wait = 2000; ; wait = Math.min(wait * 1.5, 20_000)) {
    const r = await client.graphql<{ node: BulkOp | null }>(`query BackupBulkPoll($id: ID!) { node(id: $id) { ... on BulkOperation { id status errorCode url } } }`, { id });
    op = r.node;
    if (!op) throw new Error("Shopify lost the export.");
    if (op.status === "COMPLETED") break;
    if (["FAILED", "CANCELED", "EXPIRED"].includes(op.status)) throw new Error(`Shopify's export ${op.status.toLowerCase()}${op.errorCode ? ` (${op.errorCode})` : ""}.`);
    if (Date.now() > deadline) throw new Error("Shopify's export took too long.");
    await sleep(wait);
  }
  if (!op.url) return []; // nothing to export
  return (await fetchText(op.url))
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as Obj);
}

/** Every export, one after another (Shopify runs one bulk query at a time). */
export async function exportShopify(client: ShopifyClient, opts?: Parameters<typeof bulkQuery>[2]): Promise<ExportFile[]> {
  const out: ExportFile[] = [];
  for (const name of Object.keys(EXPORTS) as (keyof typeof EXPORTS)[]) out.push(...shape(name, await bulkQuery(client, EXPORTS[name], opts)));
  return out;
}
