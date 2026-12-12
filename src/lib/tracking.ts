/**
 * Live package tracking in HQ (17TRACK, see track17.ts): which numbers HQ follows, their latest state in
 * the Shipment Tracking table, and the flows that use it.
 *
 * - Desk: when a ticket is about a shipped order, triage starts following the order's tracking numbers
 *   and gives Claude the live status for the draft. The ticket shows the status as it changes.
 * - POs: a tracking number on a PO (typed on the timeline, from a vendor email, or from ShipHero) is
 *   followed until the PO is received. The PO page shows where the shipment is.
 * - Updates: 17TRACK pushes changes to the webhook; the morning run reads anything the pushes missed.
 *
 * Quota: registering a number uses one unit of the 17TRACK plan, so HQ registers only numbers that matter
 * (recent shipments on a ticket, open POs) and never the same number twice.
 */
import { OPEN_PO_STATUSES, poLines, shipmentTracking, TRACKING_KINDS } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import { milestoneDates, readPoEvents, type PoEvent } from "./po-timeline";
import { FINAL_STATUSES, PROBLEM_STATUSES, STATUS_WORDS, summaryLine, trackUrl, trackingNumbersIn, webhookToken, type Track17Client, type TrackEvent, type TrackSummary } from "./track17";
import type { TrackView } from "./tracking-view";

export { ticketTrackingNumbers, type TrackView } from "./tracking-view";

export type TrackingKind = (typeof TRACKING_KINDS)[number];


interface Row extends TrackSummary {
  kind: string;
  ref: string;
  problem: string;
  registeredAt: string;
  updatedAt: string;
  record: SheetRecord;
}

const s = (v: CellValue | undefined) => (v == null ? "" : String(v));

function toRow(r: SheetRecord): Row {
  const v = r.values;
  let events: TrackEvent[] = [];
  try {
    const parsed = JSON.parse(s(v.events) || "[]");
    if (Array.isArray(parsed)) events = parsed.filter((e) => e && typeof e === "object").slice(0, 12);
  } catch {
    events = [];
  }
  return {
    number: s(v.number).toUpperCase(),
    kind: s(v.kind),
    ref: s(v.ref),
    carrier: s(v.carrier),
    carrierCode: typeof v.carrierCode === "number" ? v.carrierCode : null,
    status: s(v.status),
    subStatus: s(v.subStatus),
    lastEvent: s(v.lastEvent),
    lastEventAt: s(v.lastEventAt),
    lastLocation: s(v.lastLocation),
    etaFrom: s(v.etaFrom),
    etaTo: s(v.etaTo),
    deliveredAt: s(v.deliveredAt),
    events,
    problem: s(v.problem),
    registeredAt: s(v.registeredAt),
    updatedAt: s(v.updatedAt),
    record: r,
  };
}

export function toView(r: Omit<Row, "record" | "registeredAt" | "subStatus" | "carrierCode">): TrackView {
  const pending = !r.status && !r.problem;
  return {
    number: r.number,
    kind: r.kind,
    ref: r.ref,
    carrier: r.carrier,
    status: r.status,
    words: r.problem ? "Not tracked" : pending ? "Waiting for 17TRACK" : (STATUS_WORDS[r.status] ?? r.status),
    line: r.problem ? `17TRACK can't follow this number: ${r.problem}` : pending ? "Registered with 17TRACK; the first update usually comes within minutes." : summaryLine(r),
    lastEventAt: r.lastEventAt,
    etaFrom: r.etaFrom,
    etaTo: r.etaTo,
    deliveredAt: r.deliveredAt,
    problem: r.problem,
    isProblem: !!r.problem || PROBLEM_STATUSES.has(r.status),
    delivered: FINAL_STATUSES.has(r.status),
    url: trackUrl(r.number),
    events: r.events,
    updatedAt: r.updatedAt,
  };
}

async function readRows(db: SheetsDb): Promise<Map<string, Row>> {
  const rows = (await db.readTableIfExists(shipmentTracking)).map(toRow).filter((r) => r.number);
  return new Map(rows.map((r) => [r.number, r]));
}

