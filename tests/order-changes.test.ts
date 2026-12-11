import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { ShopifyError } from "@/lib/shopify";
import { changeLog, orderChanges, settings } from "@/schema/db";
import {
  DEFAULT_GUARDRAIL_SETTINGS,
  evaluateGuardrails,
  mergeLines,
  type GuardrailInput,
  type OrderSnapshot,
} from "@/lib/order-changes/guardrails";
import {
  approve,
  createRequest,
  getTicket,
  loadGuardrailSettings,
  parseGuardrailSettings,
  saveGuardrailSettings,
  setReplyStatus,
  undo,
  type Deps,
} from "@/lib/order-changes/service";
import { FakeSheet } from "./fake-sheet";
import { FakeShopify } from "./fake-shopify";

const NOW = new Date("2026-12-11T05:00:00Z"); // one hour after the fake order

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

function order(over: Partial<OrderSnapshot> = {}): OrderSnapshot {
  return {
    id: "o1", name: "#1", email: "a@x.com", customerName: "A", createdAt: "2026-12-11T04:00:00Z",
    cancelled: false, closed: false, test: false, fulfillmentStatus: "UNFULFILLED", financialStatus: "PAID",
    fulfillmentOrderStatuses: ["OPEN"], editable: true, editableErrors: [], total: 50, currency: "USD",
    lines: [{ id: "l1", sku: "RS-RED", title: "Rip-Strip", variantId: "v1", quantity: 2, unfulfilledQuantity: 2 }],
    ...over,
  };
}

function input(over: Partial<GuardrailInput> = {}): GuardrailInput {
  return {
    kind: "Edit",
    lines: [{ op: "add", sku: "rs-hd", quantity: 1 }],
    requesterEmail: "A@x.com",
    order: order(),
    variants: { "RS-HD": { id: "v2", sku: "RS-HD", title: "HD", price: 30, available: 5, active: true } },
    priceDifference: 30,
    earlierAutoChange: false,
    settings: { ...DEFAULT_GUARDRAIL_SETTINGS, autoApprove: true },
    now: NOW,
    ...over,
  };
}

const failed = (r: ReturnType<typeof evaluateGuardrails>) => r.checks.filter((c) => !c.ok).map((c) => c.label);

describe("guardrails", () => {
  it("passes a small in-stock add on a fresh unfulfilled paid order", () => {
    const r = evaluateGuardrails(input());
    expect(r.blockers).toEqual([]);
    expect(failed(r)).toEqual([]);
    expect(r.auto).toBe(true);
  });

  it("needs approval when auto-approve is off", () => {
    const r = evaluateGuardrails(input({ settings: DEFAULT_GUARDRAIL_SETTINGS }));
    expect(r.auto).toBe(false);
    expect(failed(r)).toEqual(["Auto-approve is switched on"]);
  });

  it("uses separate edit and cancel windows", () => {
    const late = order({ createdAt: "2026-12-11T01:30:00Z" }); // 3.5 h old
    const s = { ...DEFAULT_GUARDRAIL_SETTINGS, autoApprove: true, editWindowHours: 4, cancelWindowHours: 2, cancelCapUsd: null };
    expect(evaluateGuardrails(input({ order: late, settings: s })).auto).toBe(true);
    const cancel = evaluateGuardrails(input({ kind: "Cancel", lines: [], order: late, settings: s, priceDifference: -50 }));
    expect(failed(cancel)).toEqual(["Placed less than 2 h ago"]);
  });

  it("has no price cap on edits by default, and a $75 cap on cancels", () => {
    expect(evaluateGuardrails(input({ priceDifference: 400 })).auto).toBe(true);
    const cancel = evaluateGuardrails(input({ kind: "Cancel", lines: [], priceDifference: -120, order: order({ total: 120 }) }));
    expect(failed(cancel)).toEqual(["Refund within $75.00"]);
  });

  it("applies an edit cap in both directions", () => {
    const s = { ...DEFAULT_GUARDRAIL_SETTINGS, autoApprove: true, editCapUsd: 75 };
    expect(evaluateGuardrails(input({ settings: s, priceDifference: 75 })).auto).toBe(true);
    expect(failed(evaluateGuardrails(input({ settings: s, priceDifference: -80 })))).toEqual(["Price difference within $75.00"]);
  });

  it("needs approval once the warehouse has the order, even if Shopify says unfulfilled", () => {
    const r = evaluateGuardrails(input({ order: order({ fulfillmentOrderStatuses: ["IN_PROGRESS"] }) }));
    expect(failed(r)).toEqual(["Unfulfilled and not sent to the warehouse"]);
  });

  it("needs approval for out-of-stock, untracked or inactive products", () => {
    const r = evaluateGuardrails(input({ variants: { "RS-HD": { id: "v2", sku: "RS-HD", title: "HD", price: 30, available: 0, active: true } } }));
    expect(failed(r)).toEqual(["Added products are active and in stock"]);
    const u = evaluateGuardrails(input({ variants: { "RS-HD": { id: "v2", sku: "RS-HD", title: "HD", price: 30, available: null, active: true } } }));
    expect(u.checks.find((c) => !c.ok)?.detail).toContain("not tracked");
  });

  it("needs approval for a different email, unpaid order, or a second automatic change", () => {
    expect(failed(evaluateGuardrails(input({ requesterEmail: "other@x.com" })))).toEqual(["Request came from the order's email"]);
    expect(failed(evaluateGuardrails(input({ order: order({ financialStatus: "PENDING" }) })))).toEqual(["Paid in full"]);
    expect(failed(evaluateGuardrails(input({ earlierAutoChange: true })))).toEqual(["No earlier automatic change on this order"]);
  });

  it("blocks shipped orders, missing SKUs and removing what isn't there", () => {
    expect(evaluateGuardrails(input({ order: order({ fulfillmentStatus: "FULFILLED" }) })).blockers[0]).toMatch(/already shipped/);
    expect(evaluateGuardrails(input({ variants: {} })).blockers).toEqual(["No Shopify product has SKU RS-HD."]);
    expect(evaluateGuardrails(input({ lines: [{ op: "remove", sku: "RS-RED", quantity: 3 }] })).blockers[0]).toMatch(/only 2 unfulfilled/);
    expect(evaluateGuardrails(input({ lines: [{ op: "remove", sku: "RS-RED", quantity: 2 }] })).blockers[0]).toMatch(/cancellation instead/);
  });

  it("merges repeated SKUs", () => {
    expect(mergeLines([{ op: "add", sku: "a", quantity: 1 }, { op: "add", sku: "A ", quantity: 2 }, { op: "remove", sku: "b", quantity: 0 }])).toEqual([
      { op: "add", sku: "A", quantity: 3 },
    ]);
  });
});

