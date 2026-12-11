/**
 * Order change tickets: create, auto-complete within guardrails, approve,
 * undo, and track the customer reply. Every ticket is one row in the
 * "Order Changes" tab; every field change is also written to the Change Log.
 *
 * Takes its Sheets and Shopify access as arguments so tests can use fakes.
 */
import { changeLog, orderChanges, settings as settingsTable } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import { logChanges } from "@/lib/changelog";
import { ShopifyError, type ShopifyTransport } from "@/lib/shopify";
import type { SheetsDb } from "@/lib/sheets";
import {
  DEFAULT_GUARDRAIL_SETTINGS,
  describeAction,
  evaluateGuardrails,
  mergeLines,
  normalizeSku,
  type ChangeKind,
  type Check,
  type GuardrailResult,
  type GuardrailSettings,
  type OrderSnapshot,
  type RequestedLine,
} from "./guardrails";
import {
  EditSavedRefundFailed,
  cancelOrder,
  commitEdit,
  fetchOrderById,
  fetchOrderByName,
  fetchVariantsBySku,
  orderName,
  previewEdit,
  undoLines,
  type CancelRecord,
  type EditRecord,
} from "./shopify-orders";

/** Number of product rows on the new-request form. */
export const FORM_LINES = 6;

export interface Deps {
  db: SheetsDb;
  shop: ShopifyTransport;
  user: string;
  now?: () => Date;
}

/** Action statuses after which the Shopify side is finished. */
export const ACTION_FINISHED = ["Auto-completed", "Approved", "Skipped", "Undone"];
/** Action statuses where Shopify changed the order. */
export const ACTION_APPLIED = ["Auto-completed", "Approved"];

// ---------------------------------------------------------------- settings

export const SETTING_KEYS = {
  autoApprove: "orderChanges.autoApprove",
  editWindowHours: "orderChanges.editWindowHours",
  cancelWindowHours: "orderChanges.cancelWindowHours",
  editCapUsd: "orderChanges.editCapUsd",
  cancelCapUsd: "orderChanges.cancelCapUsd",
} as const;

export const SETTING_DESCRIPTIONS: Record<keyof GuardrailSettings, string> = {
  autoApprove: "Order changes: auto-complete requests that pass every guardrail (on/off)",
  editWindowHours: "Order changes: auto-complete edits only within this many hours of the order",
  cancelWindowHours: "Order changes: auto-complete cancellations only within this many hours of the order",
  editCapUsd: "Order changes: largest price difference an edit may auto-complete with (blank = no cap)",
  cancelCapUsd: "Order changes: largest refund a cancellation may auto-complete with (blank = no cap)",
};

