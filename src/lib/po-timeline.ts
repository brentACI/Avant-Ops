/**
 * PO timeline (roadmap 23/24): the steps a PO goes through with its vendor, what's been paid, and
 * what's late. Events live in the "PO Events" tab; PO lines keep their own status and receiving.
 */
import { PO_EVENT_STEPS, poEvents } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import { addDays, daysBetween } from "./po";

export type PoStep = (typeof PO_EVENT_STEPS)[number];
/** The milestones shown as a progress strip (Note is not one). */
export const MILESTONES = PO_EVENT_STEPS.filter((s) => s !== "Note") as Exclude<PoStep, "Note">[];

export interface PoEvent {
  id: string;
  poNumber: string;
  step: PoStep;
  date: string;
  amount: number | null;
  currency: string;
  fees: number | null;
  tracking: string;
  note: string;
  by: string;
  createdAt: string;
}

type Values = Record<string, CellValue>;
const n = (v: CellValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : v === "" || v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const s = (v: CellValue | undefined) => (v == null ? "" : String(v));

export function toEvent(v: Values): PoEvent {
  return {
    id: s(v.id),
    poNumber: s(v.poNumber),
    step: (PO_EVENT_STEPS.includes(v.step as PoStep) ? v.step : "Note") as PoStep,
    date: s(v.date).slice(0, 10),
    amount: n(v.amount),
    currency: s(v.currency) || "USD",
    fees: n(v.fees),
    tracking: s(v.tracking),
    note: s(v.note),
    by: s(v.by),
    createdAt: s(v.createdAt),
  };
}

/** A PO's events, oldest first. */
export function eventsFor(all: PoEvent[], poNumber: string): PoEvent[] {
  return all.filter((e) => e.poNumber === poNumber).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

export async function readPoEvents(db: SheetsDb): Promise<PoEvent[]> {
  return (await db.readTableIfExists(poEvents)).map((r) => toEvent(r.values));
}

export async function addPoEvent(db: SheetsDb, e: Omit<PoEvent, "id" | "createdAt">, now = new Date()): Promise<PoEvent> {
  await db.ensureTables([poEvents]);
  const createdAt = now.toISOString();
  const id = `EV-${createdAt.replace(/\D/g, "").slice(0, 14)}-${Math.random().toString(36).slice(2, 5)}`;
  const full: PoEvent = { ...e, id, createdAt };
  await db.appendRows(poEvents, [{ ...full, amount: e.amount, fees: e.fees }]);
  return full;
}

/** When each milestone was first reached (the strip on the PO page). */
export function milestoneDates(events: PoEvent[]): Partial<Record<PoStep, string>> {
  const out: Partial<Record<PoStep, string>> = {};
  for (const e of events) if (e.step !== "Note" && !out[e.step]) out[e.step] = e.date;
  return out;
}

/** What's been paid on a PO (deposit + balance), in USD where the currency is USD, plus fees. */
export function paidOn(events: PoEvent[]): { paidUsd: number; fees: number; other: { amount: number; currency: string }[] } {
  let paidUsd = 0;
  let fees = 0;
  const other: { amount: number; currency: string }[] = [];
  for (const e of events) {
    if (e.step !== "Deposit paid" && e.step !== "Balance paid") continue;
    fees += e.fees ?? 0;
    if (e.amount == null) continue;
    if (e.currency.toUpperCase() === "USD") paidUsd += e.amount;
    else other.push({ amount: e.amount, currency: e.currency.toUpperCase() });
  }
  return { paidUsd: Math.round(paidUsd * 100) / 100, fees: Math.round(fees * 100) / 100, other };
}

/** The latest tracking number on the PO, if any. */
export const trackingOf = (events: PoEvent[]) => [...events].reverse().find((e) => e.tracking)?.tracking ?? "";

/**
 * Nudges (roadmap 23 step 4): a step that's late. No confirmation 3 days after the PO was sent; no
 * tracking once the ready date has passed (the "Ready" event's date, or the note's date).
 */
export function lateSteps(events: PoEvent[], today: string): string[] {
  const m = milestoneDates(events);
  const out: string[] = [];
  if (m.Sent && !m.Confirmed && (daysBetween(m.Sent, today) ?? 0) >= 3) out.push(`No confirmation from the vendor since it was sent on ${m.Sent}.`);
  if (m.Ready && !m.Shipped && m.Ready < today) out.push(`Ready on ${m.Ready}, but no shipment or tracking yet.`);
  const cutoff = addDays(today, -60);
  if (m.Shipped && !m.Received && cutoff && m.Shipped < cutoff) out.push(`Shipped on ${m.Shipped}, not received after 60 days.`);
  return out;
}