describe("guardrail settings", () => {
  it("parses stored text with defaults and 'no cap'", () => {
    expect(parseGuardrailSettings({})).toEqual(DEFAULT_GUARDRAIL_SETTINGS);
    expect(parseGuardrailSettings({ "orderChanges.autoApprove": "on", "orderChanges.cancelCapUsd": "", "orderChanges.editCapUsd": "$75", "orderChanges.editWindowHours": "1.5" })).toEqual({
      ...DEFAULT_GUARDRAIL_SETTINGS, autoApprove: true, cancelCapUsd: null, editCapUsd: 75, editWindowHours: 1.5,
    });
  });
});

function setup(autoApprove = true) {
  const sheet = new FakeSheet({
    Settings: [settings.columns.map((c) => c.header)],
    "Change Log": [changeLog.columns.map((c) => c.header)],
  });
  const shop = new FakeShopify();
  const deps: Deps = { db: new SheetsDb(sheet), shop, user: "brent@avantclimbing.com", now: () => NOW };
  return { sheet, shop, deps, autoApprove };
}

async function turnOn(deps: Deps, over = {}) {
  await saveGuardrailSettings(deps, { ...DEFAULT_GUARDRAIL_SETTINGS, autoApprove: true, ...over });
}

const req = {
  orderNumber: "20301",
  kind: "Edit" as const,
  lines: [{ op: "add" as const, sku: "RS-HD", quantity: 1 }],
  requesterEmail: "climber@example.com",
  sourceLink: null,
  summary: "Add an HD",
  replyDraft: "Hey Casey, done!",
};

