/**
 * Shopify Admin GraphQL client. Same behaviour as the old Apps Script
 * `shopifyGraphQL()`: retries on 429/5xx and THROTTLED, and paces itself when
 * the query-cost bucket runs low.
 *
 * Credentials come from the environment, never from code or the sheets:
 * - SHOPIFY_STORE: the myshopify.com domain (default avantclimbing.myshopify.com)
 * - The Admin API token (shpat_…): Secret Manager "shopify-admin-token", set on
 *   Settings → Connections (src/lib/secrets.ts); SHOPIFY_ACCESS_TOKEN env var as fallback.
 */
import { getSecret } from "./secrets";
import { isRealSale, type SaleOrder } from "./launch-sales";

export const SHOPIFY_API_VERSION = "2026-10";

export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface ShopifyClient {
  graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T>;
}

export class ShopifyNotConfiguredError extends Error {
  constructor() {
    super("Shopify isn't connected yet: add the Shopify token on Settings → Connections.");
  }
}

interface Cost {
  requestedQueryCost?: number;
  throttleStatus?: { maximumAvailable?: number; currentlyAvailable?: number; restoreRate?: number };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function shopifyConfigured(): Promise<boolean> {
  return !!(await getSecret("shopify"));
}

export function createShopifyClient(opts?: { store?: string; token?: string; fetch?: Fetch; sleep?: (ms: number) => Promise<void> }): ShopifyClient {
  const store = opts?.store ?? process.env.SHOPIFY_STORE ?? "avantclimbing.myshopify.com";
  // The token is looked up on each call (cached in secrets.ts), so a new key from Settings → Connections
  // takes effect without a restart.
  const tokenFor = async () => {
    const t = opts?.token ?? (await getSecret("shopify"));
    if (!t) throw new ShopifyNotConfiguredError();
    return t;
  };
  const doFetch: Fetch = opts?.fetch ?? (fetch as unknown as Fetch);
  const wait = opts?.sleep ?? sleep;
  const url = `https://${store}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;

  return {
    async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
      const token = await tokenFor();
      const maxAttempts = 8;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const res = await doFetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
          body: JSON.stringify({ query, variables }),
        });
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get("retry-after"));
          await wait((retryAfter || attempt * 2) * 1000);
          continue;
        }
        if (res.status >= 500) {
          await wait(2 ** attempt * 1000);
          continue;
        }
        const text = await res.text();
        let json: { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] | string; extensions?: { cost?: Cost } };
        try {
          json = JSON.parse(text);
        } catch {
          throw new Error(`Shopify returned invalid JSON (HTTP ${res.status}).`);
        }
        if (res.status === 401 || res.status === 403) {
          throw new Error(`Shopify refused the token (HTTP ${res.status}). Check the token and its scopes on Settings → Connections.`);
        }
        const cost = json.extensions?.cost;
        const throttle = cost?.throttleStatus;
        if (json.errors) {
          const errors = Array.isArray(json.errors) ? json.errors : [{ message: String(json.errors) }];
          const throttled = errors.some((e) => e.extensions?.code === "THROTTLED" || /throttled/i.test(e.message ?? ""));
          if (throttled && attempt < maxAttempts) {
            let ms = Math.min(2 ** attempt * 1000, 30000);
            if (throttle?.restoreRate) {
              const needed = (cost?.requestedQueryCost ?? 500) - (throttle.currentlyAvailable ?? 0);
              if (needed > 0) ms = Math.max(ms, Math.ceil((needed / throttle.restoreRate) * 1000) + 500);
            }
            await wait(ms);
            continue;
          }
          throw new Error(`Shopify GraphQL errors: ${errors.map((e) => e.message).join("; ")}`);
        }
        if (!json.data) throw new Error(`Shopify returned no data (HTTP ${res.status}).`);
        if (throttle?.restoreRate) {
          const buffer = Math.max(cost?.requestedQueryCost ?? 0, (throttle.maximumAvailable ?? 0) * 0.15);
          if ((throttle.currentlyAvailable ?? 0) < buffer) {
            await wait(Math.ceil(((buffer - (throttle.currentlyAvailable ?? 0)) / throttle.restoreRate) * 1000) + 250);
          }
        }
        return json.data;
      }
      throw new Error(`Shopify request failed after ${maxAttempts} attempts (rate limits or server errors).`);
    },
  };
}

interface Page<N> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: N[];
}

/** Runs a paginated query. `pick` returns the connection from the response. */
export async function paginate<N, R>(
  client: ShopifyClient,
  query: string,
  variables: Record<string, unknown>,
  pick: (data: R) => Page<N> | null | undefined,
): Promise<N[]> {
  const out: N[] = [];
  let cursor: string | null = null;
  for (;;) {
    const data: R = await client.graphql<R>(query, { ...variables, cursor });
    const page = pick(data);
    if (!page) break;
    out.push(...page.nodes);
    if (!page.pageInfo.hasNextPage) break;
    cursor = page.pageInfo.endCursor;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Queries ported from the old scripts.

export async function locationIdByName(client: ShopifyClient, name: string): Promise<string | null> {
  const data = await client.graphql<{ locations: { nodes: { id: string; name: string }[] } }>(
    `{ locations(first: 50, includeLegacy: true) { nodes { id name } } }`,
  );
  return data.locations.nodes.find((l) => l.name === name)?.id ?? null;
}

export interface InventoryItemRow {
  sku: string;
  title: string;
  status: string;
  usAvailable: number;
  nlAvailable: number;
  updatedAt: string | null;
}

interface Level {
  updatedAt: string | null;
  quantities: { name: string; quantity: number }[];
}

/** Available stock at the two warehouses for every inventory item with a SKU. */
export async function fetchInventory(client: ShopifyClient, usId: string, nlId: string): Promise<InventoryItemRow[]> {
  const nodes = await paginate<
    { sku: string | null; variant: { product: { title: string; status: string } | null } | null; usLevel: Level | null; nlLevel: Level | null },
    { inventoryItems: Page<never> }
  >(
    client,
    `query($cursor: String, $usId: ID!, $nlId: ID!) {
      inventoryItems(first: 75, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes {
          sku
          variant { product { title status } }
          usLevel: inventoryLevel(locationId: $usId) { updatedAt quantities(names: ["available"]) { name quantity } }
          nlLevel: inventoryLevel(locationId: $nlId) { updatedAt quantities(names: ["available"]) { name quantity } }
        }
      }
    }`,
    { usId, nlId },
    (d) => d.inventoryItems,
  );
  const qty = (l: Level | null) => l?.quantities.find((q) => q.name === "available")?.quantity ?? 0;
  return nodes
    .filter((n) => n.sku)
    .map((n) => {
      const raw = n.variant?.product?.status ?? "";
      const dates = [n.usLevel?.updatedAt, n.nlLevel?.updatedAt].filter((d): d is string => !!d).sort();
      return {
        sku: String(n.sku).trim(),
        title: n.variant?.product?.title ?? "",
        status: raw ? raw[0] + raw.slice(1).toLowerCase() : "",
        usAvailable: qty(n.usLevel),
        nlAvailable: qty(n.nlLevel),
        updatedAt: dates.pop() ?? null,
      };
    });
}

export interface SalesBySku {
  us: Record<string, number>;
  nl: Record<string, number>;
  other: Record<string, number>;
}

interface FulfilledOrderNode {
  createdAt: string;
  cancelledAt: string | null;
  test: boolean;
  tags: string[];
  email: string | null;
  totalPriceSet: { shopMoney: { amount: string } } | null;
  fulfillments: {
    status: string;
    location: { id: string } | null;
    fulfillmentLineItems: { nodes: { quantity: number; lineItem: { sku: string | null; discountedTotalSet?: { shopMoney: { amount: string } } | null } }[] };
  }[];
}

const FULFILLED_ORDER_FIELDS = `
          createdAt
          cancelledAt
          test
          tags
          email
          totalPriceSet { shopMoney { amount } }
          fulfillments(first: 50) {
            status
            location { id }
            fulfillmentLineItems(first: 100) { nodes { quantity lineItem { sku discountedTotalSet { shopMoney { amount } } } } }
          }`;

const money = (m: { shopMoney: { amount: string } } | null | undefined): number | null => {
  const x = Number(m?.shopMoney?.amount);
  return m && Number.isFinite(x) ? x : null;
};

/**
 * Orders with their shipped lines, each tagged with the warehouse that fulfilled it (not the
 * destination). Only SUCCESS fulfillments; refunds not subtracted (same rules as the old script).
 */
export function toSaleOrders(nodes: FulfilledOrderNode[], usId: string, nlId: string): SaleOrder[] {
  return nodes.map((o) => ({
    createdAt: o.createdAt,
    cancelledAt: o.cancelledAt,
    test: o.test,
    tags: o.tags ?? [],
    email: o.email,
    total: money(o.totalPriceSet),
    lines: o.fulfillments
      .filter((f) => f.status === "SUCCESS")
      .flatMap((f) => {
        const region = f.location?.id === usId ? ("us" as const) : f.location?.id === nlId ? ("nl" as const) : ("other" as const);
        return f.fulfillmentLineItems.nodes
          .filter((li) => li.lineItem?.sku)
          .map((li) => ({ sku: String(li.lineItem.sku), quantity: li.quantity || 0, lineTotal: money(li.lineItem.discountedTotalSet), region }));
      }),
  }));
}

/** Orders created since `since`, with their shipped lines (for 90-day and post-launch sales). */
export async function fetchSaleOrders(client: ShopifyClient, usId: string, nlId: string, since: Date): Promise<SaleOrder[]> {
  const nodes = await paginate<FulfilledOrderNode, { orders: Page<never> }>(
    client,
    `query($cursor: String, $query: String!) {
      orders(first: 50, after: $cursor, query: $query) {
        pageInfo { hasNextPage endCursor }
        nodes {${FULFILLED_ORDER_FIELDS}
        }
      }
    }`,
    { query: `created_at:>=${since.toISOString()}` },
    (d) => d.orders,
  );
  return toSaleOrders(nodes, usId, nlId);
}

/**
 * Whether a SKU had a real sale (see launch-sales.ts) before `before`: tells a slow seller from a
 * new product when the product has no Target Launch. Looks at the latest 25 older orders with the SKU.
 */
export async function hadRealSaleBefore(client: ShopifyClient, sku: string, before: Date, sampleEmail: string): Promise<boolean> {
  const data = await client.graphql<{ orders: { nodes: FulfilledOrderNode[] } }>(
    `query($query: String!) {
      orders(first: 25, query: $query, sortKey: CREATED_AT, reverse: true) {
        nodes {${FULFILLED_ORDER_FIELDS}
        }
      }
    }`,
    { query: `sku:${JSON.stringify(sku)} created_at:<${before.toISOString()}` },
  );
  return toSaleOrders(data.orders?.nodes ?? [], "", "").some((o) => o.lines.some((l) => l.sku === sku && isRealSale(o, l, sampleEmail)));
}

export function bucketFulfilledSales(
  orders: {
    cancelledAt: string | null;
    fulfillments: { status: string; location: { id: string } | null; fulfillmentLineItems: { nodes: { quantity: number; lineItem: { sku: string | null } }[] } }[];
  }[],
  usId: string,
  nlId: string,
): SalesBySku {
  const out: SalesBySku = { us: {}, nl: {}, other: {} };
  for (const o of orders) {
    if (o.cancelledAt) continue;
    for (const f of o.fulfillments) {
      if (f.status !== "SUCCESS") continue;
      const bucket = f.location?.id === usId ? out.us : f.location?.id === nlId ? out.nl : out.other;
      for (const li of f.fulfillmentLineItems.nodes) {
        const sku = li.lineItem?.sku;
        if (!sku) continue;
        bucket[sku] = (bucket[sku] ?? 0) + (li.quantity || 0);
      }
    }
  }
  return out;
}

export interface ShopifyOrder {
  createdAt: string;
  totalPriceSet: { shopMoney: { amount: string } };
  customer: { id: string } | null;
  shippingAddress: { countryCodeV2: string | null } | null;
  lineItems: {
    nodes: {
      name: string;
      quantity: number;
      discountedTotalSet: { shopMoney: { amount: string } };
      variant: { sku: string | null; product: { title: string } | null } | null;
    }[];
  };
}

/** Orders created in a date range (YYYY-MM-DD, store time zone), with what the reports need. */
export async function fetchOrders(client: ShopifyClient, fromDate: string, toDate: string): Promise<ShopifyOrder[]> {
  return paginate<ShopifyOrder, { orders: Page<never> }>(
    client,
    `query($cursor: String, $query: String!) {
      orders(first: 100, after: $cursor, query: $query, sortKey: CREATED_AT, reverse: true) {
        pageInfo { hasNextPage endCursor }
        nodes {
          createdAt
          totalPriceSet { shopMoney { amount } }
          customer { id }
          shippingAddress { countryCodeV2 }
          lineItems(first: 100) {
            nodes { name quantity discountedTotalSet { shopMoney { amount } } variant { sku product { title } } }
          }
        }
      }
    }`,
    { query: `created_at:>=${fromDate} created_at:<=${toDate}` },
    (d) => d.orders,
  );
}

/** "wholesale, wholesale-DDP" → Shopify search `tag:'wholesale' OR tag:'wholesale-DDP'` (any one of the tags). */
export function customerTagQuery(tags: string): string | null {
  const list = tags.split(/[,;\n]/).map((t) => t.trim().replace(/'/g, "")).filter(Boolean);
  return list.length ? list.map((t) => `tag:'${t}'`).join(" OR ") : null;
}

/** IDs of customers with any of the wholesale tags (comma-separated); their orders count as wholesale, not retail. */
export async function fetchCustomerIdsWithTag(client: ShopifyClient, tags: string): Promise<Set<string>> {
  const query = customerTagQuery(tags);
  if (!query) return new Set();
  const nodes = await paginate<{ id: string }, { customers: Page<never> }>(
    client,
    `query($cursor: String, $query: String!) {
      customers(first: 100, after: $cursor, query: $query) { pageInfo { hasNextPage endCursor } nodes { id } }
    }`,
    { query },
    (d) => d.customers,
  );
  return new Set(nodes.map((n) => n.id));
}

export interface UnfulfilledOrder {
  id: string;
  name: string;
  createdAt: string;
  customer: string;
  shipTo: string;
  total: number;
  status: string;
  tags: string[];
}

/** Paid, open orders not fully shipped (unfulfilled or partly fulfilled), oldest first. */
export async function listUnfulfilled(client: ShopifyClient): Promise<UnfulfilledOrder[]> {
  type Node = {
    id: string;
    name: string;
    createdAt: string;
    displayFulfillmentStatus: string;
    tags: string[];
    customer: { displayName: string | null } | null;
    shippingAddress: { city: string | null; countryCodeV2: string | null } | null;
    totalPriceSet: { shopMoney: { amount: string } } | null;
  };
  const nodes = await paginate<Node, { orders: Page<never> }>(
    client,
    `query($cursor: String, $query: String!) {
      orders(first: 100, after: $cursor, query: $query, sortKey: CREATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes { id name createdAt displayFulfillmentStatus tags customer { displayName } shippingAddress { city countryCodeV2 } totalPriceSet { shopMoney { amount } } }
      }
    }`,
    { query: "fulfillment_status:unshipped financial_status:paid status:open" },
    (d) => d.orders,
  );
  return nodes
    .map((n) => ({
      id: n.id,
      name: n.name,
      createdAt: n.createdAt,
      customer: n.customer?.displayName ?? "",
      shipTo: [n.shippingAddress?.city, n.shippingAddress?.countryCodeV2].filter(Boolean).join(", "),
      total: Number(n.totalPriceSet?.shopMoney.amount ?? 0),
      status: n.displayFulfillmentStatus,
      tags: n.tags ?? [],
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export interface VariantCost {
  sku: string;
  inventoryItemId: string;
  cost: number | null;
}

/** Every variant's unit cost, keyed by SKU (a SKU can appear on more than one variant). */
export async function fetchVariantCosts(client: ShopifyClient): Promise<Map<string, VariantCost[]>> {
  const nodes = await paginate<
    { sku: string | null; inventoryItem: { id: string; unitCost: { amount: string } | null } | null },
    { productVariants: Page<never> }
  >(
    client,
    `query($cursor: String) {
      productVariants(first: 250, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { sku inventoryItem { id unitCost { amount } } }
      }
    }`,
    {},
    (d) => d.productVariants,
  );
  const map = new Map<string, VariantCost[]>();
  for (const n of nodes) {
    const sku = (n.sku ?? "").trim();
    if (!sku || !n.inventoryItem) continue;
    const amt = n.inventoryItem.unitCost ? Number(n.inventoryItem.unitCost.amount) : NaN;
    const list = map.get(sku) ?? [];
    list.push({ sku, inventoryItemId: n.inventoryItem.id, cost: Number.isFinite(amt) ? amt : null });
    map.set(sku, list);
  }
  return map;
}

/**
 * Each SKU's page on the online store (the product's public URL with ?variant= so the right option is
 * picked). SKUs whose product isn't published to the online store are left out.
 */
export async function fetchStoreUrls(client: ShopifyClient): Promise<Map<string, string>> {
  const nodes = await paginate<
    { sku: string | null; id: string; product: { onlineStoreUrl: string | null } | null },
    { productVariants: Page<never> }
  >(
    client,
    `query($cursor: String) {
      productVariants(first: 250, after: $cursor) {
        pageInfo { hasNextPage endCursor }
        nodes { sku id product { onlineStoreUrl } }
      }
    }`,
    {},
    (d) => d.productVariants,
  );
  return storeUrlMap(nodes);
}

export function storeUrlMap(nodes: { sku: string | null; id: string; product: { onlineStoreUrl: string | null } | null }[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const n of nodes) {
    const sku = (n.sku ?? "").trim();
    const base = n.product?.onlineStoreUrl;
    if (!sku || !base || map.has(sku) || !/^https:\/\//.test(base)) continue;
    const variant = n.id.split("/").pop();
    map.set(sku, variant && /^\d+$/.test(variant) ? `${base}?variant=${variant}` : base);
  }
  return map;
}

/** Sets an inventory item's unit cost. Returns Shopify's error message, or null on success. */
export async function setUnitCost(client: ShopifyClient, inventoryItemId: string, cost: number): Promise<string | null> {
  const data = await client.graphql<{ inventoryItemUpdate: { userErrors: { message: string }[] } }>(
    `mutation($id: ID!, $input: InventoryItemInput!) {
      inventoryItemUpdate(id: $id, input: $input) { inventoryItem { id } userErrors { message } }
    }`,
    { id: inventoryItemId, input: { cost: Math.round(cost * 100) / 100 } },
  );
  const errs = data.inventoryItemUpdate.userErrors;
  return errs.length ? errs.map((e) => e.message).join("; ") : null;
}

export interface MarketingOrder {
  id: string;
  createdAt: string;
  totalPriceSet: { shopMoney: { amount: string } };
  /** `orders(first: 1)` is the customer's first order ever, so this order is a first purchase when the ids match. */
  customer: { id: string; orders: { nodes: { id: string }[] } } | null;
}

/** Orders in a date range with what the Marketing weekly numbers need (total, and whether it's the customer's first order). */
export async function fetchMarketingOrders(client: ShopifyClient, fromDate: string, toDate: string): Promise<MarketingOrder[]> {
  return paginate<MarketingOrder, { orders: Page<never> }>(
    client,
    `query($cursor: String, $query: String!) {
      orders(first: 100, after: $cursor, query: $query, sortKey: CREATED_AT) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id
          createdAt
          totalPriceSet { shopMoney { amount } }
          customer { id orders(first: 1, sortKey: CREATED_AT) { nodes { id } } }
        }
      }
    }`,
    { query: `created_at:>=${fromDate} created_at:<=${toDate}` },
    (d) => d.orders,
  );
}
