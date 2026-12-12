/**
 * Vendor replies, the third lane of the inbox pass (Brent, 2026-12-11). The pass already splits
 * Brent's mailbox into customer service (desk tickets) and everything else (My Gmail). Mail from a
 * vendor (their email address, or their own domain) that has open POs is also read by Claude, which
 * proposes PO timeline steps. Nothing is written to the PO until someone presses Apply.
 */
import { OPEN_PO_STATUSES, PO_EVENT_STEPS, poEvents, poLines, poSuggestions, vendors } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import type { AskJson } from "./cs/claude";
import type { ThreadMessage } from "./cs/gmail";
import { vendorEmails } from "./po-email";
import { eventsFor, milestoneDates, toEvent, type PoStep } from "./po-timeline";

type Values = Record<string, CellValue>;

export interface PoSuggestion {
  id: string;
  poNumber: string;
  step: PoStep;
  date: string;
  amount: number | null;
  currency: string;
  tracking: string;
  note: string;
  vendor: string;
  from: string;
  subject: string;
  threadId: string;
  messageId: string;
  status: "New" | "Applied" | "Dismissed";
  createdAt: string;
  record?: SheetRecord;
}

/** Shared mail domains: there only an exact address matches a vendor. */
const SHARED_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "yahoo.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com",
  "qq.com", "163.com", "126.com", "yeah.net", "sina.com", "sohu.com", "aliyun.com", "foxmail.com", "139.com",
]);

export const emailOf = (s: string) => (s.match(/<([^>]+)>/)?.[1] ?? s).trim().toLowerCase();
const domainOf = (email: string) => email.split("@")[1] ?? "";

/** The vendor this sender belongs to, by exact address, or by the vendor's own (not shared) domain. */
export function matchVendor(from: string, vendorRows: Values[]): string | null {
  const email = emailOf(from);
  if (!email.includes("@")) return null;
  const domain = domainOf(email);
  let byDomain: string | null = null;
  for (const v of vendorRows) {
    const name = String(v.name ?? "").trim();
    if (!name) continue;
    const mails = vendorEmails(v).map((e) => e.toLowerCase());
    if (mails.includes(email)) return name;
    if (!byDomain && !SHARED_DOMAINS.has(domain) && mails.some((m) => domainOf(m) === domain)) byDomain = name;
  }
  return byDomain;
}

export interface OpenPo {
  poNumber: string;
  status: string;
  lines: string;
  reached: string;
}

/** The vendor's POs that are still open, with a short line list and the timeline steps already reached. */
export function openPosFor(vendor: string, lineRows: Values[], events: ReturnType<typeof toEvent>[]): OpenPo[] {
  const by = new Map<string, Values[]>();
  for (const l of lineRows) {
    if (String(l.vendor ?? "").trim() !== vendor || !OPEN_PO_STATUSES.includes(String(l.status))) continue;
    const po = String(l.poNumber ?? "").trim();
    if (po) by.set(po, [...(by.get(po) ?? []), l]);
  }
  return [...by.entries()]
    .map(([poNumber, ls]) => {
      const reached = milestoneDates(eventsFor(events, poNumber));
      return {
        poNumber,
        status: String(ls[0].status ?? ""),
        lines: ls.map((l) => `${l.sku} × ${["usQty", "nlQty", "officeQty"].reduce((n, k) => n + (Number(l[k]) || 0), 0)}`).join(", ").slice(0, 400),
        reached: Object.entries(reached).map(([s, d]) => `${s} ${d}`).join(", ") || "nothing yet",
      };
    })
    .sort((a, b) => Number(a.poNumber) - Number(b.poNumber));
}

export const PO_REPLY_SYSTEM = `You read emails from Avant Climbing's product vendors (factories) about purchase orders and turn them into PO timeline updates for a person to approve.
Timeline steps: "Confirmed" (the vendor accepted the PO), "Ready" (goods finished and ready to ship or pick up), "Shipped" (goods left the factory; include tracking or the bill of lading number if given), "Deposit paid" / "Balance paid" (ONLY when the vendor confirms they received Avant's payment; give the amount and currency), "Note" (anything else worth keeping on the PO: an expected ready or ship date, a payment request with the amount, a delay, a question, a change to quantities or price).
Answer ONLY with JSON: {"poNumber": "the PO number this is about, digits only, from the list given, or empty", "updates": [{"step": "...", "date": "YYYY-MM-DD the day it happened (the email's date if not stated)", "amount": number or null, "currency": "USD" or another 3-letter code or "", "tracking": "", "note": "short, plain, what the vendor said"}]}
Rules: only steps the newest vendor message supports; skip steps already reached unless the date changed; no updates when the email is only small talk or Avant's own message; never invent tracking numbers or amounts. Never use em dashes.`;

export function poReplyPrompt(vendor: string, open: OpenPo[], msgs: ThreadMessage[]): string {
  const recent = msgs.slice(-4);
  return [
    `Vendor: ${vendor}`,
    `Open POs with this vendor:\n${open.map((p) => `- PO ${p.poNumber} (${p.status}): ${p.lines}. Reached: ${p.reached}`).join("\n")}`,
    `Email thread "${recent.at(-1)?.subject ?? ""}", oldest shown first:`,
    ...recent.map((m) => `--- From: ${m.from}\nDate: ${m.date}\n\n${m.text.slice(0, 4000)}`),
  ].join("\n\n");
}