describe("order change tickets", () => {
  it("creates the tab, saves settings, and logs them", async () => {
    const { sheet, deps } = setup();
    await turnOn(deps, { editCapUsd: 75 });
    expect((await loadGuardrailSettings(deps.db)).editCapUsd).toBe(75);
    await turnOn(deps, { editCapUsd: null });
    expect((await loadGuardrailSettings(deps.db)).editCapUsd).toBeNull();
    expect(sheet.tabs["Change Log"].some((r) => r.includes("orderChanges.editCapUsd"))).toBe(true);
  });

  it("auto-completes an add that passes every guardrail, then undoes it", async () => {
    const { sheet, shop, deps } = setup();
    await turnOn(deps);
    const r = await createRequest(deps, req);
    expect(r.outcome).toBe("auto-completed");
    expect(shop.order.lines.map((l) => [l.sku, l.quantity])).toEqual([["RS-RED", 2], ["RS-HD", 1]]);
    expect(r.message).toMatch(/Customer owes \$30.00/);

    let t = (await getTicket(deps.db, r.ticketId))!;
    expect(t.actionStatus).toBe("Auto-completed");
    expect(t.status).toBe("Open"); // reply still to send
    expect(t.record.values.priceDifference).toBe(30);
    expect(sheet.tabs["Order Changes"][0]).toEqual(orderChanges.columns.map((c) => c.header));

    await undo(deps, r.ticketId);
    expect(shop.order.lines.map((l) => [l.sku, l.quantity])).toEqual([["RS-RED", 2]]);
    t = (await getTicket(deps.db, r.ticketId))!;
    expect(t.actionStatus).toBe("Undone");

    await setReplyStatus(deps, r.ticketId, "Sent");
    t = (await getTicket(deps.db, r.ticketId))!;
    expect(t.status).toBe("Done");
  });

  it("refunds the difference when a swap lowers the total", async () => {
    const { shop, deps } = setup();
    await turnOn(deps);
    const r = await createRequest(deps, { ...req, lines: [{ op: "remove", sku: "RS-RED", quantity: 1 }] });
    expect(r.outcome).toBe("auto-completed");
    expect(shop.order.lines[0].quantity).toBe(1);
    expect(shop.ops()).toContain("refundCreate");
    expect(shop.order.paid).toBe(25);
    const t = (await getTicket(deps.db, r.ticketId))!;
    expect(t.undo).toMatchObject({ kind: "edit", refund: { amount: 25 } });
  });

  it("waits for approval outside the guardrails, and only commits after Approve", async () => {
    const { shop, deps } = setup();
    await turnOn(deps, { editCapUsd: 20 });
    const r = await createRequest(deps, req);
    expect(r.outcome).toBe("needs approval");
    expect(shop.ops()).not.toContain("orderEditCommit");
    expect((await getTicket(deps.db, r.ticketId))!.record.values.guardrails).toMatch(/✗ Price difference within \$20.00/);

    const a = await approve(deps, r.ticketId);
    expect(a.outcome).toBe("done");
    expect(shop.ops()).toContain("orderEditCommit");
    expect((await getTicket(deps.db, r.ticketId))!.actionStatus).toBe("Approved");
    await expect(approve(deps, r.ticketId)).rejects.toThrow(/nothing to approve/);
  });

  it("never touches Shopify while auto-approve is off", async () => {
    const { shop, deps } = setup();
    const r = await createRequest(deps, req);
    expect(r.outcome).toBe("needs approval");
    expect(shop.ops().filter((o) => o === "orderEditCommit" || o === "orderCancel")).toEqual([]);
  });

  it("records a blocked request without trying it", async () => {
    const { shop, deps } = setup();
    await turnOn(deps);
    shop.order.displayFulfillmentStatus = "FULFILLED";
    const r = await createRequest(deps, req);
    expect(r.outcome).toBe("can't be done");
    expect((await getTicket(deps.db, r.ticketId))!.actionStatus).toBe("Failed");
    expect(shop.ops()).not.toContain("orderEditBegin");
  });

  it("cancels within the cap, and holds a second automatic change on the same order", async () => {
    const { shop, deps } = setup();
    await turnOn(deps);
    const r = await createRequest(deps, { ...req, kind: "Cancel", lines: [] });
    expect(r.outcome).toBe("auto-completed");
    expect(shop.order.cancelledAt).not.toBeNull();
    await expect(undo(deps, r.ticketId)).rejects.toThrow(/can't undo a cancellation/);
  });

  it("holds a second request on an order that already had an automatic change", async () => {
    const { deps } = setup();
    await turnOn(deps);
    await createRequest(deps, req);
    const r2 = await createRequest(deps, { ...req, lines: [{ op: "add", sku: "RS-RED", quantity: 1 }] });
    expect(r2.outcome).toBe("needs approval");
  });

  it("marks an unclear Shopify answer as Check Shopify", async () => {
    const { shop, deps } = setup();
    await turnOn(deps);
    shop.failNext = { op: "orderEditCommit", error: new ShopifyError("timeout", true) };
    const r = await createRequest(deps, req);
    expect(r.outcome).toBe("check shopify");
    expect((await getTicket(deps.db, r.ticketId))!.actionStatus).toBe("Check Shopify");
  });

  it("refuses an unknown order", async () => {
    const { deps } = setup();
    await expect(createRequest(deps, { ...req, orderNumber: "999" })).rejects.toThrow(/no order #999/);
  });
});