/** The latest state of these numbers, from the table (no call to 17TRACK). Unknown numbers are left out. */
export async function trackingViews(db: SheetsDb, numbers: string[]): Promise<Record<string, TrackView>> {
  if (!numbers.length) return {};
  const rows = await readRows(db);
  const out: Record<string, TrackView> = {};
  for (const n of numbers) {
    const r = rows.get(n.toUpperCase());
    if (r) out[r.number] = toView(r);
  }
  return out;
}

function summaryValues(t: TrackSummary, now: Date): Record<string, CellValue> {
  return {
    carrier: t.carrier || null,
    carrierCode: t.carrierCode,
    status: t.status,
    subStatus: t.subStatus || null,
    lastEvent: t.lastEvent || null,
    lastEventAt: t.lastEventAt || null,
    lastLocation: t.lastLocation || null,
    etaFrom: t.etaFrom || null,
    etaTo: t.etaTo || null,
    deliveredAt: t.deliveredAt || null,
    events: JSON.stringify(t.events.slice(0, 12)),
    problem: null,
    updatedAt: now.toISOString(),
  };
}

/** Writes fresh 17TRACK states onto the numbers' rows (only numbers HQ already follows). Returns how many changed. */
export async function saveSummaries(db: SheetsDb, summaries: TrackSummary[], now = new Date()): Promise<number> {
  if (!summaries.length) return 0;
  const rows = await readRows(db);
  const edits = summaries.flatMap((t) => {
    const r = rows.get(t.number);
    return r ? [{ record: r.record, changes: summaryValues(t, now) }] : [];
  });
  if (edits.length) await db.updateRows(shipmentTracking, edits);
  return edits.length;
}

export interface FollowItem {
  number: string;
  kind: TrackingKind;
  ref: string;
}

/**
 * Starts following numbers HQ doesn't follow yet (registers them with 17TRACK, one quota unit each), then
 * reads the latest state of every number asked for. Returns their views.
 */
export async function follow(db: SheetsDb, client: Track17Client, items: FollowItem[], now = new Date()): Promise<Record<string, TrackView>> {
  const wanted = new Map<string, FollowItem>();
  for (const i of items) {
    const n = i.number.trim().toUpperCase();
    if (n && !wanted.has(n)) wanted.set(n, { ...i, number: n });
  }
  if (!wanted.size) return {};
  await db.ensureTables([shipmentTracking]);
  const rows = await readRows(db);
  const fresh = [...wanted.values()].filter((i) => !rows.has(i.number));
  if (fresh.length) {
    const res = await client.register(fresh.map((i) => ({ number: i.number, tag: `${i.kind} ${i.ref}`.trim() })));
    const refused = new Map(res.rejected.map((r) => [r.number, r.message]));
    const stamp = now.toISOString();
    await db.appendRows(
      shipmentTracking,
      fresh
        .filter((i) => res.ok.includes(i.number) || refused.has(i.number))
        .map((i) => ({ number: i.number, kind: i.kind, ref: i.ref.slice(0, 80) || null, problem: refused.get(i.number)?.slice(0, 200) ?? null, registeredAt: stamp, updatedAt: stamp })),
    );
  }
  const after = await readRows(db);
  const live = [...wanted.keys()].filter((n) => after.get(n) && !after.get(n)!.problem);
  if (live.length) {
    const { found } = await client.trackInfo(live);
    await saveSummaries(db, found, now);
  }
  return trackingViews(db, [...wanted.keys()]);
}

/** Re-reads numbers 17TRACK is still following and that haven't changed in `staleHours` (catches missed pushes). */
export async function refreshActive(db: SheetsDb, client: Track17Client, now = new Date(), staleHours = 6): Promise<number> {
  const cutoff = now.getTime() - staleHours * 3600_000;
  const rows = [...(await readRows(db)).values()].filter((r) => !r.problem && !FINAL_STATUSES.has(r.status) && (Date.parse(r.updatedAt) || 0) < cutoff && now.getTime() - (Date.parse(r.registeredAt) || 0) < 90 * 86_400_000);
  if (!rows.length) return 0;
  const { found } = await client.trackInfo(rows.map((r) => r.number));
  return saveSummaries(db, found, now);
}

/**
 * Tracking numbers on open POs that shipped in the last `days` days. "Open" = the PO has lines that
 * aren't Received, Closed or Canceled, and its timeline has no Received step.
 */
