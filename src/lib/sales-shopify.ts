/**
 * Shopify for the Wholesale tab: the sample box ($0 order, same method as the desk's replacements)
 * and each shop's order totals. Operations are named Sales… so the demo store can answer them.
 */
import type { ShopifyClient } from "./shopify";
import { DeskError, adminOrderUrl, zeroDollarOrder } from "./cs/shopify-ops";
import { isEuShop, parseSampleKit, sampleAddress } from "./sales";
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

/** Variant IDs for the kit's SKUs. Missing SKUs are an error: no partial boxes. */
export async function kitLines(shop: ShopifyClient, kitText: string): Promise<{ variantId: string; quantity: number; sku: string; title: string }[]> {
  const { items, problems } = parseSampleKit(kitText);
  if (problems.length) throw new DeskError(problems.join(" "));
  if (!items.length) throw new DeskError("The sample kit is empty. Set it in Settings → Wholesale.");
  const q = items.map((i) => `sku:${JSON.stringify(i.sku)}`).join(" OR ");
  const d = await shop.graphql<{ productVariants: { nodes: { id: string; sku: string | null; title: string; product: { title: string } }[] } }>(
    `query SalesKitVariants($q: String!) { productVariants(first: 50, query: $q) { nodes { id sku title product { title } } } }`,
    { q },
  );
  const bySku = new Map(d.productVariants.nodes.filter((v) => v.sku).map((v) => [v.sku!.trim(), v]));
  const missing = items.filter((i) => !bySku.has(i.sku)).map((i) => i.sku);
  if (missing.length) throw new DeskError(`No Shopify product has SKU ${missing.join(", ")}. Fix the sample kit in Settings → Wholesale.`);
  return items.map((i) => {
    const v = bySku.get(i.sku)!;
    return { variantId: v.id, quantity: i.qty, sku: i.sku, title: v.title && v.title !== "Default Title" ? `${v.product.title}, ${v.title}` : v.product.title };
  });
}

export interface ShopifyCustomer {
  id: string;
  orders: number;
  spent: number;
}

/** The Shopify customer with this email, with lifetime orders and spend. Null if none. */
export async function customerByEmail(shop: ShopifyClient, email: string): Promise<ShopifyCustomer | null> {
  const e = email.trim().toLowerCase();
  if (!e.includes("@")) return null;
  const d = await shop.graphql<{ customers: { nodes: { id: string; email: string | null; numberOfOrders: string | number; amountSpent: { amount: string } }[] } }>(
    `query SalesCustomer($q: String!) { customers(first: 5, query: $q) { nodes { id email numberOfOrders amountSpent { amount } } } }`,
    { q: `email:${JSON.stringify(e)}` },
  );
  const c = d.customers.nodes.find((n) => (n.email ?? "").toLowerCase() === e);
  return c ? { id: c.id, orders: Number(c.numberOfOrders) || 0, spent: Number(c.amountSpent.amount) || 0 } : null;
}

export interface SampleResult {
  draftId: string;
  orderId: string | null;
  orderName: string | null;
  url: string | null;
}

/**
 * Sends the sample box: a draft order for the kit at 100% off, to the shop's address, tagged
 * "NL Fulfillment" for EU shops, completed. `onDraft` stores the draft first, so a retry after a
 * failed completion completes that draft instead of making a second order.
 */
export async function sendSampleBox(
  shop: ShopifyClient,
  s: Values,
  settings: Record<string, string>,
  onDraft: (draftId: string) => Promise<void>,
): Promise<SampleResult> {
  const existingDraft = String(s.sampleDraftId ?? "") || undefined;
  const eu = isEuShop(s);
  let params = {};
  if (!existingDraft) {
    const { address, missing } = sampleAddress(s);
    if (!address) throw new DeskError(`Add the shop's ${missing.join(", ")} first.`);
    const lines = await kitLines(shop, settings["sales.sampleKit"] ?? "");
    // Always under the one sample customer (Brent's own email): Shopify's order and shipping emails go
    // to that address, so a shop never gets a notification for a box it didn't order.
    const customerEmail = (settings["sales.sampleCustomer"] ?? "").trim();
    if (!customerEmail) throw new DeskError("Set the sample customer email in Settings → Wholesale first, so Shopify's order emails go to you, not the shop.");
    const customer = await customerByEmail(shop, customerEmail);
    if (!customer) throw new DeskError(`No Shopify customer has the email in Settings → Wholesale (${customerEmail}).`);
    params = {
      lineItems: lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
      discountTitle: `Wholesale Sample - ${String(s.name ?? "").slice(0, 200)}`,
      tags: ["Wholesale Sample", ...(eu ? [settings["vat.tag"] || "NL Fulfillment"] : [])],
      note: `Wholesale sample box for ${s.name}, sent from Avant HQ (Sales).`,
      shippingAddress: address,
      shippingTitle: (eu ? settings["sales.sampleShippingEu"] : settings["sales.sampleShippingUs"])?.trim() || undefined,
      customerId: customer.id,
      email: customerEmail,
    };
  }
  const r = await zeroDollarOrder(shop, params, existingDraft, async (id) => onDraft(id));
  return { draftId: r.draftId, orderId: r.order?.id ?? null, orderName: r.order?.name ?? null, url: r.order ? adminOrderUrl(r.order.id) : null };
}

