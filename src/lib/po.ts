/**
 * PO line math. Totals are computed here from their inputs and never stored,
 * so they can't drift (the old sheet kept them as formulas that broke when
 * columns moved).
 */
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

export interface PoLineTotals {
  orderQty: number;
  subtotal: number;
  landed: number;
  /** The override when one is set, else Date Created + lead time. */
  expectedArrival: string | null;
  /** Date Created + lead time, whatever the override says. */
  calculatedArrival: string | null;
  /** True when a manual override sets the expected arrival. */
  overridden: boolean;
  /** Days from Date Created to the expected arrival (the lead time this PO is really on). */
  effectiveLeadDays: number | null;
}

function num(v: CellValue | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** Rounds money to cents so sums compare cleanly. */
export function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Adds days to a "YYYY-MM-DD" date. Returns null if the date isn't in that form. */
export function addDays(isoDate: string, days: number): string | null {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return d.toISOString().slice(0, 10);
}

export function lineTotals(v: Values): PoLineTotals {
  const orderQty = num(v.usQty) + num(v.nlQty) + num(v.officeQty);
  const subtotal = cents(orderQty * num(v.unitCost));
  const landed = cents(subtotal + num(v.shippingCost));
  const lead = v.leadTimeDays;
  // Once ordered, the clock starts on the order date with the lead time frozen then.
  const start = typeof v.orderedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.orderedDate) ? v.orderedDate : v.dateCreated;
  const frozenLead = typeof v.leadTimeAtOrder === "number" ? v.leadTimeAtOrder : lead;
  const calculatedArrival = typeof start === "string" && typeof frozenLead === "number" ? addDays(start, frozenLead) : null;
  const override = typeof v.expectedOverride === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.expectedOverride) ? v.expectedOverride : null;
  const expectedArrival = override ?? calculatedArrival;
  const effectiveLeadDays = expectedArrival && typeof start === "string" ? daysBetween(start, expectedArrival) : null;
  return { orderQty, subtotal, landed, expectedArrival, calculatedArrival, overridden: !!override, effectiveLeadDays };
}

/**
 * Splits one PO-level shipping cost across its lines by goods subtotal (Brent, 2026-12-11: shipping is
 * per PO, not per line). Lines with no subtotal get nothing unless every line has none; then units,
 * then an even split. Cents add up exactly: the rounding remainder goes to the biggest line.
 * A weighted split (by weight or volume) may come later.
 */
export function splitShipping(total: number, lines: Values[]): number[] {
  if (!lines.length) return [];
  const tc = Math.round(Math.max(0, total) * 100);
  const subs = lines.map((v) => lineTotals(v).subtotal);
  const units = lines.map((v) => lineTotals(v).orderQty);
  const basis = subs.some((x) => x > 0) ? subs : units.some((x) => x > 0) ? units : lines.map(() => 1);
  const sum = basis.reduce((a, b) => a + b, 0);
  const shares = basis.map((b) => Math.floor((tc * b) / sum));
  shares[basis.indexOf(Math.max(...basis))] += tc - shares.reduce((a, b) => a + b, 0);
  return shares.map((c) => c / 100);
}

/** The PO's shipping cost: the sum of its lines' shares. */
export function poShipping(lines: Values[]): number {
  return cents(lines.reduce((s, v) => s + num(v.shippingCost), 0));
}

/** Whole days from one "YYYY-MM-DD" date to another (null if either isn't a date). */
export function daysBetween(from: string, to: string): number | null {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Number.isNaN(a) || Number.isNaN(b) ? null : Math.round((b - a) / 86_400_000);
}

/** "2027-01-20 (override, 52-day lead time)" or "2027-01-10 (45-day lead time)". */
export function expectedLabel(t: PoLineTotals): string {
  if (!t.expectedArrival) return "—";
  const lead = t.effectiveLeadDays === null ? "" : `${t.effectiveLeadDays}-day lead time`;
  return `${t.expectedArrival}${t.overridden ? ` (override${lead ? `, ${lead}` : ""})` : lead ? ` (${lead})` : ""}`;
}

/** Units still to come on a line, per warehouse: ordered minus received, never below 0. */
export function outstanding(v: Values): { us: number; nl: number; office: number; total: number } {
  const us = Math.max(0, num(v.usQty) - num(v.usReceived));
  const nl = Math.max(0, num(v.nlQty) - num(v.nlReceived));
  const office = Math.max(0, num(v.officeQty) - num(v.officeReceived));
  return { us, nl, office, total: us + nl + office };
}

/** Units received so far on a line (all warehouses). */
export function receivedQty(v: Values): number {
  return num(v.usReceived) + num(v.nlReceived) + num(v.officeReceived);
}

/** "partial" when some units arrived but not all; "full" when everything arrived. */
export function receiveState(v: Values): "none" | "partial" | "full" {
  const got = receivedQty(v);
  if (got <= 0) return "none";
  return outstanding(v).total > 0 ? "partial" : "full";
}

