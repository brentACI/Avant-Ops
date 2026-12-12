"use server";

import { refresh } from "next/cache";
import { changeLog, poLines, products, PO_STATUSES, PO_EDITABLE_FIELDS } from "@/schema/db";
import { driveLister, drivePdfFetcher, driveWriter, folderIdOf, specAttachments } from "@/lib/production-docs";
import { skuFamily } from "@/lib/product-notes";
import { productionPackage } from "@/lib/production-package";
import { freezeOnOrder, buildPoLines, nextPoNumber, outstanding, poShared, poShipping, receiveAllChanges, splitShipping, type NewLineInput } from "@/lib/po";
import { syncLeadTimes } from "@/lib/po-sync";
import { createRecords, saveRecord, saveRecordEdits } from "@/lib/records";
import { readSuggestions } from "@/lib/po-suggest";
import { poSuggestions } from "@/schema/db";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { diffForm, todayIso } from "@/lib/forms";
import { logChanges } from "@/lib/changelog";
import { readSettings } from "@/lib/records";
import { getShipheroGql, getTrack17 } from "@/lib/services";
import { follow } from "@/lib/tracking";
import { trackingNumbersIn } from "@/lib/tracking-view";
import { eventsFor, readPoEvents } from "@/lib/po-timeline";
import { sendPoToShiphero, usLines } from "@/lib/shiphero-po";
import { addPoEvent, type PoStep } from "@/lib/po-timeline";
import { poEmailHtml, poEmailSubject, vendorEmails } from "@/lib/po-email";
import { signerFor } from "@/lib/cs/signature";
import { getPoMailer } from "@/lib/services";
import { syncShipheroPos } from "@/lib/jobs/shiphero-sync";
import { vendors, PO_EVENT_STEPS } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";

export interface ActionResult {
  ok: boolean;
  message: string;
}

export interface CreateResult extends ActionResult {
  /** PO numbers created or added to. */
  pos?: string[];
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Writes changes to one PO line, stamps Last Updated / Updated By, and records
 * the change in the Change Log. Returns a warning if only the log failed.
 */
async function saveLine(
  email: string,
  line: SheetRecord,
  changes: Record<string, CellValue>,
  expected: Record<string, CellValue>,
): Promise<string | null> {
  const db = getDb();
  const before = await db.updateFields(
    poLines,
    line,
    { ...changes, lastUpdated: todayIso(), updatedBy: email },
    expected,
  );
  try {
    await logChanges(db, email, poLines, String(line.values.lineId), before, changes);
    return null;
  } catch (e) {
    return `Saved, but the Change Log entry failed: ${errorMessage(e)}`;
  }
}

/**
 * Writes many PO lines in one go (one read to re-check the rows, one batched write, one Change Log
 * append), so whole-PO actions stay fast and under Google's write limits. Stamps Last Updated/By.
 */
async function saveLines(email: string, edits: { record: SheetRecord; changes: Record<string, CellValue> }[]): Promise<string | null> {
  if (!edits.length) return null;
  const today = todayIso();
  const { warning } = await saveRecordEdits(getDb(), email, poLines, edits.map((e) => ({ record: e.record, changes: { ...e.changes, lastUpdated: today, updatedBy: email } })), "PO");
  return warning;
}

/**
 * Shipping is one cost for the whole PO (Brent, 2026-12-11). Each line keeps its share (split by goods
 * subtotal) so landed cost per line still works. Returns the line edits that bring every share in line
 * with `total`; canceled lines get no share.
 */
function shippingShares(lines: SheetRecord[], total: number): { record: SheetRecord; changes: Record<string, CellValue> }[] {
  const live = lines.filter((l) => l.values.status !== "Canceled");
  const shares = splitShipping(total, live.map((l) => l.values));
  const want = new Map(live.map((l, i) => [l, shares[i]]));
  const edits: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  for (const l of lines) {
    const share = want.get(l) ?? 0;
    const now = typeof l.values.shippingCost === "number" ? l.values.shippingCost : 0;
    if (Math.abs(now - share) >= 0.005) edits.push({ record: l, changes: { shippingCost: share || null } });
  }
  return edits;
}

/** Re-splits the PO's current shipping total after its lines changed (quantities, costs, new lines). */
async function resplitShipping(email: string, poNumber: string): Promise<string | null> {
  const lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber);
  return saveLines(email, shippingShares(lines, poShipping(lines.map((l) => l.values))));
}