function num(v: string | undefined, fallback: number): number {
  if (v === undefined || v.trim() === "") return fallback;
  const n = Number(v.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
function cap(v: string | undefined, fallback: number | null): number | null {
  if (v === undefined) return fallback;
  if (v.trim() === "" || /^(none|no cap|off)$/i.test(v.trim())) return null;
  const n = Number(v.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Turns Settings rows (key → value) into guardrail settings, using defaults for anything missing. */
export function parseGuardrailSettings(values: Record<string, string>): GuardrailSettings {
  const d = DEFAULT_GUARDRAIL_SETTINGS;
  return {
    autoApprove: /^(on|yes|true)$/i.test(values[SETTING_KEYS.autoApprove]?.trim() ?? (d.autoApprove ? "on" : "off")),
    editWindowHours: num(values[SETTING_KEYS.editWindowHours], d.editWindowHours),
    cancelWindowHours: num(values[SETTING_KEYS.cancelWindowHours], d.cancelWindowHours),
    editCapUsd: cap(values[SETTING_KEYS.editCapUsd], d.editCapUsd),
    cancelCapUsd: cap(values[SETTING_KEYS.cancelCapUsd], d.cancelCapUsd),
  };
}

/** Settings as they're stored: text values. */
export function formatGuardrailSettings(s: GuardrailSettings): Record<keyof GuardrailSettings, string> {
  return {
    autoApprove: s.autoApprove ? "on" : "off",
    editWindowHours: String(s.editWindowHours),
    cancelWindowHours: String(s.cancelWindowHours),
    editCapUsd: s.editCapUsd === null ? "" : String(s.editCapUsd),
    cancelCapUsd: s.cancelCapUsd === null ? "" : String(s.cancelCapUsd),
  };
}

/** Creates the Order Changes, Settings and Change Log tabs if they don't exist yet. */
export async function ensureOrderChangeTables(db: SheetsDb): Promise<void> {
  await db.ensureTables([orderChanges, settingsTable, changeLog]);
}

export async function loadGuardrailSettings(db: SheetsDb): Promise<GuardrailSettings> {
  const rows = await db.readTable(settingsTable);
  const values: Record<string, string> = {};
  for (const r of rows) values[String(r.values.key)] = r.values.value === null ? "" : String(r.values.value);
  return parseGuardrailSettings(values);
}

/** Saves guardrail settings: updates existing Settings rows, adds missing ones, logs each change. */
export async function saveGuardrailSettings(deps: Deps, next: GuardrailSettings): Promise<number> {
  const { db, user } = deps;
  const rows = await db.readTable(settingsTable);
  const stored = formatGuardrailSettings(next);
  let changed = 0;
  const toAppend: Record<string, CellValue>[] = [];
  for (const field of Object.keys(SETTING_KEYS) as (keyof GuardrailSettings)[]) {
    const key = SETTING_KEYS[field];
    const value = stored[field];
    const row = rows.find((r) => r.values.key === key);
    if (!row) {
      toAppend.push({ key, value, description: SETTING_DESCRIPTIONS[field] });
      await logChanges(db, user, settingsTable, key, { value: "" }, { value }, (deps.now ?? (() => new Date()))());
      changed++;
    } else if (String(row.values.value ?? "") !== value) {
      const before = await db.updateFields(settingsTable, row, { value }, { value: row.values.value });
      await logChanges(db, user, settingsTable, key, before, { value }, (deps.now ?? (() => new Date()))());
      changed++;
    }
  }
  await db.appendRows(settingsTable, toAppend);
  return changed;
}

// ---------------------------------------------------------------- tickets

export interface Ticket {
  record: SheetRecord;
  ticketId: string;
  orderNumber: string;
  orderId: string;
  kind: ChangeKind;
  lines: RequestedLine[];
  actionStatus: string;
  replyStatus: string;
  status: string;
  undo: EditRecord | CancelRecord | null;
}

export function toTicket(record: SheetRecord): Ticket {
  const v = record.values;
  return {
    record,
    ticketId: String(v.ticketId),
    orderNumber: String(v.orderNumber ?? ""),
    orderId: String(v.orderId ?? ""),
    kind: (v.kind === "Cancel" ? "Cancel" : "Edit") as ChangeKind,
    lines: parseJson<RequestedLine[]>(v.lines, []),
    actionStatus: String(v.actionStatus ?? ""),
    replyStatus: String(v.replyStatus ?? ""),
    status: String(v.status ?? ""),
    undo: parseJson<EditRecord | CancelRecord | null>(v.undoData, null),
  };
}

function parseJson<T>(v: CellValue | undefined, fallback: T): T {
  if (typeof v !== "string" || !v.trim()) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
}

export async function listTickets(db: SheetsDb): Promise<Ticket[]> {
  return (await db.readTable(orderChanges)).map(toTicket);
}

export async function getTicket(db: SheetsDb, ticketId: string): Promise<Ticket | null> {
  return (await listTickets(db)).find((t) => t.ticketId === ticketId) ?? null;
}

export function newTicketId(now: Date, rand = Math.random): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, "");
  const tail = Math.floor(rand() * 36 ** 4).toString(36).toUpperCase().padStart(4, "0");
  return `OC-${day}-${tail}`;
}

/** Plain-text guardrail summary, one check per line, stored in the sheet and shown on the ticket. */
export function guardrailText(r: GuardrailResult): string {
  const lines: string[] = [];
  for (const b of r.blockers) lines.push(`✗ Can't be done: ${b}`);
  for (const c of r.checks) lines.push(checkLine(c));
  lines.push(r.blockers.length ? "Result: can't be done" : r.auto ? "Result: auto-approved" : "Result: needs approval");
  return lines.join("\n");
}
function checkLine(c: Check): string {
  return `${c.ok ? "✓" : "✗"} ${c.label}${c.detail && !c.ok ? ` (${c.detail})` : ""}`;
}

export interface NewRequest {
  orderNumber: string;
  kind: ChangeKind;
  lines: RequestedLine[];
  requesterEmail: string | null;
  sourceLink: string | null;
  summary: string;
  replyDraft: string;
}

export interface CreateResult {
  ticketId: string;
  outcome: "auto-completed" | "done" | "needs approval" | "can't be done" | "failed" | "check shopify";
  message: string;
}

/**
 * Creates a ticket for a customer request. Looks the order up in Shopify,
 * checks the guardrails, and if they all pass, makes the change right away.
 */
export async function createRequest(deps: Deps, req: NewRequest): Promise<CreateResult> {
  const { db, shop } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const lines = req.kind === "Cancel" ? [] : mergeLines(req.lines);

  const order = await fetchOrderByName(shop, req.orderNumber);
  if (!order) throw new Error(`Shopify has no order ${orderName(req.orderNumber)}.`);

  await ensureOrderChangeTables(db);
  const [settings, existing] = await Promise.all([loadGuardrailSettings(db), listTickets(db)]);
  const variants = await fetchVariantsBySku(shop, lines.filter((l) => l.op === "add").map((l) => l.sku));
  const earlierAutoChange = existing.some((t) => t.orderId === order.id && t.actionStatus === "Auto-completed");

  let result = evaluateGuardrails({
    kind: req.kind, lines, requesterEmail: req.requesterEmail, order, variants,
    priceDifference: req.kind === "Cancel" ? -order.total : null, earlierAutoChange, settings, now,
  });
  let priceDifference: number | null = req.kind === "Cancel" ? -order.total : null;
  if (req.kind === "Edit" && result.blockers.length === 0) {
    try {
      priceDifference = await previewEdit(shop, order, lines, variants);
    } catch (e) {
      result = { ...result, blockers: [...result.blockers, `Shopify wouldn't preview the edit: ${errText(e)}`] };
    }
    if (result.blockers.length === 0) {
      result = evaluateGuardrails({
        kind: req.kind, lines, requesterEmail: req.requesterEmail, order, variants,
        priceDifference, earlierAutoChange, settings, now,
      });
    }
  }

  const ticketId = newTicketId(now);
  const blocked = result.blockers.length > 0;
  await db.appendRows(orderChanges, [
    {
      ticketId,
      createdAt: now.toISOString(),
      createdBy: deps.user,
      status: "Open",
      orderNumber: order.name,
      orderId: order.id,
      customerName: order.customerName ?? "",
      customerEmail: req.requesterEmail ?? order.email ?? "",
      sourceLink: req.sourceLink ?? "",
      summary: req.summary,
      kind: req.kind,
      lines: lines.length ? JSON.stringify(lines) : "",
      suggestedAction: describeAction(req.kind, order.name, lines),
      priceDifference,
      guardrails: guardrailText(result),
      actionStatus: blocked ? "Failed" : "Suggested",
      actionResult: blocked ? `Not done: ${result.blockers.join(" ")}` : "",
      undoData: "",
      replyDraft: req.replyDraft,
      replyStatus: req.replyDraft.trim() ? "To send" : "Not needed",
      lastUpdated: now.toISOString(),
      updatedBy: deps.user,
    },
  ]);
  await logChanges(db, deps.user, orderChanges, ticketId, { actionStatus: "" }, { actionStatus: blocked ? "Failed" : "Suggested" }, now);

  if (blocked) return { ticketId, outcome: "can't be done", message: result.blockers.join(" ") };
  if (!result.auto) {
    const failed = result.checks.filter((c) => !c.ok).map((c) => c.label.toLowerCase());
    return { ticketId, outcome: "needs approval", message: `Waiting for approval: ${failed.join("; ")}.` };
  }

  const ticket = await getTicket(db, ticketId);
  if (!ticket) throw new Error(`Ticket ${ticketId} was saved but can't be read back.`);
  return runAction(deps, ticket, order, "Auto-completed", ["Suggested"]);
}

/** Makes the suggested change after a person approves it. Guardrail checks are overridden; blockers are not. */
export async function approve(deps: Deps, ticketId: string): Promise<CreateResult> {
  const ticket = await getTicket(deps.db, ticketId);
  if (!ticket) throw new Error(`No ticket ${ticketId}.`);
  if (!["Suggested", "Failed", "Check Shopify"].includes(ticket.actionStatus)) {
    throw new Error(`This ticket's action is ${ticket.actionStatus.toLowerCase()}, so there's nothing to approve.`);
  }
  const order = await fetchOrderById(deps.shop, ticket.orderId);
  const variants = await fetchVariantsBySku(deps.shop, ticket.lines.filter((l) => l.op === "add").map((l) => l.sku));
  const now = (deps.now ?? (() => new Date()))();
  const result = evaluateGuardrails({
    kind: ticket.kind, lines: ticket.lines, requesterEmail: null, order, variants, priceDifference: null,
    earlierAutoChange: false, settings: DEFAULT_GUARDRAIL_SETTINGS, now,
  });
  if (result.blockers.length) {
    await updateTicket(deps, ticket, { actionStatus: "Failed", actionResult: `Not done: ${result.blockers.join(" ")}` });
    return { ticketId, outcome: "can't be done", message: result.blockers.join(" ") };
  }
  return runAction(deps, ticket, order, "Approved", [ticket.actionStatus]);
}

/** Marks the action as working (so two clicks can't both run it), then calls Shopify. */
async function runAction(
  deps: Deps,
  ticket: Ticket,
  order: OrderSnapshot,
  doneStatus: "Auto-completed" | "Approved",
  expectedStatuses: string[],
): Promise<CreateResult> {
  const { shop } = deps;
  if (!expectedStatuses.includes(ticket.actionStatus)) throw new Error("This ticket changed. Reload and try again.");
  await updateTicket(deps, ticket, { actionStatus: "Working" }, { actionStatus: ticket.actionStatus });
  ticket = { ...ticket, actionStatus: "Working" };
  const note = `Avant Ops ${ticket.ticketId} (${doneStatus === "Approved" ? `approved by ${deps.user}` : "auto-approved"})`;
  const who = doneStatus === "Approved" ? "Approved and done" : "Done automatically";

  try {
    if (ticket.kind === "Cancel") {
      const rec = await cancelOrder(shop, order, note);
      await updateTicket(deps, ticket, {
        actionStatus: doneStatus,
        actionResult: `${who}: ${order.name} cancelled, refunded in full to the original payment, restocked. Shopify emailed the customer.`,
        undoData: JSON.stringify(rec),
      });
      return { ticketId: ticket.ticketId, outcome: doneStatus === "Approved" ? "done" : "auto-completed", message: `${order.name} cancelled.` };
    }
    const variants = await fetchVariantsBySku(shop, ticket.lines.filter((l) => l.op === "add").map((l) => l.sku));
    const rec = await commitEdit(shop, order, ticket.lines, variants, { staffNote: note, idempotencyKey: ticket.ticketId });
    const text = `${who}: ${editSummary(order.name, rec)}`;
    await updateTicket(deps, ticket, { actionStatus: doneStatus, actionResult: text, undoData: JSON.stringify(rec) });
    return { ticketId: ticket.ticketId, outcome: doneStatus === "Approved" ? "done" : "auto-completed", message: text };
  } catch (e) {
    if (e instanceof EditSavedRefundFailed) {
      await updateTicket(deps, ticket, {
        actionStatus: doneStatus,
        actionResult: `${who}, except the refund: ${e.message}`,
        undoData: JSON.stringify(e.record),
      });
      return { ticketId: ticket.ticketId, outcome: "failed", message: e.message };
    }
    const ambiguous = e instanceof ShopifyError && e.ambiguous;
    await updateTicket(deps, ticket, {
      actionStatus: ambiguous ? "Check Shopify" : "Failed",
      actionResult: ambiguous
        ? `No clear answer from Shopify; the change may or may not have gone through. Check the order in Shopify before approving again. (${errText(e)})`
        : `Failed: ${errText(e)}`,
    });
    return { ticketId: ticket.ticketId, outcome: ambiguous ? "check shopify" : "failed", message: errText(e) };
  }
}

export function editSummary(name: string, rec: EditRecord): string {
  const parts = [
    ...rec.added.map((a) => `added ${a.quantity}× ${a.sku}`),
    ...rec.removed.map((r) => `removed ${r.quantity}× ${r.sku} (restocked)`),
  ];
  let text = `${name} edited: ${parts.join(", ")}.`;
  if (rec.refund) text += ` Refunded $${rec.refund.amount.toFixed(2)} to the original payment.`;
  if (rec.balanceDue) text += ` Customer owes $${rec.balanceDue.toFixed(2)}; Shopify emailed them an invoice.`;
  if (!rec.refund && !rec.balanceDue) text += " No price change.";
  text += " Shopify emailed the customer the updated order.";
  return text;
}

/** Reverses an edit with a new edit: removes what was added and adds back what was removed. */
export async function undo(deps: Deps, ticketId: string): Promise<string> {
  const ticket = await getTicket(deps.db, ticketId);
  if (!ticket) throw new Error(`No ticket ${ticketId}.`);
  if (!ACTION_APPLIED.includes(ticket.actionStatus) || !ticket.undo) throw new Error("There's nothing to undo on this ticket.");
  if (ticket.undo.kind === "cancel") throw new Error("Shopify can't undo a cancellation. Make a new order for the customer instead.");
  const order = await fetchOrderById(deps.shop, ticket.orderId);
  const lines = undoLines(ticket.undo);
  const variants = await fetchVariantsBySku(deps.shop, lines.filter((l) => l.op === "add").map((l) => l.sku));
  const now = (deps.now ?? (() => new Date()))();
  const check = evaluateGuardrails({
    kind: "Edit", lines, requesterEmail: null, order, variants, priceDifference: null, earlierAutoChange: false,
    settings: DEFAULT_GUARDRAIL_SETTINGS, now,
  });
  if (check.blockers.length) throw new Error(`Can't undo: ${check.blockers.join(" ")}`);

  await updateTicket(deps, ticket, { actionStatus: "Working" }, { actionStatus: ticket.actionStatus });
  const working = { ...ticket, actionStatus: "Working" };
  try {
    const rec = await commitEdit(deps.shop, order, lines, variants, {
      staffNote: `Avant Ops ${ticket.ticketId}: undo by ${deps.user}`,
      idempotencyKey: `${ticket.ticketId}-undo`,
    });
    const text = `Undone by ${deps.user}: ${editSummary(order.name, rec)}`;
    await updateTicket(deps, working, { actionStatus: "Undone", actionResult: `${String(ticket.record.values.actionResult ?? "")}\n${text}` });
    return text;
  } catch (e) {
    const keep = e instanceof EditSavedRefundFailed;
    await updateTicket(deps, working, {
      actionStatus: keep ? "Undone" : ticket.actionStatus,
      actionResult: `${String(ticket.record.values.actionResult ?? "")}\nUndo ${keep ? "saved, but" : "failed"}: ${errText(e)}`,
    });
    throw e;
  }
}

export async function skipAction(deps: Deps, ticketId: string): Promise<void> {
  const ticket = await getTicket(deps.db, ticketId);
  if (!ticket) throw new Error(`No ticket ${ticketId}.`);
  if (!["Suggested", "Failed"].includes(ticket.actionStatus)) throw new Error("Only a waiting or failed action can be skipped.");
  await updateTicket(deps, ticket, { actionStatus: "Skipped", actionResult: `${String(ticket.record.values.actionResult ?? "")}\nSkipped by ${deps.user}.`.trim() }, { actionStatus: ticket.actionStatus });
}

export async function saveReply(deps: Deps, ticketId: string, draft: string, expected: string): Promise<void> {
  const ticket = await getTicket(deps.db, ticketId);
  if (!ticket) throw new Error(`No ticket ${ticketId}.`);
  await updateTicket(deps, ticket, { replyDraft: draft }, { replyDraft: expected || null });
}

export async function setReplyStatus(deps: Deps, ticketId: string, replyStatus: "Sent" | "Not needed" | "To send"): Promise<void> {
  const ticket = await getTicket(deps.db, ticketId);
  if (!ticket) throw new Error(`No ticket ${ticketId}.`);
  await updateTicket(deps, ticket, { replyStatus });
}

export async function setTicketStatus(deps: Deps, ticketId: string, status: "Open" | "Done"): Promise<void> {
  const ticket = await getTicket(deps.db, ticketId);
  if (!ticket) throw new Error(`No ticket ${ticketId}.`);
  await updateTicket(deps, ticket, { status }, undefined, false);
}

/** True when the Shopify side is finished and the reply is sent (or not needed). */
export function readyToClose(actionStatus: string, replyStatus: string): boolean {
  return ACTION_FINISHED.includes(actionStatus) && replyStatus !== "To send";
}

/**
 * Writes changes to one ticket, stamps Last Updated / Updated By, logs them,
 * and closes the ticket once everything on it is done.
 */
async function updateTicket(
  deps: Deps,
  ticket: Ticket,
  changes: Record<string, CellValue>,
  expected?: Record<string, CellValue>,
  autoClose = true,
): Promise<void> {
  const { db, user } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const merged = { ...ticket.record.values, ...changes };
  const all = { ...changes };
  if (autoClose && merged.status === "Open" && readyToClose(String(merged.actionStatus), String(merged.replyStatus))) {
    all.status = "Done";
  }
  const before = await db.updateFields(orderChanges, ticket.record, { ...all, lastUpdated: now.toISOString(), updatedBy: user }, expected);
  // Undo Data is long JSON; the log keeps it out to stay readable.
  const logged = Object.fromEntries(Object.entries(all).filter(([k]) => k !== "undoData"));
  if (Object.keys(logged).length) await logChanges(db, user, orderChanges, ticket.ticketId, before, logged, now);
  ticket.record.values = { ...merged, ...all };
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export { normalizeSku };