export function sumTotals(lines: Values[]): { orderQty: number; subtotal: number; landed: number } {
  return lines.map(lineTotals).reduce(
    (s, t) => ({ orderQty: s.orderQty + t.orderQty, subtotal: cents(s.subtotal + t.subtotal), landed: cents(s.landed + t.landed) }),
    { orderQty: 0, subtotal: 0, landed: 0 },
  );
}

export function fmtMoney(v: unknown): string {
  return typeof v === "number" ? v.toLocaleString("en-US", { style: "currency", currency: "USD" }) : String(v ?? "");
}

export function fmtNum(v: unknown): string {
  return typeof v === "number" ? v.toLocaleString("en-US") : String(v ?? "");
}

/** Next PO number: one more than the highest numeric PO # so far (old ones like "88-OLD" are skipped). */
export function nextPoNumber(existing: CellValue[]): string {
  const nums = existing.map((v) => Number(v)).filter((x) => Number.isInteger(x) && x > 0);
  return String((nums.length ? Math.max(...nums) : 0) + 1);
}

export interface NewLineInput {
  sku: string;
  usQty: number;
  nlQty: number;
  officeQty: number;
}

/**
 * Builds Draft PO lines from products. Copies the product's current name,
 * barcodes, case qty, unit cost, lead time and estimated shipping per unit.
 */
export function buildPoLines(opts: {
  poNumber: string;
  vendor: string;
  items: NewLineInput[];
  products: Record<string, CellValue>[];
  existingLineIds: Set<string>;
  today: string;
  email: string;
  /** The PO's shipping method, when adding lines to a PO that has one. */
  shippingMethod?: string | null;
}): Record<string, CellValue>[] {
  const bySku = new Map(opts.products.map((p) => [String(p.sku), p]));
  return opts.items
    .filter((i) => i.usQty + i.nlQty + i.officeQty > 0)
    .map((i) => {
      const p = bySku.get(i.sku);
      if (!p) throw new Error(`SKU ${i.sku} isn't in Products.`);
      let lineId = `${opts.poNumber}-${i.sku}`;
      for (let k = 2; opts.existingLineIds.has(lineId); k++) lineId = `${opts.poNumber}-${i.sku}-${k}`;
      opts.existingLineIds.add(lineId);
      const qty = i.usQty + i.nlQty + i.officeQty;
      const shipEach = typeof p.shippingCostEstimate === "number" ? p.shippingCostEstimate : null;
      return {
        lineId,
        poNumber: opts.poNumber,
        sku: i.sku,
        status: "Draft",
        vendor: opts.vendor,
        productName: p.name ?? null,
        unitBarcode: p.unitBarcode ?? null,
        caseQty: p.caseQty ?? null,
        caseIdBarcode: p.caseIdBarcode || caseBarcodeFor(i.sku, p.caseQty) || null,
        usQty: i.usQty || null,
        nlQty: i.nlQty || null,
        officeQty: i.officeQty || null,
        unitCost: p.unitCost ?? null,
        shippingCost: shipEach === null ? null : cents(shipEach * qty),
        leadTimeDays: p.leadTimeDays ?? null,
        shippingMethod: opts.shippingMethod ?? null,
        dateCreated: opts.today,
        lastUpdated: opts.today,
        updatedBy: opts.email,
        notes: null,
      };
    });
}

/**
 * The vendor block on a printed PO: name, "Attn:", one "email | phone" line,
 * then the address. Vendor addresses were often pasted with the company name,
 * contact, email and phone already in them, so lines that only repeat what's
 * shown above are dropped.
 */
export function supplierLines(v: Values): { name: string; lines: string[] } {
  // Kept short (Brent, 2026-12-11): name, Attn, email, street address. No phone, nothing in parentheses.
  const name = String(v.name ?? "").trim();
  const contact = String(v.contactName ?? "").trim();
  const email = String(v.email ?? "").trim();
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const lines: string[] = [];
  if (contact) lines.push(`Attn: ${contact}`);
  if (email) lines.push(email);
  let address = String(v.addressEnglish ?? "");
  // Parenthetical notes, even across lines ("(Alibaba Reg: …)").
  for (let prev = ""; prev !== address; ) {
    prev = address;
    address = address.replace(/\([^()]*\)/g, "");
  }
  address = address.replace(/[()]/g, "");
  for (const raw of address.split(/\r?\n/)) {
    let line = raw
      .replace(email ? new RegExp(esc(email), "ig") : /$^/, "")
      .replace(/(?:tel|phone|mob(?:ile)?)\s*[:.]?\s*/gi, "")
      .replace(/\+?\d[\d\s().-]{7,}\d/g, (m) => (m.replace(/\D/g, "").length >= 9 ? "" : m))
      .trim();
    // "ATTN: Jason Lai, Room 501…" repeats the contact: keep only the address part.
    const attn = line.match(/^attn\s*:?\s*(.*)$/i);
    if (attn) {
      const rest = attn[1];
      const who = contact.split(/\s+-\s+/)[0];
      line = who && norm(rest).startsWith(norm(who)) ? rest.slice(rest.toLowerCase().indexOf(who.toLowerCase()) + who.length).replace(/^[\s,;:-]+/, "") : rest;
    }
    line = line.replace(/^[\s,;|]+|[\s,;|]+$/g, "");
    if (!line || (name && norm(line) === norm(name))) continue;
    lines.push(line);
  }
  return { name, lines };
}

