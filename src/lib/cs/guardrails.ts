/**
 * Auto Order Change guardrails (the artifact's Settings panel). An edit or cancellation completes on
 * its own only when auto-approve is on and every check passes; otherwise it waits for Approve, with
 * the checks shown on the action. Address and shipping changes are never automatic.
 */
import type { ShopifyClient } from "../shopify";
import type { CsSettings, Guardrail, Ticket, TicketAction } from "./types";

export interface OrderFacts {
  name: string;
  createdAt: string;
  email: string | null;
  financialStatus: string; // PAID, PARTIALLY_REFUNDED, ...
  fulfillmentStatus: string; // UNFULFILLED, ...
  cancelled: boolean;
  total: number;
  /** variant ID → unit price on the order */
  linePrices: Record<string, number>;
}

export interface VariantFacts {
  price: number;
  available: number | null;
}

export interface GuardrailInput {
  action: TicketAction;
  order: OrderFacts;
  variants: Record<string, VariantFacts>;
  settings: CsSettings;
  requesterEmail: string | undefined;
  /** Another ticket already had an automatic change on this order. */
  earlierAutoChange: boolean;
  now?: Date;
}

const money = (n: number) => "$" + n.toFixed(2);
const hours = (n: number) => `${n % 1 ? n.toFixed(1) : n} hour${n === 1 ? "" : "s"}`;
const words = (s: string) => s.toLowerCase().replace(/_/g, " ");

export function evaluateGuardrails(g: GuardrailInput): Guardrail[] {
  const { action: a, order: o, settings: s } = g;
  const isCancel = a.type === "shopify_cancel";
  const out: Guardrail[] = [];
  const age = ((g.now ?? new Date()).getTime() - Date.parse(o.createdAt)) / 3600_000;
  const win = isCancel ? s.cancelWindowHours : s.editWindowHours;
  out.push(
    win === null
      ? { ok: true, label: "Any order age (no window)" }
      : { ok: age <= win, label: `Ordered ${hours(Math.max(0, Math.round(age * 10) / 10))} ago (window ${hours(win)})` },
  );
  out.push({ ok: o.financialStatus === "PAID", label: `Order paid (${words(o.financialStatus)})` });
  out.push({
    ok: !o.cancelled && o.fulfillmentStatus === "UNFULFILLED",
    label: o.cancelled ? "Order already cancelled" : `Unfulfilled (${words(o.fulfillmentStatus)})`,
  });
  if (isCancel) {
    const cap = s.cancelCap;
    out.push(cap === null ? { ok: true, label: `Refund ${money(o.total)} (no cap)` } : { ok: o.total <= cap, label: `Refund ${money(o.total)} (cap ${money(cap)})` });
  } else {
    const adds = a.params?.add ?? [];
    const removes = a.params?.remove ?? [];
    let change = 0;
    let priced = true;
    for (const l of adds) {
      const p = g.variants[l.variantId]?.price;
      if (p === undefined) priced = false;
      else change += p * l.quantity;
    }
    for (const l of removes) {
      const p = o.linePrices[l.variantId] ?? g.variants[l.variantId]?.price;
      if (p === undefined) priced = false;
      else change -= p * l.quantity;
    }
    const cap = s.editCap;
    const shown = `Price change ${change >= 0 ? "+" : "-"}${money(Math.abs(change))}`;
    out.push(
      !priced
        ? { ok: false, label: "Price change unknown" }
        : cap === null
          ? { ok: true, label: `${shown} (no cap)` }
          : { ok: Math.abs(change) <= cap, label: `${shown} (cap ${money(cap)})` },
    );
    const short = adds.filter((l) => {
      const v = g.variants[l.variantId];
      return !v || (v.available !== null && v.available < l.quantity);
    });
    out.push({ ok: short.length === 0, label: short.length ? "Added items not in stock" : "Added items in stock" });
  }
  const same = !!g.requesterEmail && !!o.email && g.requesterEmail.trim().toLowerCase() === o.email.trim().toLowerCase();
  out.push({ ok: same, label: same ? "Request came from the order's email" : "Request didn't come from the order's email" });
  out.push({ ok: !g.earlierAutoChange, label: g.earlierAutoChange ? "Order already had an automatic change" : "No earlier automatic change on this order" });
  return out;
}

export const allPass = (gs: Guardrail[]) => gs.length > 0 && gs.every((x) => x.ok);

interface GuardrailQuery {
  order: {
    name: string;
    createdAt: string;
    email: string | null;
    displayFinancialStatus: string;
    displayFulfillmentStatus: string;
    cancelledAt: string | null;
    totalPriceSet: { shopMoney: { amount: string } };
    lineItems: { nodes: { variant: { id: string } | null; originalUnitPriceSet: { shopMoney: { amount: string } } }[] };
  } | null;
  nodes: ({ id: string; price: string; inventoryQuantity: number | null; inventoryItem?: { tracked: boolean } } | null)[];
}

/** Shopify facts for the checks. */
export async function fetchGuardrailFacts(
  shop: ShopifyClient,
  orderId: string,
  variantIds: string[],
): Promise<{ order: OrderFacts; variants: Record<string, VariantFacts> }> {
  const d = await shop.graphql<GuardrailQuery>(
    `query DeskGuardrails($id: ID!, $v: [ID!]!) {
      order(id: $id) { name createdAt email displayFinancialStatus displayFulfillmentStatus cancelledAt totalPriceSet { shopMoney { amount } }
        lineItems(first: 100) { nodes { variant { id } originalUnitPriceSet { shopMoney { amount } } } } }
      nodes(ids: $v) { ... on ProductVariant { id price inventoryQuantity inventoryItem { tracked } } }
    }`,
    { id: orderId, v: variantIds },
  );
  if (!d.order) throw new Error("Order not found in Shopify.");
  const o = d.order;
  const linePrices: Record<string, number> = {};
  for (const l of o.lineItems.nodes) if (l.variant) linePrices[l.variant.id] = parseFloat(l.originalUnitPriceSet.shopMoney.amount);
  const variants: Record<string, VariantFacts> = {};
  for (const v of d.nodes) {
    if (v) variants[v.id] = { price: parseFloat(v.price), available: v.inventoryItem && !v.inventoryItem.tracked ? null : v.inventoryQuantity };
  }
  return {
    order: {
      name: o.name,
      createdAt: o.createdAt,
      email: o.email,
      financialStatus: o.displayFinancialStatus,
      fulfillmentStatus: o.displayFulfillmentStatus,
      cancelled: !!o.cancelledAt,
      total: parseFloat(o.totalPriceSet.shopMoney.amount),
      linePrices,
    },
    variants,
  };
}

/** True if any other ticket has an automatic change done on this order. */
export function hadAutoChange(tickets: Ticket[], orderId: string, exceptTicket?: string): boolean {
  return tickets.some(
    (t) => t.id !== exceptTicket && (t.actions ?? []).some((a) => a.auto && a.state === "done" && a.params?.orderId === orderId),
  );
}