/** Saves the changed fields of one PO line. */
export async function updatePoLine(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };

  const record: SheetRecord = {
    rowNumber: Number(form.get("rowNumber")),
    values: { lineId: String(form.get("lineId")) },
  };
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form);
  if (diff.errors.length) return { ok: false, message: diff.errors.join(" ") };
  if (Object.keys(diff.changes).length === 0) return { ok: true, message: "No changes to save." };

  let warning: string | null;
  try {
    warning = await saveLine(user.email, record, diff.changes, diff.expected);
    const poNumber = String(form.get("poNumber") ?? "");
    if (poNumber) await syncLeadTimes(getDb(), user.email, { poNumber }).catch(() => 0);
    if (poNumber && ("usQty" in diff.changes || "nlQty" in diff.changes || "officeQty" in diff.changes || "unitCost" in diff.changes)) {
      warning = warning ?? (await resplitShipping(user.email, poNumber));
    }
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  refresh();
  if (warning) return { ok: false, message: warning };
  const n = Object.keys(diff.changes).length;
  return { ok: true, message: `Saved ${n} change${n === 1 ? "" : "s"} to ${record.values.lineId}.` };
}

/** Sets the status of every line on one PO. */
export async function setPoStatus(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };

  const poNumber = String(form.get("poNumber") ?? "");
  const status = String(form.get("status") ?? "");
  if (!(PO_STATUSES as readonly string[]).includes(status)) {
    return { ok: false, message: `Pick a status: ${PO_STATUSES.join(", ")}.` };
  }

  let lines: SheetRecord[];
  try {
    lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  const toChange = lines.filter((r) => r.values.status !== status);
  if (toChange.length === 0) return { ok: true, message: `Every line on PO ${poNumber} is already ${status}.` };

  const failed: string[] = [];
  const batch: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  const today = todayIso();
  for (const line of toChange) {
    // Turning Ordered freezes the order date, expected arrival, lead time and unit cost.
    batch.push({ record: line, changes: { status, ...(status === "Ordered" ? freezeOnOrder(line.values, today) : {}) } });
  }
  try {
    const warning = await saveLines(user.email, batch);
    if (warning) failed.push(warning);
  } catch (e) {
    failed.push(errorMessage(e));
  }
  refresh();
  if (failed.length) {
    return { ok: false, message: `PO ${poNumber}: ${toChange.length} lines processed. Problems: ${failed.join(" ")}` };
  }
  return { ok: true, message: `PO ${poNumber}: ${toChange.length} line${toChange.length === 1 ? "" : "s"} set to ${status}.` };
}

const RECEIVE_FIELDS = [
  ["usReceived", "usQty", "us"],
  ["nlReceived", "nlQty", "nl"],
  ["officeReceived", "officeQty", "of"],
] as const;

/**
 * Receiving a PO (Brent, 2026-12-11). The form sends, per line and warehouse, the units received
 * so far (`rcv_<lineId>_us|nl|of`). Lines whose units all arrived become Received; a partly
 * received line stays Ordered and only its remaining units count as incoming. Logged per line.
 */