/** Lines still being planned: they follow their product's lead time. Ordered lines are frozen. */
const OPEN = new Set(["Draft", "Quote Requested"]);

/**
 * Open PO lines whose lead time no longer matches their product's Lead Time (days). A PO line's
 * lead time always comes from the product (Brent, 2026-12-11); closed and canceled lines keep theirs.
 */
export function leadTimeFixes<L extends { values: Record<string, CellValue> }>(lines: L[], products: Record<string, CellValue>[]): { line: L; lead: number | null }[] {
  const lead = new Map(products.map((p) => [String(p.sku), typeof p.leadTimeDays === "number" ? p.leadTimeDays : null]));
  const out: { line: L; lead: number | null }[] = [];
  for (const line of lines) {
    const sku = String(line.values.sku ?? "");
    if (!OPEN.has(String(line.values.status ?? "")) || !lead.has(sku)) continue;
    const want = lead.get(sku) ?? null;
    const have = typeof line.values.leadTimeDays === "number" ? line.values.leadTimeDays : null;
    if (want !== have) out.push({ line, lead: want });
  }
  return out;
}

/** A PO-level field (shipping method, expected arrival override): the value its lines share, or `mixed` when they disagree (old data). */
export function poShared(lines: Record<string, CellValue>[], key: string): { value: string; mixed: boolean } {
  const set = [...new Set(lines.map((l) => String(l[key] ?? "").trim()))];
  const named = set.filter(Boolean);
  return { value: named.length === 1 ? named[0] : "", mixed: set.length > 1 };
}

/** Changes that mark every ordered unit of a line as received. */
export function receiveAllChanges(v: Record<string, CellValue>): Record<string, CellValue> {
  const n = (x: CellValue | undefined) => (typeof x === "number" && Number.isFinite(x) ? x : 0);
  const out: Record<string, CellValue> = {};
  for (const [rcv, qty] of [["usReceived", "usQty"], ["nlReceived", "nlQty"], ["officeReceived", "officeQty"]] as const) {
    const want = n(v[qty]) > 0 ? Math.max(n(v[qty]), n(v[rcv])) : v[rcv] == null || v[rcv] === "" ? null : n(v[rcv]);
    if ((v[rcv] ?? null) !== want && !(want === null && v[rcv] === "")) out[rcv] = want;
  }
  return out;
}

/**
 * What a line freezes when it turns Ordered (Brent, 2026-12-11): the order date, the expected arrival
 * then, its lead time and unit cost. Empty when already frozen, so re-ordering never overwrites it.
 */
export function freezeOnOrder(v: Values, today: string): Record<string, CellValue> {
  if (typeof v.orderedDate === "string" && v.orderedDate) return {};
  const lead = typeof v.leadTimeDays === "number" ? v.leadTimeDays : null;
  const at = lineTotals({ ...v, orderedDate: today, leadTimeAtOrder: lead });
  return {
    orderedDate: today,
    expectedAtOrder: at.expectedArrival,
    leadTimeAtOrder: lead,
    unitCostAtOrder: typeof v.unitCost === "number" ? v.unitCost : null,
  };
}

/** Actual lead time of a received line: order date to first delivery, and how late vs. expected at order. */
export function actualLead(v: Values): { days: number; lateBy: number | null } | null {
  const from = typeof v.orderedDate === "string" && v.orderedDate ? v.orderedDate : null;
  const to = typeof v.firstReceivedDate === "string" && v.firstReceivedDate ? v.firstReceivedDate : null;
  if (!from || !to) return null;
  const days = daysBetween(from, to);
  if (days === null) return null;
  const exp = typeof v.expectedAtOrder === "string" && v.expectedAtOrder ? daysBetween(v.expectedAtOrder, to) : null;
  return { days, lateBy: exp };
}

/** The case barcode the old Product Master made: "C-<SKU>-<case qty>" (e.g. C-1001-25). "" without a case qty. */
export function caseBarcodeFor(sku: string, caseQty: CellValue | undefined): string {
  const q = Number(caseQty);
  return sku && Number.isFinite(q) && q > 0 ? `C-${sku}-${q}` : "";
}