export function openPoNumbers(events: PoEvent[], openPos: Set<string>, today: string, days = 90): FollowItem[] {
  const since = new Date(Date.parse(today) - days * 86_400_000).toISOString().slice(0, 10);
  const byPo = new Map<string, PoEvent[]>();
  for (const e of events) byPo.set(e.poNumber, [...(byPo.get(e.poNumber) ?? []), e]);
  const out: FollowItem[] = [];
  for (const [po, evs] of byPo) {
    if (!openPos.has(po) || milestoneDates(evs).Received) continue;
    for (const e of evs) if (e.tracking && e.date >= since) for (const n of trackingNumbersIn(e.tracking)) out.push({ number: n, kind: "PO", ref: po });
  }
  return out;
}

/** The tracking numbers written on one PO's timeline. */
export const poTrackingNumbers = (events: PoEvent[]) => [...new Set(events.flatMap((e) => trackingNumbersIn(e.tracking)))];

/** The morning step (and Run now): follow new PO shipments, then re-read anything stale. */
export async function trackingSync(db: SheetsDb, client: Track17Client | null, today: string, now = new Date()): Promise<string> {
  if (!client) return "17TRACK isn't connected (no API key), so tracking wasn't checked.";
  const [events, lines] = await Promise.all([readPoEvents(db).catch(() => []), db.readTableIfExists(poLines)]);
  const openPos = new Set(lines.filter((l) => OPEN_PO_STATUSES.includes(String(l.values.status))).map((l) => String(l.values.poNumber)));
  const before = await readRows(db).catch(() => new Map<string, Row>());
  const items = openPoNumbers(events, openPos, today).filter((i) => !before.has(i.number));
  if (items.length) await follow(db, client, items, now);
  const refreshed = await refreshActive(db, client, now);
  return `Tracking: ${items.length ? `started following ${items.length} PO shipment${items.length === 1 ? "" : "s"}; ` : ""}refreshed ${refreshed} number${refreshed === 1 ? "" : "s"}.`;
}

/**
 * A push from 17TRACK. Only numbers HQ follows are touched. When the push is signed (`trusted`), its
 * data is used as is; otherwise HQ reads the number from 17TRACK itself.
 */
export async function applyPush(
  db: SheetsDb,
  client: Track17Client,
  push: { event: string; number: string; carrierCode: number | null; trackInfo: unknown },
  trusted: boolean,
  parse: (number: string, carrier: unknown, info: unknown) => TrackSummary,
  now = new Date(),
): Promise<"updated" | "unknown" | "stopped" | "ignored"> {
  const rows = await readRows(db);
  const row = rows.get(push.number);
  if (!row) return "unknown";
  if (push.event === "TRACKING_STOPPED") {
    if (!FINAL_STATUSES.has(row.status)) await db.updateRows(shipmentTracking, [{ record: row.record, changes: { updatedAt: now.toISOString() } }]);
    return "stopped";
  }
  if (push.event !== "TRACKING_UPDATED") return "ignored";
  if (trusted && push.trackInfo) {
    await saveSummaries(db, [parse(push.number, push.carrierCode, push.trackInfo)], now);
    return "updated";
  }
  const { found } = await client.trackInfo([push.number]);
  await saveSummaries(db, found, now);
  return found.length ? "updated" : "ignored";
}

/** Lines for Claude: what the carrier says right now about each number. */
export function trackingForClaude(views: TrackView[]): string {
  return JSON.stringify(
    views.map((v) => ({
      number: v.number,
      for: v.ref,
      carrier: v.carrier,
      status: v.words,
      summary: v.line,
      expected: v.delivered ? undefined : [v.etaFrom, v.etaTo].filter(Boolean).map((d) => d.slice(0, 10)).join(" to ") || undefined,
      latestScans: v.events.slice(0, 5).map((e) => `${e.at.slice(0, 16).replace("T", " ")} ${e.description}${e.location ? ` (${e.location})` : ""}`),
    })),
  );
}


/** The connector service (no IAP), where 17TRACK can reach the webhook. */
export const CONNECTOR_URL = () => (process.env.CONNECTOR_URL || process.env.MCP_BASE_URL || "https://avant-hq-connector-1099317411441.us-west1.run.app").replace(/\/+$/, "");

/** The address to paste into 17TRACK's Webhook setting. */
export const webhookUrl = (apiKey: string) => `${CONNECTOR_URL()}/api/tracking/17track?k=${webhookToken(apiKey)}`;
