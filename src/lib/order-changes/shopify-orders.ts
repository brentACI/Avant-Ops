/**
 * The Shopify calls behind order changes: look up an order and variants,
 * preview and commit an order edit, refund what an edit leaves owed, and cancel.
 *
 * Order edits use Shopify's three steps: orderEditBegin opens a draft of the
 * changed order (nothing is saved), orderEditAddVariant / orderEditSetQuantity
 * stage changes, and orderEditCommit applies them. A preview opens a draft and
 * reads the new total, then simply never commits it.
 */
import { ShopifyError, type ShopifyTransport } from "@/lib/shopify";
import { normalizeSku, type OrderSnapshot, type RequestedLine, type VariantInfo } from "./guardrails";

type Money = { shopMoney: { amount: string; currencyCode: string } };
type UserError = { field?: string[] | null; message: string };

function money(m: Money | null | undefined): number {
  return m ? Number(m.shopMoney.amount) : 0;
}

function throwUserErrors(what: string, errors: UserError[] | undefined) {
  if (errors?.length) throw new ShopifyError(`${what}: ${errors.map((e) => e.message).join("; ")}`);
}

/** "20301", "#20301" and " #20301 " all become "#20301". */
export function orderName(input: string): string {
  const n = input.trim().replace(/^#/, "");
  return `#${n}`;
}

const ORDER_FIELDS = `
  id name email createdAt cancelledAt closed test
  displayFulfillmentStatus displayFinancialStatus
  merchantEditable merchantEditableErrors
  customer { displayName }
  currentTotalPriceSet { shopMoney { amount currencyCode } }
  lineItems(first: 100) { nodes { id sku title quantity unfulfilledQuantity variant { id } } }
  fulfillmentOrders(first: 20) { nodes { status } }
`;

interface RawOrder {
  id: string;
  name: string;
  email: string | null;
  createdAt: string;
  cancelledAt: string | null;
  closed: boolean;
  test: boolean;
  displayFulfillmentStatus: string;
  displayFinancialStatus: string | null;
  merchantEditable: boolean;
  merchantEditableErrors: string[];
  customer: { displayName: string } | null;
  currentTotalPriceSet: Money;
  lineItems: { nodes: { id: string; sku: string | null; title: string; quantity: number; unfulfilledQuantity: number; variant: { id: string } | null }[] };
  fulfillmentOrders: { nodes: { status: string }[] };
}

function toSnapshot(o: RawOrder): OrderSnapshot {
  return {
    id: o.id,
    name: o.name,
    email: o.email,
    customerName: o.customer?.displayName ?? null,
    createdAt: o.createdAt,
    cancelled: Boolean(o.cancelledAt),
    closed: o.closed,
    test: o.test,
    fulfillmentStatus: o.displayFulfillmentStatus,
    financialStatus: o.displayFinancialStatus,
    fulfillmentOrderStatuses: o.fulfillmentOrders.nodes.map((f) => f.status),
    editable: o.merchantEditable,
    editableErrors: o.merchantEditableErrors,
    total: money(o.currentTotalPriceSet),
    currency: o.currentTotalPriceSet.shopMoney.currencyCode,
    lines: o.lineItems.nodes.map((l) => ({
      id: l.id,
      sku: l.sku ?? "",
      title: l.title,
      variantId: l.variant?.id ?? null,
      quantity: l.quantity,
      unfulfilledQuantity: l.unfulfilledQuantity,
    })),
  };
}

/** Finds an order by its number ("#20301"). Null if there's no such order. */
export async function fetchOrderByName(shop: ShopifyTransport, name: string): Promise<OrderSnapshot | null> {
  const wanted = orderName(name);
  const data = await shop.graphql<{ orders: { nodes: RawOrder[] } }>(
    `query($q: String!) { orders(first: 5, query: $q) { nodes { ${ORDER_FIELDS} } } }`,
    { q: `name:${JSON.stringify(wanted)}` },
  );
  const match = data.orders.nodes.find((o) => o.name === wanted);
  return match ? toSnapshot(match) : null;
}

export async function fetchOrderById(shop: ShopifyTransport, id: string): Promise<OrderSnapshot> {
  const data = await shop.graphql<{ order: RawOrder | null }>(`query($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`, { id });
  if (!data.order) throw new ShopifyError(`Shopify has no order ${id}.`);
  return toSnapshot(data.order);
}

/** Looks up variants by SKU. Missing SKUs are left out of the result. */
export async function fetchVariantsBySku(shop: ShopifyTransport, skus: string[]): Promise<Record<string, VariantInfo>> {
  const wanted = [...new Set(skus.map(normalizeSku))].filter(Boolean);
  if (!wanted.length) return {};
  const data = await shop.graphql<{
    productVariants: {
      nodes: { id: string; sku: string | null; displayName: string; price: string; inventoryQuantity: number | null; inventoryItem: { tracked: boolean }; product: { status: string } }[];
    };
  }>(
    `query($q: String!) { productVariants(first: 50, query: $q) { nodes {
      id sku displayName price inventoryQuantity inventoryItem { tracked } product { status }
    } } }`,
    { q: wanted.map((s) => `sku:${JSON.stringify(s)}`).join(" OR ") },
  );
  const out: Record<string, VariantInfo> = {};
  for (const v of data.productVariants.nodes) {
    const sku = normalizeSku(v.sku ?? "");
    if (!wanted.includes(sku) || out[sku]) continue;
    out[sku] = {
      id: v.id,
      sku,
      title: v.displayName,
      price: Number(v.price),
      available: v.inventoryItem.tracked ? (v.inventoryQuantity ?? 0) : null,
      active: v.product.status === "ACTIVE",
    };
  }
  return out;
}

/** What an edit did, so it can be undone with another edit. */
export interface EditRecord {
  kind: "edit";
  orderId: string;
  added: { sku: string; variantId: string; quantity: number }[];
  removed: { sku: string; variantId: string | null; lineItemId: string; quantity: number }[];
  refund?: { id: string; amount: number };
  /** Amount the customer was asked to pay (Shopify sends the invoice). */
  balanceDue?: number;
}

export interface CancelRecord {
  kind: "cancel";
  orderId: string;
  jobId: string | null;
}

interface CalcLine {
  id: string;
  quantity: number;
  /** Unfulfilled quantity that can still be changed. */
  editableQuantity: number;
  sku: string | null;
  variant: { id: string } | null;
}

const CALC_FIELDS = `id totalPriceSet { shopMoney { amount currencyCode } } lineItems(first: 100) { nodes { id quantity editableQuantity sku variant { id } } }`;

interface StagedEdit {
  calculatedOrderId: string;
  newTotal: number;
  record: EditRecord;
}

/**
 * Opens an edit session and stages the requested lines. Nothing is saved in
 * Shopify until commitEdit. Removals are taken from the last matching line items
 * first and restocked.
 */
async function stageEdit(
  shop: ShopifyTransport,
  order: OrderSnapshot,
  lines: RequestedLine[],
  variants: Record<string, VariantInfo | undefined>,
): Promise<StagedEdit> {
  const begin = await shop.graphql<{
    orderEditBegin: { calculatedOrder: { id: string; lineItems: { nodes: CalcLine[] } } | null; userErrors: UserError[] };
  }>(`mutation($id: ID!) { orderEditBegin(id: $id) { calculatedOrder { ${CALC_FIELDS} } userErrors { field message } } }`, {
    id: order.id,
  });
  throwUserErrors("Couldn't start the order edit", begin.orderEditBegin.userErrors);
  const calc = begin.orderEditBegin.calculatedOrder!;
  const record: EditRecord = { kind: "edit", orderId: order.id, added: [], removed: [] };
  let newTotal: number | null = null;

  for (const l of lines.filter((x) => x.op === "remove")) {
    let left = l.quantity;
    // Calculated line IDs differ from order line IDs; match by SKU. Only unfulfilled quantity is editable.
    const candidates = calc.lineItems.nodes.filter((c) => normalizeSku(c.sku ?? "") === l.sku && c.editableQuantity > 0).reverse();
    for (const c of candidates) {
      if (left <= 0) break;
      const take = Math.min(left, c.editableQuantity);
      const res = await shop.graphql<{
        orderEditSetQuantity: { calculatedOrder: { totalPriceSet: Money } | null; userErrors: UserError[] };
      }>(
        `mutation($id: ID!, $lineItemId: ID!, $quantity: Int!) {
          orderEditSetQuantity(id: $id, lineItemId: $lineItemId, quantity: $quantity, restock: true) {
            calculatedOrder { totalPriceSet { shopMoney { amount currencyCode } } } userErrors { field message }
          } }`,
        { id: calc.id, lineItemId: c.id, quantity: c.quantity - take },
      );
      throwUserErrors(`Couldn't remove ${l.sku}`, res.orderEditSetQuantity.userErrors);
      newTotal = money(res.orderEditSetQuantity.calculatedOrder?.totalPriceSet);
      const orderLine = order.lines.find((ol) => normalizeSku(ol.sku) === l.sku);
      record.removed.push({ sku: l.sku, variantId: c.variant?.id ?? orderLine?.variantId ?? null, lineItemId: c.id, quantity: take });
      left -= take;
    }
    if (left > 0) throw new ShopifyError(`Couldn't remove ${l.quantity}× ${l.sku}: only ${l.quantity - left} editable on the order.`);
  }

  for (const l of lines.filter((x) => x.op === "add")) {
    const v = variants[l.sku];
    if (!v) throw new ShopifyError(`No Shopify product has SKU ${l.sku}.`);
    const res = await shop.graphql<{
      orderEditAddVariant: { calculatedOrder: { totalPriceSet: Money } | null; userErrors: UserError[] };
    }>(
      `mutation($id: ID!, $variantId: ID!, $quantity: Int!) {
        orderEditAddVariant(id: $id, variantId: $variantId, quantity: $quantity, allowDuplicates: true) {
          calculatedOrder { totalPriceSet { shopMoney { amount currencyCode } } } userErrors { field message }
        } }`,
      { id: calc.id, variantId: v.id, quantity: l.quantity },
    );
    throwUserErrors(`Couldn't add ${l.sku}`, res.orderEditAddVariant.userErrors);
    newTotal = money(res.orderEditAddVariant.calculatedOrder?.totalPriceSet);
    record.added.push({ sku: l.sku, variantId: v.id, quantity: l.quantity });
  }

  return { calculatedOrderId: calc.id, newTotal: newTotal ?? order.total, record };
}

/** Stages the edit to read the new total, then leaves it uncommitted. Returns new total minus current total. */
export async function previewEdit(
  shop: ShopifyTransport,
  order: OrderSnapshot,
  lines: RequestedLine[],
  variants: Record<string, VariantInfo | undefined>,
): Promise<number> {
  const staged = await stageEdit(shop, order, lines, variants);
  return round2(staged.newTotal - order.total);
}

/**
 * Makes the edit for real. Shopify emails the customer the updated order (and
 * an invoice if they owe more). If the edit leaves money owed to the customer,
 * refunds it to the original payment.
 */
export async function commitEdit(
  shop: ShopifyTransport,
  order: OrderSnapshot,
  lines: RequestedLine[],
  variants: Record<string, VariantInfo | undefined>,
  opts: { staffNote: string; idempotencyKey: string },
): Promise<EditRecord> {
  const staged = await stageEdit(shop, order, lines, variants);
  const res = await shop.graphql<{
    orderEditCommit: { order: { id: string; totalOutstandingSet: Money } | null; userErrors: UserError[] };
  }>(
    `mutation($id: ID!, $note: String) {
      orderEditCommit(id: $id, notifyCustomer: true, staffNote: $note) {
        order { id totalOutstandingSet { shopMoney { amount currencyCode } } } userErrors { field message }
      } }`,
    { id: staged.calculatedOrderId, note: opts.staffNote.slice(0, 255) },
  );
  throwUserErrors("Shopify didn't save the edit", res.orderEditCommit.userErrors);
  const record = staged.record;
  const outstanding = money(res.orderEditCommit.order?.totalOutstandingSet);
  if (outstanding > 0.005) record.balanceDue = round2(outstanding);
  if (outstanding < -0.005) {
    try {
      record.refund = await refundAmount(shop, order.id, round2(-outstanding), opts.staffNote, opts.idempotencyKey);
    } catch (e) {
      // The edit is saved; say so plainly and let a person issue the refund.
      throw new EditSavedRefundFailed(record, round2(-outstanding), e instanceof Error ? e.message : String(e));
    }
  }
  return record;
}

/** The edit went through but the refund didn't. */
export class EditSavedRefundFailed extends Error {
  constructor(
    public readonly record: EditRecord,
    public readonly amount: number,
    reason: string,
  ) {
    super(`The edit is saved in Shopify, but refunding $${amount.toFixed(2)} failed (${reason}). Refund it in Shopify by hand.`);
    this.name = "EditSavedRefundFailed";
  }
}

/** Refunds an amount to the order's original payment (the first successful sale or capture). */
async function refundAmount(
  shop: ShopifyTransport,
  orderId: string,
  amount: number,
  note: string,
  idempotencyKey: string,
): Promise<{ id: string; amount: number }> {
  const tx = await shop.graphql<{
    order: { transactions: { id: string; kind: string; status: string; gateway: string; amountSet: Money }[] } | null;
  }>(`query($id: ID!) { order(id: $id) { transactions { id kind status gateway amountSet { shopMoney { amount currencyCode } } } } }`, {
    id: orderId,
  });
  const parent = tx.order?.transactions.find(
    (t) => (t.kind === "SALE" || t.kind === "CAPTURE") && t.status === "SUCCESS" && money(t.amountSet) >= amount,
  );
  if (!parent) throw new ShopifyError("No payment on the order large enough to refund against.");
  const res = await shop.graphql<{ refundCreate: { refund: { id: string } | null; userErrors: UserError[] } }>(
    `mutation($input: RefundInput!) {
      refundCreate(input: $input) @idempotent(key: ${JSON.stringify(`${idempotencyKey}-refund`)}) { refund { id } userErrors { field message } }
    }`,
    {
      input: {
        orderId,
        notify: true,
        note: note.slice(0, 255),
        transactions: [{ orderId, parentId: parent.id, gateway: parent.gateway, kind: "REFUND", amount: amount.toFixed(2) }],
      },
    },
  );
  throwUserErrors("Refund failed", res.refundCreate.userErrors);
  return { id: res.refundCreate.refund!.id, amount };
}

/** The lines that reverse an edit: remove what was added, add back what was removed. */
export function undoLines(record: EditRecord): RequestedLine[] {
  return [
    ...record.added.map((a) => ({ op: "remove" as const, sku: a.sku, quantity: a.quantity })),
    ...record.removed.map((r) => ({ op: "add" as const, sku: r.sku, quantity: r.quantity })),
  ];
}

/**
 * Cancels the order, refunds the full amount to the original payment, restocks,
 * and has Shopify email the customer. Can't be undone.
 */
export async function cancelOrder(shop: ShopifyTransport, order: OrderSnapshot, staffNote: string): Promise<CancelRecord> {
  const res = await shop.graphql<{
    orderCancel: { job: { id: string } | null; orderCancelUserErrors: UserError[] };
  }>(
    `mutation($id: ID!, $note: String) {
      orderCancel(orderId: $id, reason: CUSTOMER, restock: true, notifyCustomer: true, staffNote: $note,
        refundMethod: { originalPaymentMethodsRefund: true }) {
        job { id } orderCancelUserErrors { field message }
      } }`,
    { id: order.id, note: staffNote.slice(0, 255) },
  );
  throwUserErrors("Shopify didn't cancel the order", res.orderCancel.orderCancelUserErrors);
  return { kind: "cancel", orderId: order.id, jobId: res.orderCancel.job?.id ?? null };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
