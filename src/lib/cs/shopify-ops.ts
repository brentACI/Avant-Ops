/**
 * The desk's Shopify changes, ported one for one from the desk artifact:
 * - $0 replacement/donation orders: draft order with a 100% discount, the matching "Free Offer…" rate, completed
 * - order edits (add, remove, swap items) on unfulfilled orders, committed with a customer email
 * - cancellations: refund to the original payment, restock, customer emailed
 * Each operation is named (query DeskXxx) so the demo store can answer it.
 */
import type { ShopifyClient } from "../shopify";
import type { ActionParams, LineItem } from "./types";
import { SHOP_ADMIN } from "./types";

/** A definite "no" from Shopify (nothing happened), as opposed to an unclear failure. */
export class DeskError extends Error {
  constructor(message: string, public keepDraft?: string) {
    super(message);
  }
}

interface UserError {
  field?: string[] | null;
  message: string;
}
const fail = (errs: UserError[] | null | undefined, suffix = "") => {
  if (errs?.length) throw new DeskError(errs.map((e) => e.message).join("; ") + suffix);
};

export const adminOrderUrl = (orderGid: string) => SHOP_ADMIN + String(orderGid).split("/").pop();

/** True when the error means the request may still have gone through. */
export function isAmbiguous(e: unknown): boolean {
  if (e instanceof DeskError) return false;
  const m = e instanceof Error ? e.message : String(e);
  if (/refused the token|isn't connected|not set|GraphQL errors|invalid JSON|returned no data/i.test(m)) return false;
  return true; // network drops, timeouts, repeated 5xx
}

export async function checkOpen(shop: ShopifyClient, orderId: string) {
  const d = await shop.graphql<{ order: { id: string; name: string; cancelledAt: string | null; displayFulfillmentStatus: string; displayFinancialStatus: string } | null }>(
    `query DeskOrderStatus($id: ID!) { order(id: $id) { id name cancelledAt displayFulfillmentStatus displayFinancialStatus } }`,
    { id: orderId },
  );
  const o = d.order;
  if (!o) throw new DeskError("Order not found in Shopify.");
  if (o.cancelledAt) throw new DeskError(`${o.name} is already cancelled.`);
  if (o.displayFulfillmentStatus !== "UNFULFILLED")
    throw new DeskError(`${o.name} is ${String(o.displayFulfillmentStatus).toLowerCase().replace(/_/g, " ")} now, so it can't be changed from here. Handle it in Shopify.`);
  return o;
}

export interface EditedOrder {
  id: string;
  name: string;
  totalOutstandingSet?: { shopMoney: { amount: string } };
  totalPriceSet?: { shopMoney: { amount: string } };
}

export async function editOrder(shop: ShopifyClient, orderId: string, adds: LineItem[], removes: LineItem[], notify: boolean, note: string): Promise<EditedOrder> {
  const b = await shop.graphql<{ orderEditBegin: { calculatedOrder: { id: string; lineItems: { nodes: { id: string; editableQuantity: number; variant: { id: string } | null }[] } }; userErrors: UserError[] } }>(
    `mutation DeskEditBegin($id: ID!) { orderEditBegin(id: $id) { calculatedOrder { id lineItems(first: 100) { nodes { id editableQuantity variant { id } } } } userErrors { field message } } }`,
    { id: orderId },
  );
  fail(b.orderEditBegin.userErrors);
  const cid = b.orderEditBegin.calculatedOrder.id;
  const lines = b.orderEditBegin.calculatedOrder.lineItems.nodes.map((l) => ({ ...l }));
  for (const r of removes) {
    const l = lines.find((x) => x.variant?.id === r.variantId && x.editableQuantity > 0);
    if (!l || l.editableQuantity < r.quantity) throw new DeskError("An item to remove isn't on the order in that quantity. Nothing was changed.");
    const x = await shop.graphql<{ orderEditSetQuantity: { userErrors: UserError[] } }>(
      `mutation DeskEditSetQuantity($id: ID!, $li: ID!, $q: Int!) { orderEditSetQuantity(id: $id, lineItemId: $li, quantity: $q, restock: true) { userErrors { field message } } }`,
      { id: cid, li: l.id, q: l.editableQuantity - r.quantity },
    );
    fail(x.orderEditSetQuantity.userErrors, " Nothing was changed.");
    l.editableQuantity -= r.quantity;
  }
  for (const a of adds) {
    const l = lines.find((z) => z.variant?.id === a.variantId);
    if (l) {
      const x = await shop.graphql<{ orderEditSetQuantity: { userErrors: UserError[] } }>(
        `mutation DeskEditSetQuantity($id: ID!, $li: ID!, $q: Int!) { orderEditSetQuantity(id: $id, lineItemId: $li, quantity: $q) { userErrors { field message } } }`,
        { id: cid, li: l.id, q: l.editableQuantity + a.quantity },
      );
      fail(x.orderEditSetQuantity.userErrors, " Nothing was changed.");
    } else {
      const x = await shop.graphql<{ orderEditAddVariant: { userErrors: UserError[] } }>(
        `mutation DeskEditAddVariant($id: ID!, $v: ID!, $q: Int!) { orderEditAddVariant(id: $id, variantId: $v, quantity: $q, allowDuplicates: false) { userErrors { field message } } }`,
        { id: cid, v: a.variantId, q: a.quantity },
      );
      fail(x.orderEditAddVariant.userErrors, " Nothing was changed.");
    }
  }
  const c = await shop.graphql<{ orderEditCommit: { order: EditedOrder; userErrors: UserError[] } }>(
    `mutation DeskEditCommit($id: ID!, $n: Boolean, $s: String) { orderEditCommit(id: $id, notifyCustomer: $n, staffNote: $s) { order { id name totalOutstandingSet { shopMoney { amount } } totalPriceSet { shopMoney { amount } } } userErrors { field message } } }`,
    { id: cid, n: notify, s: note.slice(0, 250) },
  );
  fail(c.orderEditCommit.userErrors, " Nothing was changed.");
  return c.orderEditCommit.order;
}

export async function cancelOrder(shop: ShopifyClient, orderId: string) {
  const d = await shop.graphql<{ orderCancel: { orderCancelUserErrors: UserError[] } }>(
    `mutation DeskCancel($id: ID!) { orderCancel(orderId: $id, reason: CUSTOMER, refundMethod: { originalPaymentMethodsRefund: true }, restock: true, notifyCustomer: true, staffNote: "Cancelled from the customer service desk at the customer's request.") { job { id } orderCancelUserErrors { field message } } }`,
    { id: orderId },
  );
  fail(d.orderCancel.orderCancelUserErrors);
}

/**
 * A $0 order. `onDraft` is called as soon as the draft exists, so a retry after a failed
 * completion only completes it (never creates a second order).
 */
export async function zeroDollarOrder(
  shop: ShopifyClient,
  p: ActionParams,
  draftId: string | undefined,
  onDraft: (id: string, name: string) => Promise<void>,
): Promise<{ draftId: string; order: { id: string; name: string } | null }> {
  if (!draftId) {
    if (!p.lineItems?.length) throw new DeskError("The order has no products.");
    const input: Record<string, unknown> = {
      lineItems: p.lineItems.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
      appliedDiscount: { title: p.discountTitle, value: 100, valueType: "PERCENTAGE" },
      tags: p.tags ?? [],
      note: p.note ?? "",
      shippingAddress: p.shippingAddress,
      email: p.email,
    };
    if (p.customerId) input.purchasingEntity = { customerId: p.customerId };
    const cal = await shop.graphql<{ draftOrderCalculate: { calculatedDraftOrder: { availableShippingRates: { handle: string; title: string }[] } | null; userErrors: UserError[] } }>(
      `mutation DeskDraftCalculate($input: DraftOrderInput!) { draftOrderCalculate(input: $input) { calculatedDraftOrder { availableShippingRates { handle title price { amount } } } userErrors { field message } } }`,
      { input },
    );
    fail(cal.draftOrderCalculate.userErrors);
    const rates = cal.draftOrderCalculate.calculatedDraftOrder?.availableShippingRates ?? [];
    const want = p.shippingTitle;
    const free = rates.filter((r) => /^Free Offer/.test(r.title));
    const rate = want ? rates.find((r) => r.title === want) : free.length === 1 ? free[0] : undefined;
    if (!rate)
      throw new DeskError(`Shipping method "${want || "Free Offer…"}" isn't offered for this address, so no order was created. Shopify offers: ${rates.map((r) => r.title).join(", ") || "none"}.`);
    input.shippingLine = { shippingRateHandle: rate.handle };
    const dd = await shop.graphql<{ draftOrderCreate: { draftOrder: { id: string; name: string } | null; userErrors: UserError[] } }>(
      `mutation DeskDraftCreate($input: DraftOrderInput!) { draftOrderCreate(input: $input) { draftOrder { id name } userErrors { field message } } }`,
      { input },
    );
    fail(dd.draftOrderCreate.userErrors);
    draftId = dd.draftOrderCreate.draftOrder!.id;
    await onDraft(draftId, dd.draftOrderCreate.draftOrder!.name);
  }
  const cd = await shop.graphql<{ draftOrderComplete: { draftOrder: { id: string; order: { id: string; name: string } | null } | null; userErrors: UserError[] } }>(
    `mutation DeskDraftComplete($id: ID!) { draftOrderComplete(id: $id) { draftOrder { id order { id name } } userErrors { field message } } }`,
    { id: draftId },
  );
  if (cd.draftOrderComplete.userErrors?.length) throw new DeskError(cd.draftOrderComplete.userErrors.map((e) => e.message).join("; "), draftId);
  return { draftId, order: cd.draftOrderComplete.draftOrder?.order ?? null };
}

/** Products the desk may put on an order: [title, variant ID]. From Shopify, else the artifact's list. */
export const FALLBACK_CATALOG: [string, string][] = [
  ["Top Rope Solo Neck Lanyard", "gid://shopify/ProductVariant/46966994207004"],
  ["*Retail Packaging* TR Solo Neck Lanyard", "gid://shopify/ProductVariant/48804761993500"],
  ["Quick-Fire Cam Release (3 Pack)", "gid://shopify/ProductVariant/46932193575196"],
  ["Soft-Cinch LRS Backfeed Preventer (5 Pack)", "gid://shopify/ProductVariant/46932672545052"],
  ["LRS Chest Harness", "gid://shopify/ProductVariant/46991959556380"],
  ["Slide-Cinch LRS Anchor Tensioner", "gid://shopify/ProductVariant/46991970861340"],
  ["Flex-Link Anti-Crossload Protector", "gid://shopify/ProductVariant/46991975481628"],
  ["Flip-Stop Cam Carabiner Stabilizers, 10 Pack", "gid://shopify/ProductVariant/47916482429212"],
  ["Flip-Stop Cam Carabiner Stabilizers, 25 Pack", "gid://shopify/ProductVariant/47753408872732"],
  ["Snack-Pack Multipitch Storage Pouch", "gid://shopify/ProductVariant/54812215279900"],
  ["Tech-Tether Multipitch Phone Leash", "gid://shopify/ProductVariant/53939178209564"],
  ["Micro Accessory Carabiner (6 Pack)", "gid://shopify/ProductVariant/48780920652060"],
  ["Rip-Strip Rope Protector", "gid://shopify/ProductVariant/51509638005020"],
  ["Rip-Strip HD Rope Protector", "gid://shopify/ProductVariant/54192094314780"],
  ["Solo Haul Hook", "gid://shopify/ProductVariant/51509639282972"],
  ["Comfort-Catch LRS Absorber, Compact", "gid://shopify/ProductVariant/51509648556316"],
  ["Comfort-Catch LRS Absorber, Plush", "gid://shopify/ProductVariant/51509648589084"],
  ["Spare Part: Tech-Tether Phone Case Insert", "gid://shopify/ProductVariant/51509666545948"],
  ["Spare Part: Tech-Tether Screw Lock Carabiner", "gid://shopify/ProductVariant/51509671592220"],
  ["Spare Part: Rip Strip Rope Clamp", "gid://shopify/ProductVariant/51509672673564"],
  ["Spare Part: Snack Pack Security Belt", "gid://shopify/ProductVariant/51713178108188"],
  ["Pinch-Cinch LRS Backfeed Preventer", "gid://shopify/ProductVariant/51978941464860"],
  ["Spare Part: LRS Chest Harness Breakaway Fuse", "gid://shopify/ProductVariant/52591487385884"],
  ["Approach Hat", "gid://shopify/ProductVariant/54037401600284"],
  ["Conditions Sensor, Celsius", "gid://shopify/ProductVariant/54037404156188"],
  ["Conditions Sensor, Fahrenheit", "gid://shopify/ProductVariant/54037404188956"],
  ["Hydro-Hauler Water Bottle Sleeve", "gid://shopify/ProductVariant/54192089071900"],
  ["No-Flip Accessory Carabiner", "gid://shopify/ProductVariant/54192102637852"],
];

export const SHIPPING = [
  "Free Offer Shipping",
  "Free Offer Shipping (with Customs Handling)",
  "Free Offer EU Shipping",
  "Free Offer Shipping from NL",
  "Free Offer Worldwide Shipping",
];

let catalogCache: { at: number; list: [string, string][] } | null = null;

/** Active product variants as [title, variant ID]. Cached for an hour; falls back to the artifact's list. */
export async function catalog(shop: ShopifyClient): Promise<[string, string][]> {
  if (catalogCache && Date.now() - catalogCache.at < 3600_000) return catalogCache.list;
  try {
    const d = await shop.graphql<{ productVariants: { nodes: { id: string; title: string; product: { title: string; status: string } }[] } }>(
      `query DeskCatalog { productVariants(first: 250, query: "product_status:active") { nodes { id title product { title status } } } }`,
    );
    const list = d.productVariants.nodes
      .filter((v) => v.product.status === "ACTIVE")
      .map((v): [string, string] => [v.title && v.title !== "Default Title" ? `${v.product.title}, ${v.title}` : v.product.title, v.id]);
    if (list.length) {
      catalogCache = { at: Date.now(), list };
      return list;
    }
  } catch {
    // fall through
  }
  return FALLBACK_CATALOG;
}