export async function receivePo(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  let lines: SheetRecord[];
  try {
    lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  const today = todayIso();
  const problems: string[] = [];
  let saved = 0;
  let full = 0;
  let partial = 0;
  const batch: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  for (const line of lines) {
    const id = String(line.values.lineId);
    if (!form.has(`rcv_${id}_us`) && !form.has(`rcv_${id}_nl`) && !form.has(`rcv_${id}_of`)) continue;
    const changes: Record<string, CellValue> = {};
    const expected: Record<string, CellValue> = {};
    let bad = false;
    for (const [key, , suffix] of RECEIVE_FIELDS) {
      const raw = String(form.get(`rcv_${id}_${suffix}`) ?? "").trim();
      const next = raw === "" ? null : Number(raw);
      if (next !== null && (!Number.isFinite(next) || next < 0 || !Number.isInteger(next))) {
        problems.push(`${line.values.sku}: received counts must be whole numbers, 0 or more.`);
        bad = true;
        break;
      }
      const before = line.values[key] ?? null;
      if ((before === "" ? null : before) !== next) {
        changes[key] = next;
        expected[key] = before;
      }
    }
    if (bad || !Object.keys(changes).length) continue;
    const after = { ...line.values, ...changes };
    const left = outstanding(after).total;
    const got = ["usReceived", "nlReceived", "officeReceived"].some((k) => Number(after[k] ?? 0) > 0);
    if (got) {
      changes.receivedDate = today;
      if (!line.values.firstReceivedDate) changes.firstReceivedDate = today;
    }
    const status = String(line.values.status ?? "");
    if (got && left === 0 && status !== "Received" && status !== "Closed") {
      changes.status = "Received";
      expected.status = line.values.status;
      full++;
    } else if (left > 0 && (status === "Received" || status === "Draft" || status === "Quote Requested") && got) {
      // Partly received: open (Ordered), so its remaining units still count as incoming.
      changes.status = "Ordered";
      expected.status = line.values.status;
      Object.assign(changes, freezeOnOrder(line.values, today));
    }
    if (left > 0 && got) partial++;
    batch.push({ record: line, changes: changes });
      saved++;
  }
  try {
    const warning = await saveLines(user.email, batch);
    if (warning) problems.push(warning);
  } catch (e) {
    problems.push(errorMessage(e));
  }
  refresh();
  if (problems.length) return { ok: false, message: `${saved} line${saved === 1 ? "" : "s"} saved. Problems: ${problems.join(" ")}` };
  if (!saved) return { ok: true, message: "No changes to save." };
  const bits = [`Saved received counts on ${saved} line${saved === 1 ? "" : "s"}`];
  if (full) bits.push(`${full} fully received`);
  if (partial) bits.push(`${partial} partly received (still open; only the remaining units count as incoming)`);
  return { ok: true, message: bits.join(", ") + "." };
}

/**
 * Closes a PO: every line becomes Closed and drops out of all inventory math, even with units
 * missing. A line closed short gets a dated note with what never arrived. Logged per line.
 */
export async function closePo(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  if (form.get("confirm") !== "yes") return { ok: false, message: "Tick the box to confirm closing this PO." };
  let lines: SheetRecord[];
  try {
    lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber && r.values.status !== "Closed" && r.values.status !== "Canceled");
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  if (!lines.length) return { ok: true, message: `PO ${poNumber} is already closed.` };
  const today = todayIso();
  const problems: string[] = [];
  let short = 0;
  const batch: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  for (const line of lines) {
    const changes: Record<string, CellValue> = { status: "Closed" };
    const expected: Record<string, CellValue> = { status: line.values.status };
    const left = outstanding(line.values);
    // Only lines that were ordered (not a Draft that never went out) are "short".
    if (left.total > 0 && line.values.status === "Ordered") {
      const parts = [left.us ? `${left.us} US` : "", left.nl ? `${left.nl} NL` : "", left.office ? `${left.office} office` : ""].filter(Boolean).join(", ");
      const prev = String(line.values.notes ?? "").trim();
      changes.notes = `${prev ? `${prev}\n` : ""}${today}: closed with ${left.total} unit${left.total === 1 ? "" : "s"} not received (${parts}).`;
      expected.notes = line.values.notes ?? null;
      short++;
    }
    batch.push({ record: line, changes: changes });
  }
  try {
    const warning = await saveLines(user.email, batch);
    if (warning) problems.push(warning);
  } catch (e) {
    problems.push(errorMessage(e));
  }
  refresh();
  if (problems.length) return { ok: false, message: `Problems closing PO ${poNumber}: ${problems.join(" ")}` };
  return {
    ok: true,
    message: `PO ${poNumber} closed (${lines.length} line${lines.length === 1 ? "" : "s"}).${short ? ` ${short} closed short; the missing units are noted on the line and no longer count as incoming.` : ""}`,
  };
}

/**
 * Creates Draft PO lines from a form of quantities (the Reorder screen and New PO).
 * Fields per SKU: `us_<sku>`, `nl_<sku>`, `of_<sku>`; with `useSelection`, only SKUs
 * with `sel_<sku>` checked. Lines are grouped into one new PO per vendor, or added
 * to `po` when given.
 */
export async function createPoLinesAction(_prev: CreateResult | null, form: FormData): Promise<CreateResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };

  const useSelection = form.get("useSelection") === "1";
  const fixedVendor = String(form.get("vendor") ?? "").trim();
  const targetPo = String(form.get("po") ?? "").trim();
  const qty = (k: string) => {
    const n = Number(String(form.get(k) ?? "").trim() || 0);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
  };
  const skus = new Set<string>();
  for (const k of form.keys()) {
    const m = k.match(/^(us|nl|of)_(.+)$/);
    if (m) skus.add(m[2]);
  }
  const items = [...skus]
    .filter((sku) => !useSelection || form.get(`sel_${sku}`) === "on")
    .map((sku) => ({ sku, usQty: qty(`us_${sku}`), nlQty: qty(`nl_${sku}`), officeQty: qty(`of_${sku}`) }))
    .filter((i) => i.usQty + i.nlQty + i.officeQty > 0);
  if (items.length === 0) return { ok: false, message: "Enter a quantity for at least one SKU." };

  const created: { po: string; vendor: string; lines: number }[] = [];
  try {
    const db = getDb();
    const [prods, lines] = await Promise.all([db.readTable(products), db.readTable(poLines)]);
    const productValues = prods.map((p) => p.values);
    const vendorOf = (sku: string) =>
      fixedVendor || String(productValues.find((p) => p.sku === sku)?.primaryVendor ?? "");

    // Every PO line needs case info (Brent, 2026-12-11): the case label and warehouse receiving depend on it.
    const noCase = items.filter((i) => !(Number(productValues.find((p) => p.sku === i.sku)?.caseQty) > 0)).map((i) => i.sku);
    if (noCase.length) return { ok: false, message: `Add Case Qty on the product page first: ${noCase.join(", ")}. The case barcode fills in from it.` };
    const groups = new Map<string, NewLineInput[]>();
    for (const i of items) {
      const v = vendorOf(i.sku);
      if (!v) return { ok: false, message: `SKU ${i.sku} has no primary vendor. Set one on its product page first.` };
      groups.set(v, [...(groups.get(v) ?? []), i]);
    }
    if (targetPo) {
      if (groups.size > 1) return { ok: false, message: "Lines added to an existing PO must all be from one vendor." };
      const existingVendor = lines.find((l) => l.values.poNumber === targetPo)?.values.vendor;
      if (existingVendor && existingVendor !== [...groups.keys()][0]) {
        return { ok: false, message: `PO ${targetPo} is for ${existingVendor}.` };
      }
    }

    const existingIds = new Set(lines.map((l) => String(l.values.lineId)));
    const poNumbers = lines.map((l) => l.values.poNumber);
    const today = todayIso();
    const rows: Record<string, CellValue>[] = [];
    for (const [vendor, groupItems] of groups) {
      const poNumber = targetPo || nextPoNumber(poNumbers);
      poNumbers.push(poNumber);
      const shippingMethod = targetPo ? poShared(lines.filter((r) => r.values.poNumber === targetPo).map((r) => r.values), "shippingMethod").value || null : null;
      const built = buildPoLines({ poNumber, vendor, items: groupItems, products: productValues, existingLineIds: existingIds, today, email: user.email, shippingMethod });
      rows.push(...built);
      created.push({ po: poNumber, vendor, lines: built.length });
    }
    await createRecords(db, user.email, poLines, rows);
    // New lines start with their products' shipping estimates; then the PO total is split by subtotal.
    for (const c of created) await resplitShipping(user.email, c.po).catch(() => null);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  refresh();
  return {
    ok: true,
    message: created.map((c) => `PO ${c.po} (${c.vendor}): ${c.lines} line${c.lines === 1 ? "" : "s"}`).join(" · "),
    pos: created.map((c) => c.po),
  };
}

