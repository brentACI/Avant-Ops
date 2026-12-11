/**
 * Guardrails for customer order change requests. Pure functions, unit tested.
 *
 * A request auto-completes only when every check passes. Otherwise it waits for
 * a person to approve it. Some problems ("blockers") mean the change can't be
 * made at all, even with approval: the order is already fulfilled, a SKU to
 * remove isn't on the order, and so on.
 *
 * Address and shipping-method changes are not supported here on purpose:
 * another app handles addresses, and edits never touch shipping lines.
 */

export type ChangeKind = "Edit" | "Cancel";

export interface RequestedLine {
  op: "add" | "remove";
  sku: string;
  quantity: number;
}

export interface OrderLine {
  /** Shopify LineItem ID. */
  id: string;
  sku: string;
  title: string;
  variantId: string | null;
  quantity: number;
  unfulfilledQuantity: number;
}

/** What the app needs to know about a Shopify order. */
export interface OrderSnapshot {
  id: string;
  /** Order name as shown in Shopify, e.g. "#20301". */
  name: string;
  email: string | null;
  customerName: string | null;
  createdAt: string;
  cancelled: boolean;
  closed: boolean;
  test: boolean;
  /** e.g. UNFULFILLED, PARTIALLY_FULFILLED, FULFILLED, IN_PROGRESS, ON_HOLD */
  fulfillmentStatus: string;
  /** e.g. PAID, PENDING, AUTHORIZED, PARTIALLY_REFUNDED */
  financialStatus: string | null;
  /** Status of each fulfillment order: OPEN, SCHEDULED, IN_PROGRESS, ON_HOLD, CLOSED… */
  fulfillmentOrderStatuses: string[];
  /** False when Shopify won't allow edits; reasons in editableErrors. */
  editable: boolean;
  editableErrors: string[];
  /** Current total in the shop's currency. */
  total: number;
  currency: string;
  lines: OrderLine[];
}

export interface VariantInfo {
  id: string;
  sku: string;
  title: string;
  price: number;
  /** Total sellable quantity across locations. Null when inventory isn't tracked. */
  available: number | null;
  active: boolean;
}

export interface GuardrailSettings {
  autoApprove: boolean;
  /**
   * Edits auto-complete only within this many hours of the order being placed,
   * because the warehouses start picking without telling Shopify.
   */
  editWindowHours: number;
  /** The same window for cancellations. */
  cancelWindowHours: number;
  /** Largest price difference (either direction) an edit may auto-complete with. Null: no cap. */
  editCapUsd: number | null;
  /** Largest refund a cancellation may auto-complete with. Null: no cap. */
  cancelCapUsd: number | null;
}

export const DEFAULT_GUARDRAIL_SETTINGS: GuardrailSettings = {
  autoApprove: false,
  editWindowHours: 2,
  cancelWindowHours: 2,
  editCapUsd: null,
  cancelCapUsd: 75,
};