const isoDay = (s: unknown, fallback: string) => {
  const t = String(s ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : fallback;
};

/** Claude's answer → checked updates for one of the open POs (empty if it named none of them). */
export function parsePoReply(json: unknown, open: OpenPo[], emailDay: string): { poNumber: string; updates: Pick<PoSuggestion, "step" | "date" | "amount" | "currency" | "tracking" | "note">[] } {
  const o = (json ?? {}) as Values;
  const po = String(o.poNumber ?? "").replace(/\D/g, "");
  const poNumber = open.some((p) => p.poNumber === po) ? po : open.length === 1 ? open[0].poNumber : "";
  if (!poNumber) return { poNumber: "", updates: [] };
  const clean = (s: unknown, max: number) => String(s ?? "").trim().replace(/\s*—\s*/g, ", ").slice(0, max);
  const updates = (Array.isArray(o.updates) ? o.updates : [])
    .map((u) => (u ?? {}) as Values)
    .filter((u) => (PO_EVENT_STEPS as readonly string[]).includes(String(u.step)) && u.step !== "Sent" && u.step !== "Received")
    .slice(0, 5)
    .map((u) => {
      const step = String(u.step) as PoStep;
      const paid = step === "Deposit paid" || step === "Balance paid";
      const amount = typeof u.amount === "number" && Number.isFinite(u.amount) && u.amount >= 0 ? u.amount : null;
      return {
        step,
        date: isoDay(u.date, emailDay),
        amount: paid || step === "Note" ? amount : null,
        currency: amount !== null ? clean(u.currency, 3).toUpperCase() || "USD" : "",
        tracking: step === "Shipped" ? clean(u.tracking, 200) : "",
        note: clean(u.note, 1000),
      };
    })
    // A payment step needs its amount; a note needs words.
    .filter((u) => !((u.step === "Deposit paid" || u.step === "Balance paid") && u.amount === null) && !(u.step === "Note" && !u.note));
  return { poNumber, updates };
}

export function toSuggestion(r: SheetRecord): PoSuggestion {
  const v = r.values;
  const s = (k: string) => String(v[k] ?? "");
  return {
    id: s("id"),
    poNumber: s("poNumber"),
    step: s("step") as PoStep,
    date: s("date").slice(0, 10),
    amount: typeof v.amount === "number" ? v.amount : null,
    currency: s("currency"),
    tracking: s("tracking"),
    note: s("note"),
    vendor: s("vendor"),
    from: s("from"),
    subject: s("subject"),
    threadId: s("threadId"),
    messageId: s("messageId"),
    status: v.status === "Applied" ? "Applied" : v.status === "Dismissed" ? "Dismissed" : "New",
    createdAt: s("createdAt"),
    record: r,
  };
}

export async function readSuggestions(db: SheetsDb): Promise<PoSuggestion[]> {
  return (await db.readTableIfExists(poSuggestions)).map(toSuggestion);
}

/** POs with suggested updates nobody has looked at yet. */
export const posWithNew = (all: PoSuggestion[]) => [...new Set(all.filter((s) => s.status === "New").map((s) => s.poNumber))];

/**
 * The lane for one inbox pass: loads vendors, POs and earlier suggestions once, then for each thread
 * whose newest message is from a vendor with open POs asks Claude and saves the proposed steps.
 * Returns the PO and how many were proposed, or null when the mail isn't a vendor PO email.
 */
export function makeVendorLane(db: SheetsDb, ask: AskJson, now = new Date()) {
  let ctx: Promise<{ vendorRows: Values[]; lineRows: Values[]; events: ReturnType<typeof toEvent>[]; seen: Set<string> }> | null = null;
  const load = () =>
    (ctx ??= (async () => {
      await db.ensureTables([poSuggestions]);
      const [v, l, e, s] = await Promise.all([db.readTable(vendors), db.readTable(poLines), db.readTableIfExists(poEvents), db.readTableIfExists(poSuggestions)]);
      return { vendorRows: v.map((r) => r.values), lineRows: l.map((r) => r.values), events: e.map((r) => toEvent(r.values)), seen: new Set(s.map((r) => String(r.values.messageId ?? ""))) };
    })());
  return async (threadId: string, msgs: ThreadMessage[]): Promise<{ poNumber: string; count: number } | null> => {
    const last = msgs.at(-1);
    if (!last) return null;
    const { vendorRows, lineRows, events, seen } = await load();
    const vendor = matchVendor(last.from, vendorRows);
    if (!vendor) return null;
    const open = openPosFor(vendor, lineRows, events);
    if (!open.length) return null;
    const key = last.messageId || last.id;
    if (seen.has(key)) return null;
    seen.add(key);
    const emailDay = last.date && !Number.isNaN(Date.parse(last.date)) ? new Date(last.date).toISOString().slice(0, 10) : now.toISOString().slice(0, 10);
    const { poNumber, updates } = parsePoReply(await ask(PO_REPLY_SYSTEM, poReplyPrompt(vendor, open, msgs)), open, emailDay);
    if (!poNumber || !updates.length) return null;
    const createdAt = now.toISOString();
    await db.appendRows(
      poSuggestions,
      updates.map((u, i) => ({
        id: `SG-${createdAt.replace(/\D/g, "").slice(0, 14)}-${i}${Math.random().toString(36).slice(2, 5)}`,
        poNumber,
        ...u,
        vendor,
        from: last.from.slice(0, 300),
        subject: last.subject.slice(0, 300),
        threadId,
        messageId: key,
        status: "New",
        createdAt,
      })),
    );
    return { poNumber, count: updates.length };
  };
}

export type VendorLane = ReturnType<typeof makeVendorLane>;