/**
 * "Receive all and close" (Brent, 2026-12-11): every ordered unit on the PO is marked received
 * today and every open line is closed. Needs the confirm box. Logged per line.
 */
export async function receiveAllAndClose(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  let lines: SheetRecord[];
  try {
    lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber && r.values.status !== "Closed" && r.values.status !== "Canceled");
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  if (!lines.length) return { ok: true, message: `PO ${poNumber} is already closed.` };
  const today = todayIso();
  const problems: string[] = [];
  const batch: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  for (const line of lines) {
    const rcv = receiveAllChanges(line.values);
    const changes: Record<string, CellValue> = { ...rcv, status: "Closed", ...(Object.keys(rcv).length ? { receivedDate: today, ...(line.values.firstReceivedDate ? {} : { firstReceivedDate: today }) } : {}) };
    const expected: Record<string, CellValue> = { status: line.values.status };
    for (const k of Object.keys(rcv)) expected[k] = line.values[k] ?? null;
    batch.push({ record: line, changes: changes });
  }
  try {
    const warning = await saveLines(user.email, batch);
    if (warning) problems.push(warning);
  } catch (e) {
    problems.push(errorMessage(e));
  }
  refresh();
  if (problems.length) return { ok: false, message: `Problems on PO ${poNumber}: ${problems.join(" ")}` };
  return { ok: true, message: `PO ${poNumber}: everything received and closed (${lines.length} line${lines.length === 1 ? "" : "s"}).` };
}