export interface SampleTracking {
  /** "Ordered", "In transit", "Out for delivery", "Delivered", … from Shopify's fulfillment status. */
  status: string;
  deliveredAt: string | null;
  /** The carrier's tracking page, or "USPS 9400…" when Shopify has a number but no link. */
  tracking: string | null;
}

interface TrackingInfo { number: string | null; url: string | null; company: string | null }
export function trackingText(infos: TrackingInfo[]): string | null {
  const t = infos.find((i) => i.url) ?? infos.find((i) => i.number);
  if (!t) return null;
  return t.url ?? [t.company && t.company !== "Other" ? t.company : null, t.number].filter(Boolean).join(" ");
}

const READABLE: Record<string, string> = {
  DELIVERED: "Delivered", IN_TRANSIT: "In transit", OUT_FOR_DELIVERY: "Out for delivery", ATTEMPTED_DELIVERY: "Delivery attempted",
  READY_FOR_PICKUP: "Ready for pickup", PICKED_UP: "Picked up", CONFIRMED: "Shipped", LABEL_PRINTED: "Label printed", LABEL_PURCHASED: "Label printed",
  FULFILLED: "Shipped", FAILURE: "Delivery failed", CANCELED: "Canceled", NOT_DELIVERED: "Not delivered", MARKED_AS_FULFILLED: "Shipped",
};

/** Where each sample order is, by order GID. Orders Shopify can't find are left out. */
export async function sampleTracking(shop: ShopifyClient, orderIds: string[]): Promise<Map<string, SampleTracking>> {
  const out = new Map<string, SampleTracking>();
  for (let i = 0; i < orderIds.length; i += 50) {
    const ids = orderIds.slice(i, i + 50);
    const d = await shop.graphql<{ nodes: ({ id: string; displayFulfillmentStatus: string; cancelledAt: string | null; fulfillments: { displayStatus: string | null; deliveredAt: string | null; trackingInfo: TrackingInfo[] }[] } | null)[] }>(
      `query SalesSampleOrders($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id displayFulfillmentStatus cancelledAt fulfillments(first: 5) { displayStatus deliveredAt trackingInfo(first: 3) { number url company } } } } }`,
      { ids },
    );
    for (const o of d.nodes) {
      if (!o?.id) continue;
      const delivered = o.fulfillments.find((f) => f.deliveredAt || f.displayStatus === "DELIVERED");
      const latest = o.fulfillments.at(-1)?.displayStatus ?? null;
      const status = o.cancelledAt ? "Canceled" : delivered ? "Delivered" : latest ? READABLE[latest] ?? latest : o.displayFulfillmentStatus === "UNFULFILLED" ? "Ordered" : READABLE[o.displayFulfillmentStatus] ?? o.displayFulfillmentStatus;
      const tracking = trackingText(o.fulfillments.flatMap((f) => f.trackingInfo ?? []));
      out.set(o.id, { status, deliveredAt: delivered ? delivered.deliveredAt ?? new Date().toISOString() : null, tracking });
    }
  }
  return out;
}

export interface PastSample { id: string; name: string; createdAt: string; shipTo: string }

const squash = (x: unknown) => String(x ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Sample boxes sent before the app made them: $0 orders with "Sample" in the discount, matched to a
 * shop by its name in the ship-to name or company (e.g. "Gear Heads", Attn: Climbing Buyer).
 * Only a single clear match counts. Newest order wins when a shop got more than one.
 */
export function matchPastSamples(orders: PastSample[], shopsList: { id: string; name: string }[]): Map<string, PastSample> {
  const out = new Map<string, PastSample>();
  for (const o of [...orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const to = squash(o.shipTo);
    const hits = shopsList.filter((s) => squash(s.name).length >= 4 && to.includes(squash(s.name)));
    if (hits.length === 1 && !out.has(hits[0].id)) out.set(hits[0].id, o);
  }
  return out;
}

export async function pastSampleOrders(shop: ShopifyClient): Promise<PastSample[]> {
  const d = await shop.graphql<{ orders: { nodes: { id: string; name: string; createdAt: string; shippingAddress: { name: string | null; company: string | null } | null }[] } }>(
    `query PastSamples { orders(first: 100, sortKey: CREATED_AT, reverse: true, query: "discount_code:*Sample*") { nodes { id name createdAt shippingAddress { name company } } } }`,
    {},
  );
  return d.orders.nodes.map((o) => ({ id: o.id, name: o.name, createdAt: o.createdAt, shipTo: `${o.shippingAddress?.name ?? ""} ${o.shippingAddress?.company ?? ""}` }));
}