export interface Check {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface GuardrailResult {
  /** Problems that mean the change can't be made at all. */
  blockers: string[];
  /** Every auto-approval check, passed or not. */
  checks: Check[];
  /** True when there are no blockers and every check passed. */
  auto: boolean;
}

export interface GuardrailInput {
  kind: ChangeKind;
  lines: RequestedLine[];
  /** Email the request came from, if known. */
  requesterEmail: string | null;
  order: OrderSnapshot;
  /** Variants for every SKU being added, keyed by SKU. */
  variants: Record<string, VariantInfo | undefined>;
  /** New total minus current total. For a cancellation, minus the current total. Null if not known yet. */
  priceDifference: number | null;
  /** Another request on this order already auto-completed. */
  earlierAutoChange: boolean;
  settings: GuardrailSettings;
  now: Date;
}

/** Fulfillment order statuses that mean nobody has started on the order. */
const NOT_STARTED = new Set(["OPEN", "SCHEDULED"]);

export function normalizeSku(sku: string): string {
  return sku.trim().toUpperCase();
}

/** Combines repeated SKUs so "+1 A, +1 A" becomes "+2 A". Drops zero quantities. */
export function mergeLines(lines: RequestedLine[]): RequestedLine[] {
  const map = new Map<string, RequestedLine>();
  for (const l of lines) {
    const sku = normalizeSku(l.sku);
    if (!sku || l.quantity <= 0) continue;
    const key = `${l.op}:${sku}`;
    const prev = map.get(key);
    map.set(key, { op: l.op, sku, quantity: (prev?.quantity ?? 0) + l.quantity });
  }
  return [...map.values()];
}

export function fmtUsd(n: number): string {
  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

export function evaluateGuardrails(input: GuardrailInput): GuardrailResult {
  const { order, settings, kind } = input;
  const lines = mergeLines(input.lines);
  const blockers: string[] = [];
  const checks: Check[] = [];

  // Blockers: the change can't be made at all.
  if (order.cancelled) blockers.push(`Order ${order.name} is already cancelled.`);
  if (order.closed && !order.cancelled) blockers.push(`Order ${order.name} is closed (archived).`);
  if (["FULFILLED", "PARTIALLY_FULFILLED", "RESTOCKED"].includes(order.fulfillmentStatus)) {
    blockers.push(`Order ${order.name} has already shipped (${order.fulfillmentStatus.toLowerCase().replace(/_/g, " ")}).`);
  }
  if (kind === "Edit") {
    if (lines.length === 0) blockers.push("No products to add or remove.");
    if (!order.editable && order.editableErrors.length) {
      blockers.push(`Shopify won't allow editing this order: ${order.editableErrors.join("; ")}`);
    }
    const removing = new Set<string>();
    for (const l of lines) {
      if (l.op === "remove") {
        removing.add(l.sku);
        const onOrder = order.lines.filter((ol) => normalizeSku(ol.sku) === l.sku);
        const unfulfilled = onOrder.reduce((n, ol) => n + ol.unfulfilledQuantity, 0);
        if (onOrder.length === 0) blockers.push(`${l.sku} isn't on order ${order.name}.`);
        else if (unfulfilled < l.quantity) {
          blockers.push(`Can't remove ${l.quantity}× ${l.sku}: only ${unfulfilled} unfulfilled on the order.`);
        }
      } else {
        const v = input.variants[l.sku];
        if (!v) blockers.push(`No Shopify product has SKU ${l.sku}.`);
      }
    }
    const removedEverything =
      order.lines.length > 0 &&
      order.lines.every((ol) => {
        const r = lines.find((l) => l.op === "remove" && l.sku === normalizeSku(ol.sku));
        return r && r.quantity >= ol.unfulfilledQuantity;
      }) &&
      !lines.some((l) => l.op === "add");
    if (removedEverything) blockers.push("This removes every item. Use a cancellation instead.");
  } else if (lines.length) {
    blockers.push("A cancellation can't also add or remove products.");
  }

  // Auto-approval checks.
  checks.push({
    label: "Auto-approve is switched on",
    ok: settings.autoApprove,
    detail: settings.autoApprove ? undefined : "Switched off in the guardrail settings.",
  });

  const windowHours = kind === "Cancel" ? settings.cancelWindowHours : settings.editWindowHours;
  const ageHours = (input.now.getTime() - new Date(order.createdAt).getTime()) / 3_600_000;
  checks.push({
    label: `Placed less than ${windowHours} h ago`,
    ok: Number.isFinite(ageHours) && ageHours >= 0 && ageHours < windowHours,
    detail: Number.isFinite(ageHours) ? `Placed ${fmtAge(ageHours)} ago; the warehouse may have started picking.` : undefined,
  });

  const notStarted =
    order.fulfillmentStatus === "UNFULFILLED" &&
    order.fulfillmentOrderStatuses.length > 0 &&
    order.fulfillmentOrderStatuses.every((s) => NOT_STARTED.has(s));
  checks.push({
    label: "Unfulfilled and not sent to the warehouse",
    ok: notStarted,
    detail: `Shopify: ${order.fulfillmentStatus.toLowerCase()}; fulfillment orders: ${order.fulfillmentOrderStatuses.join(", ").toLowerCase() || "none"}.`,
  });

  checks.push({
    label: "Paid in full",
    ok: order.financialStatus === "PAID",
    detail: `Payment status: ${(order.financialStatus ?? "unknown").toLowerCase().replace(/_/g, " ")}.`,
  });

  if (input.requesterEmail) {
    const same = !!order.email && order.email.trim().toLowerCase() === input.requesterEmail.trim().toLowerCase();
    checks.push({
      label: "Request came from the order's email",
      ok: same,
      detail: same ? undefined : `Request from ${input.requesterEmail}; order email is ${order.email ?? "missing"}.`,
    });
  } else {
    checks.push({ label: "Request came from the order's email", ok: false, detail: "No requester email given." });
  }

  if (kind === "Edit") {
    const adds = lines.filter((l) => l.op === "add");
    const short = adds.filter((l) => {
      const v = input.variants[l.sku];
      return !v || !v.active || v.available === null || v.available < l.quantity;
    });
    checks.push({
      label: "Added products are active and in stock",
      ok: short.length === 0,
      detail: short.length
        ? short
            .map((l) => {
              const v = input.variants[l.sku];
              if (!v) return `${l.sku}: not found`;
              if (!v.active) return `${l.sku}: not active in Shopify`;
              if (v.available === null) return `${l.sku}: inventory not tracked`;
              return `${l.sku}: ${v.available} available, ${l.quantity} wanted`;
            })
            .join("; ")
        : undefined,
    });
  }

  const cap = kind === "Cancel" ? settings.cancelCapUsd : settings.editCapUsd;
  if (cap !== null) {
    const diff = input.priceDifference;
    checks.push({
      label: `${kind === "Cancel" ? "Refund" : "Price difference"} within ${fmtUsd(cap)}`,
      ok: diff !== null && Math.abs(diff) <= cap + 1e-9,
      detail: diff === null ? "Price difference not known." : `${kind === "Cancel" ? "Refund" : "Difference"}: ${fmtUsd(diff)}.`,
    });
  }

  checks.push({
    label: "No earlier automatic change on this order",
    ok: !input.earlierAutoChange,
    detail: input.earlierAutoChange ? "One automatic change per order; this one needs a look." : undefined,
  });

  if (order.test) checks.push({ label: "Not a test order", ok: false });

  return { blockers, checks, auto: blockers.length === 0 && checks.every((c) => c.ok) };
}

function fmtAge(hours: number): string {
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${Math.round(hours / 24)} days`;
}

/** One-line description of the Shopify action, e.g. "Edit #20301: add 2× FLX-01, remove 1× RS-RED". */
export function describeAction(kind: ChangeKind, orderName: string, lines: RequestedLine[]): string {
  if (kind === "Cancel") return `Cancel ${orderName}, refund in full and restock`;
  const parts = mergeLines(lines).map((l) => `${l.op} ${l.quantity}× ${l.sku}`);
  return `Edit ${orderName}: ${parts.join(", ")}`;
}

/** Plain-text summary of a guardrail result for the sheet. */
export function summarizeGuardrails(r: GuardrailResult): string {
  if (r.blockers.length) return `Can't be done: ${r.blockers.join(" ")}`;
  if (r.auto) return "All guardrails passed.";
  const failed = r.checks.filter((c) => !c.ok).map((c) => (c.detail ? `${c.label} (${c.detail})` : c.label));
  return `Needs approval: ${failed.join("; ")}`;
}
