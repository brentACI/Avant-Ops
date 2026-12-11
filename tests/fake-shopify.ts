import type { ShopifyTransport } from "@/lib/shopify";
import { ShopifyError } from "@/lib/shopify";

type Line = { id: string; sku: string; title: string; quantity: number; unfulfilledQuantity: number; variantId: string; price: number };
type Variant = { id: string; sku: string; price: number; inventoryQuantity: number; tracked?: boolean; status?: string };

const m = (n: number) => ({ shopMoney: { amount: n.toFixed(2), currencyCode: "USD" } });

/**
 * In-memory Shopify store for tests: one order, some variants. Supports exactly
 * the queries and mutations src/lib/order-changes/shopify-orders.ts sends.
 */
export class FakeShopify implements ShopifyTransport {
  calls: { op: string; variables: Record<string, unknown> }[] = [];
  order = {
    id: "gid://shopify/Order/1",
    name: "#20301",
    email: "climber@example.com",
    createdAt: "2026-12-11T04:00:00Z",
    cancelledAt: null as string | null,
    closed: false,
    test: false,
    displayFulfillmentStatus: "UNFULFILLED",
    displayFinancialStatus: "PAID",
    merchantEditable: true,
    merchantEditableErrors: [] as string[],
    fulfillmentOrderStatuses: ["OPEN"],
    paid: 50,
    lines: [
      { id: "gid://shopify/LineItem/11", sku: "RS-RED", title: "Rip-Strip", quantity: 2, unfulfilledQuantity: 2, variantId: "gid://shopify/ProductVariant/1", price: 25 },
    ] as Line[],
  };
  variants: Variant[] = [
    { id: "gid://shopify/ProductVariant/1", sku: "RS-RED", price: 25, inventoryQuantity: 10 },
    { id: "gid://shopify/ProductVariant/2", sku: "RS-HD", price: 30, inventoryQuantity: 5 },
    { id: "gid://shopify/ProductVariant/3", sku: "HAT", price: 100, inventoryQuantity: 0 },
  ];
  /** Throw this from the next call whose operation matches. */
  failNext: { op: string; error: Error } | null = null;
  private staged: Line[] | null = null;
  private nextLine = 100;

  total(lines = this.order.lines) {
    return lines.reduce((n, l) => n + l.quantity * l.price, 0);
  }

  private snapshot() {
    const o = this.order;
    return {
      id: o.id, name: o.name, email: o.email, createdAt: o.createdAt, cancelledAt: o.cancelledAt, closed: o.closed, test: o.test,
      displayFulfillmentStatus: o.displayFulfillmentStatus, displayFinancialStatus: o.displayFinancialStatus,
      merchantEditable: o.merchantEditable, merchantEditableErrors: o.merchantEditableErrors,
      customer: { displayName: "Casey Climber" },
      currentTotalPriceSet: m(this.total()),
      lineItems: { nodes: o.lines.map((l) => ({ id: l.id, sku: l.sku, title: l.title, quantity: l.quantity, unfulfilledQuantity: l.unfulfilledQuantity, variant: { id: l.variantId } })) },
      fulfillmentOrders: { nodes: o.fulfillmentOrderStatuses.map((status) => ({ status })) },
    };
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const OPS = ["orderEditBegin", "orderEditSetQuantity", "orderEditAddVariant", "orderEditCommit", "orderCancel", "refundCreate", "productVariants", "transactions", "orders(", "order("];
    const op = OPS.find((o) => query.includes(o)) ?? "unknown";
    this.calls.push({ op, variables });
    if (this.failNext && this.failNext.op === op) {
      const e = this.failNext.error;
      this.failNext = null;
      throw e;
    }
    return this.handle(op, variables) as T;
  }

  private handle(op: string, v: Record<string, unknown>): unknown {
    switch (op) {
      case "orders(": {
        const q = String(v.q);
        return { orders: { nodes: q.includes(this.order.name) ? [this.snapshot()] : [] } };
      }
      case "order(":
        return { order: this.snapshot() };
      case "transactions":
        return { order: { transactions: [{ id: "gid://shopify/OrderTransaction/9", kind: "SALE", status: "SUCCESS", gateway: "shopify_payments", amountSet: m(this.order.paid) }] } };
      case "productVariants": {
        const q = String(v.q);
        return {
          productVariants: {
            nodes: this.variants
              .filter((x) => q.includes(`"${x.sku}"`))
              .map((x) => ({ id: x.id, sku: x.sku, displayName: x.sku, price: x.price.toFixed(2), inventoryQuantity: x.inventoryQuantity, inventoryItem: { tracked: x.tracked ?? true }, product: { status: x.status ?? "ACTIVE" } })),
          },
        };
      }
      case "orderEditBegin":
        this.staged = this.order.lines.map((l) => ({ ...l }));
        return { orderEditBegin: { calculatedOrder: { id: "gid://shopify/CalculatedOrder/1", totalPriceSet: m(this.total(this.staged)), lineItems: { nodes: this.staged.map((l) => ({ id: `calc-${l.id}`, quantity: l.quantity, editableQuantity: l.unfulfilledQuantity, sku: l.sku, variant: { id: l.variantId } })) } }, userErrors: [] } };
      case "orderEditSetQuantity": {
        const line = this.staged!.find((l) => `calc-${l.id}` === v.lineItemId)!;
        line.unfulfilledQuantity -= line.quantity - Number(v.quantity);
        line.quantity = Number(v.quantity);
        return { orderEditSetQuantity: { calculatedOrder: { totalPriceSet: m(this.total(this.staged!)) }, userErrors: [] } };
      }
      case "orderEditAddVariant": {
        const variant = this.variants.find((x) => x.id === v.variantId)!;
        const id = `gid://shopify/LineItem/${this.nextLine++}`;
        this.staged!.push({ id, sku: variant.sku, title: variant.sku, quantity: Number(v.quantity), unfulfilledQuantity: Number(v.quantity), variantId: variant.id, price: variant.price });
        return { orderEditAddVariant: { calculatedOrder: { totalPriceSet: m(this.total(this.staged!)) }, userErrors: [] } };
      }
      case "orderEditCommit": {
        this.order.lines = this.staged!.filter((l) => l.quantity > 0);
        this.staged = null;
        return { orderEditCommit: { order: { id: this.order.id, totalOutstandingSet: m(this.total() - this.order.paid) }, userErrors: [] } };
      }
      case "refundCreate": {
        const input = v.input as { transactions: { amount: string }[] };
        this.order.paid -= Number(input.transactions[0].amount);
        return { refundCreate: { refund: { id: "gid://shopify/Refund/1" }, userErrors: [] } };
      }
      case "orderCancel":
        this.order.cancelledAt = "2026-12-11T05:00:00Z";
        return { orderCancel: { job: { id: "gid://shopify/Job/1" }, orderCancelUserErrors: [] } };
      default:
        throw new ShopifyError(`FakeShopify doesn't know ${op}`);
    }
  }

  ops(): string[] {
    return this.calls.map((c) => c.op);
  }
}