/**
 * PO-level fields (Brent, 2026-12-11): shipping method and expected arrival override are shared by the
 * whole PO, so they're set here for every line at once. Logged per line.
 */
export async function setPoDetails(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  const method = String(form.get("shippingMethod") ?? "").trim() || null;
  const override = String(form.get("expectedOverride") ?? "").trim() || null;
  if (override && !/^\d{4}-\d{2}-\d{2}$/.test(override)) return { ok: false, message: "Expected arrival must be a date." };
  const shipRaw = String(form.get("shippingTotal") ?? "").trim();
  const shipTotal = shipRaw === "" ? 0 : Number(shipRaw);
  if (!Number.isFinite(shipTotal) || shipTotal < 0) return { ok: false, message: "Shipping must be a number (0 or more)." };
  const shipGiven = form.has("shippingTotal");
  let lines: SheetRecord[];
  try {
    lines = (await getDb().readTable(poLines)).filter((r) => r.values.poNumber === poNumber);
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  const norm = (v: CellValue | undefined) => (v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim());
  const problems: string[] = [];
  let changed = 0;
  const batch: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  for (const line of lines) {
    const changes: Record<string, CellValue> = {};
    const expected: Record<string, CellValue> = {};
    if (norm(line.values.shippingMethod) !== method) {
      changes.shippingMethod = method;
      expected.shippingMethod = line.values.shippingMethod ?? null;
    }
    if (norm(line.values.expectedOverride) !== override) {
      changes.expectedOverride = override;
      expected.expectedOverride = line.values.expectedOverride ?? null;
    }
    if (!Object.keys(changes).length) continue;
    batch.push({ record: line, changes: changes });
      changed++;
  }
  if (shipGiven) {
    for (const e of shippingShares(lines, shipTotal)) {
      const same = batch.find((b) => b.record === e.record);
      if (same) Object.assign(same.changes, e.changes);
      else {
        batch.push(e);
        changed++;
      }
    }
  }
  try {
    const warning = await saveLines(user.email, batch);
    if (warning) problems.push(warning);
  } catch (e) {
    problems.push(errorMessage(e));
  }
  await syncLeadTimes(getDb(), user.email, { poNumber }).catch(() => 0);
  refresh();
  if (problems.length) return { ok: false, message: `Problems: ${problems.join(" ")}` };
  return { ok: true, message: changed ? `Saved for the whole PO (${changed} line${changed === 1 ? "" : "s"}).` : "No changes to save." };
}

/**
 * Sends the PO's US warehouse lines to ShipHero as a purchase order (roadmap 20). Creates the PO
 * only: no product or vendor data is written there (Brent, 2026-12-11). Needs the confirm box, and
 * refuses a PO that was already sent. The ShipHero PO id is saved on each line sent.
 */
export async function sendToShiphero(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const db = getDb();
  let lines: SheetRecord[];
  let weightBySku: Map<string, number | null>;
  let warehouseSetting: string;
  try {
    const [all, prods, settings] = await Promise.all([db.readTable(poLines), db.readTable(products), readSettings(db)]);
    lines = all.filter((r) => r.values.poNumber === poNumber);
    weightBySku = new Map(prods.map((p) => [String(p.values.sku), typeof p.values.weightLbs === "number" ? p.values.weightLbs : null]));
    warehouseSetting = settings.values["shiphero.warehouse"] ?? "";
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  const already = lines.map((l) => String(l.values.shipheroPo ?? "")).find(Boolean);
  if (already) return { ok: false, message: `PO ${poNumber} is already in ShipHero (${already}). Change it there.` };
  const sending = new Set(usLines(lines.map((l) => l.values)).map((v) => String(v.lineId)));
  let made;
  try {
    made = await sendPoToShiphero(poNumber, lines.map((l) => l.values), { warehouseSetting, weightBySku }, getShipheroGql());
  } catch (e) {
    return { ok: false, message: `ShipHero didn't take PO ${poNumber}: ${errorMessage(e)}` };
  }
  let warning: string | null = null;
  try {
    warning = await saveLines(user.email, lines.filter((l) => sending.has(String(l.values.lineId))).map((record) => ({ record, changes: { shipheroPo: made.id } })));
  } catch (e) {
    warning = `It's in ShipHero, but saving that here failed (${errorMessage(e)}). Don't send it again.`;
  }
  refresh();
  const vendorNote = made.vendorMatched ? "" : " No ShipHero vendor matched the PO's vendor, so it was left blank there.";
  return { ok: !warning, message: `PO ${made.poNumber} is in ShipHero (${made.warehouse}): ${made.lines} SKU${made.lines === 1 ? "" : "s"}, ${made.units.toLocaleString("en-US")} units.${vendorNote}${warning ? ` ${warning}` : ""}` };
}

/** Adds a step to the PO timeline: sent, confirmed, deposit/balance paid (amount, fees), ready, shipped (tracking), received, or a note. */
export async function addPoEventAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  const step = String(form.get("step") ?? "") as PoStep;
  if (!PO_EVENT_STEPS.includes(step)) return { ok: false, message: "Pick a step." };
  const date = String(form.get("date") ?? "").trim() || todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "The date should look like 2026-12-11." };
  const numOrNull = (k: string) => {
    const raw = String(form.get(k) ?? "").replace(/[$,\s]/g, "");
    if (!raw) return null;
    const v = Number(raw);
    return Number.isFinite(v) && v >= 0 ? v : NaN;
  };
  const amount = numOrNull("amount");
  const fees = numOrNull("fees");
  if (Number.isNaN(amount) || Number.isNaN(fees)) return { ok: false, message: "Amount and fees must be numbers." };
  const paid = step === "Deposit paid" || step === "Balance paid";
  if (paid && amount == null) return { ok: false, message: "Enter the amount paid." };
  const note = String(form.get("note") ?? "").trim().slice(0, 2000);
  if (step === "Note" && !note) return { ok: false, message: "Write the note." };
  const tracking = String(form.get("tracking") ?? "").trim().slice(0, 200);
  try {
    await addPoEvent(getDb(), {
      poNumber,
      step,
      date,
      amount: paid ? amount : null,
      currency: paid ? String(form.get("currency") ?? "USD").trim().toUpperCase().slice(0, 3) || "USD" : "",
      fees: paid ? fees : null,
      tracking,
      note,
      by: user.name ?? user.email,
    });
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
  const trackNote = await followPoTracking(poNumber, tracking);
  refresh();
  return { ok: true, message: `${step} added to PO ${poNumber}.${trackNote}` };
}

/** Starts following a PO's new tracking numbers with 17TRACK, when it's connected. Never fails the save. */
async function followPoTracking(poNumber: string, tracking: string): Promise<string> {
  const numbers = trackingNumbersIn(tracking);
  if (!numbers.length) return "";
  try {
    const client = await getTrack17();
    if (!client) return "";
    const views = Object.values(await follow(getDb(), client, numbers.map((number) => ({ number, kind: "PO" as const, ref: poNumber }))));
    return views.length ? ` Tracking: ${views.map((v) => v.words).join(", ")}.` : "";
  } catch (e) {
    return ` (Live tracking didn't start: ${errorMessage(e).slice(0, 120)})`;
  }
}

/** "Follow with 17TRACK" / "Refresh tracking" on the PO timeline: every tracking number on the PO. */
export async function trackPoAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  try {
    const client = await getTrack17();
    if (!client) return { ok: false, message: "17TRACK isn't connected yet. An admin pastes its API key in Settings → Connections." };
    const numbers = [...new Set(eventsFor(await readPoEvents(getDb()), poNumber).flatMap((e) => trackingNumbersIn(e.tracking)))];
    if (!numbers.length) return { ok: false, message: "This PO has no tracking number yet. Add a Shipped step with one." };
    const views = Object.values(await follow(getDb(), client, numbers.map((number) => ({ number, kind: "PO" as const, ref: poNumber }))));
    refresh();
    return { ok: true, message: views.map((v) => `${v.number}: ${v.words}`).join(" · ") || "Asked 17TRACK; check back in a few minutes." };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}

/**
 * Emails the PO to the vendor from the app's mailbox, signed by the person sending, with the reply-back
 * checklist (roadmap 23). Needs the confirm box. Adds "Sent" to the timeline.
 */
export async function emailPoAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  if (form.get("confirm") !== "yes") return { ok: false, message: "Confirm first." };
  const po = getPoMailer();
  if (!po.mailer) return { ok: false, message: po.reason };
  const db = getDb();
  try {
    const [all, vendorRows, { values: settings }, signer] = await Promise.all([db.readTable(poLines), db.readTable(vendors), readSettings(db), signerFor(db, user.email)]);
    const lines = all.filter((l) => l.values.poNumber === poNumber && l.values.status !== "Canceled").map((l) => l.values);
    if (!lines.length) return { ok: false, message: `No lines on PO ${poNumber}.` };
    const vendorName = String(lines[0].vendor ?? "");
    const vendor = vendorRows.find((v) => v.values.name === vendorName)?.values ?? {};
    const to = vendorEmails(vendor);
    if (!to.length) return { ok: false, message: `${vendorName || "This vendor"} has no email address. Add one on the vendor's page first.` };
    const cc = settings["company.email"] && !to.includes(settings["company.email"]) ? [settings["company.email"]] : [];
    const senderName = signer.name ?? user.name ?? user.email;
    // Each SKU family's production spec PDF goes with the PO (Settings → Products folder). Best effort.
    const root = folderIdOf(settings["products.docsFolder"] ?? "");
    const specs = root ? await specAttachments(root, lines.map((l) => skuFamily(String(l.sku ?? ""))), driveLister(), drivePdfFetcher(), { save: { writer: driveWriter(), poNumber }, log: (await db.readTable(changeLog).catch(() => [])).map((r) => r.values) }) : { attachments: [], missing: [], saved: [], stale: [], unpublished: [], drafts: [], byFamily: [] };
    // One production package per family: the production specifications PDF plus printable barcodes and case
    // labels for the SKUs on this PO. If a zip can't be made, the plain PDFs go instead.
    let attachments: { filename: string; mimeType: string; content: Buffer }[] = specs.attachments;
    let barcodeNote = "";
    try {
      const productRows = (await db.readTable(products)).map((r) => r.values);
      const skus = new Set(lines.map((l) => String(l.sku ?? "")));
      const onPo = productRows.filter((p) => skus.has(String(p.sku ?? "")));
      const zips = [];
      const skipped: string[] = [];
      for (const fam of [...new Set(lines.map((l) => skuFamily(String(l.sku ?? ""))))]) {
        const spec = specs.byFamily.find((b) => b.family === fam) ?? null;
        const pkg = await productionPackage(fam, spec, onPo.filter((p) => skuFamily(String(p.sku ?? "")) === fam));
        skipped.push(...pkg.skipped);
        zips.push({ filename: pkg.filename, mimeType: "application/zip", content: pkg.content });
      }
      attachments = zips;
      if (skipped.length) barcodeNote = ` No barcode for ${skipped.join("; ")}.`;
    } catch {
      /* keep the PDFs */
    }
    await po.mailer.send({
      to,
      cc,
      subject: poEmailSubject(poNumber, settings["company.name"]),
      html: poEmailHtml({ poNumber, lines, vendor, settings, senderName, senderTitle: signer.title ?? undefined }),
      fromName: senderName,
      attachments,
    });
    const specNote = attachments.length ? ` Attached: ${attachments.map((a) => a.filename).join(", ")}.` : "";
    const missNote = specs.missing.length ? ` No production specifications found for ${specs.missing.join(", ")}.` : "";
    const savedNote = specs.saved.length ? ` Copies kept in 01 Specs/Sent.` : "";
    const staleNote = specs.stale.length ? ` Check: the production specifications may be out of date for ${specs.stale.join(", ")}.` : "";
    const unpubNote = specs.unpublished.length ? ` Not published yet, so the live deck was sent: ${specs.unpublished.join(", ")}.` : "";
    const draftNote = specs.drafts.length ? ` Unpublished deck changes not sent: ${specs.drafts.join(", ")}.` : "";
    await addPoEvent(db, { poNumber, step: "Sent", date: todayIso(), amount: null, currency: "", fees: null, tracking: "", note: `Emailed from ${po.address} to ${to.join(", ")}.${specNote}`, by: user.name ?? user.email });
    refresh();
    return { ok: true, message: `PO ${poNumber} emailed to ${to.join(", ")}${cc.length ? ` (cc ${cc.join(", ")})` : ""}.${specNote}${missNote}${savedNote}${staleNote}${unpubNote}${draftNote}${barcodeNote} Sent from ${po.address}.` };
  } catch (e) {
    return { ok: false, message: `Couldn't email PO ${poNumber}: ${errorMessage(e)}` };
  }
}

/** "Check ShipHero now": reads this PO back from ShipHero (read only) and records units received and tracking. */
export async function syncShipheroAction(_prev: ActionResult | null, form: FormData): Promise<ActionResult> {
  const user = await getCurrentUser("po.edit");
  if (!user) return { ok: false, message: "Your role doesn't allow this change. Ask an Avant HQ admin." };
  const poNumber = String(form.get("poNumber") ?? "");
  try {
    const summary = await syncShipheroPos(getDb(), getShipheroGql(), { by: user.email, today: todayIso(), poNumber });
    refresh();
    return { ok: true, message: summary };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}


/**
 * A PO update Claude read from a vendor email (lib/po-suggest): Apply adds it to the PO timeline,
 * Dismiss drops it. Either way it's marked with who decided and when.
 */
export async function decidePoSuggestion(form: FormData): Promise<void> {
  const user = await getCurrentUser("po.edit");
  if (!user) return;
  const id = String(form.get("id") ?? "");
  const apply = form.get("decision") === "apply";
  const db = getDb();
  const s = (await readSuggestions(db)).find((x) => x.id === id);
  if (!s?.record || s.status !== "New") return;
  const who = user.name ?? user.email;
  if (apply) {
    await addPoEvent(db, {
      poNumber: s.poNumber,
      step: s.step,
      date: s.date || todayIso(),
      amount: s.amount,
      currency: s.currency,
      fees: null,
      tracking: s.tracking,
      note: [s.note, `From ${s.vendor}'s email "${s.subject}"`].filter(Boolean).join(" · ").slice(0, 2000),
      by: who,
    });
    if (s.tracking) await followPoTracking(s.poNumber, s.tracking);
  }
  await saveRecord(db, user.email, poSuggestions, s.record, { status: apply ? "Applied" : "Dismissed", decidedBy: who, decidedAt: new Date().toISOString() }, { status: "New" });
  refresh();
}
