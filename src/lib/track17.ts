/**
 * 17TRACK Tracking API v2.4 (https://api.17track.net/en/doc): live carrier tracking for customer orders
 * (the CS desk) and inbound vendor shipments (POs).
 *
 * How it works: a tracking number is registered once (that uses one unit of the account's quota; 17TRACK
 * detects the carrier). 17TRACK then follows it by itself, every 6 to 12 hours, and pushes each change to
 * the webhook (src/app/api/tracking/17track). It stops on its own 15 days after delivery or 30 days with
 * no news. gettrackinfo reads the latest state at any time without using quota.
 *
 * Limits: 40 numbers per request, 3 requests a second. Pure parsing below; the HTTP calls go through a
 * swappable fetcher so tests never reach 17TRACK.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { TrackEvent } from "./tracking-view";

export { trackUrl, trackingNumbersIn, type TrackEvent } from "./tracking-view";

export const API_BASE = "https://api.17track.net/track/v2.4";
export const BATCH = 40;
const MIN_GAP_MS = 350; // 3 requests a second

/** 17TRACK's main statuses. */
export const TRACK_STATUSES = ["NotFound", "InfoReceived", "InTransit", "Expired", "AvailableForPickup", "OutForDelivery", "DeliveryFailure", "Delivered", "Exception"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];

/** Plain words for each status, as the desk and PO page show them. */
export const STATUS_WORDS: Record<string, string> = {
  NotFound: "No carrier info yet",
  InfoReceived: "Label created, not picked up yet",
  InTransit: "In transit",
  Expired: "No carrier updates for a long time",
  AvailableForPickup: "Ready for pickup",
  OutForDelivery: "Out for delivery",
  DeliveryFailure: "Delivery attempt failed",
  Delivered: "Delivered",
  Exception: "Problem in transit",
};

/** Statuses that need someone to look (red on the desk and PO page). */
export const PROBLEM_STATUSES = new Set(["DeliveryFailure", "Exception", "Expired"]);
/** Statuses where 17TRACK will report nothing new. */
export const FINAL_STATUSES = new Set(["Delivered"]);


/** What HQ keeps about one tracking number. */
export interface TrackSummary {
  number: string;
  carrierCode: number | null;
  carrier: string;
  status: string;
  subStatus: string;
  lastEvent: string;
  lastEventAt: string;
  lastLocation: string;
  etaFrom: string;
  etaTo: string;
  deliveredAt: string;
  /** Newest first, at most 12. */
  events: TrackEvent[];
}

export interface RegisterResult {
  /** Newly registered, or already registered before (no quota used again). */
  ok: string[];
  /** Numbers 17TRACK refused, with its reason. */
  rejected: { number: string; message: string; code: number | null }[];
}

export type Track17Fetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const s = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** Error codes that mean "fine, nothing to do". */
const ALREADY_REGISTERED = -18019901;

/** Reads one track_info object (gettrackinfo or the webhook) into what HQ keeps. */
export function parseTrackInfo(number: string, carrierCode: unknown, info: unknown): TrackSummary {
  const ti = obj(info);
  const latest = obj(ti.latest_status);
  const ev = obj(ti.latest_event);
  const eta = obj(obj(ti.time_metrics).estimated_delivery_date);
  const providers = arr(obj(ti.tracking).providers).map(obj);
  const provider = providers[0] ?? {};
  const events: TrackEvent[] = providers
    .flatMap((p) => arr(p.events).map(obj))
    .map((e) => ({ at: s(e.time_iso) || s(e.time_utc), description: s(e.description).slice(0, 300), location: s(e.location).slice(0, 120) }))
    .filter((e) => e.description || e.at)
    .sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0))
    .slice(0, 12);
  const status = s(latest.status) || "NotFound";
  const delivered = arr(ti.milestone).map(obj).find((m) => s(m.key_stage) === "Delivered");
  const lastEventAt = s(ev.time_iso) || s(ev.time_utc) || events[0]?.at || "";
  return {
    number,
    carrierCode: typeof carrierCode === "number" && Number.isFinite(carrierCode) ? carrierCode : null,
    carrier: s(obj(provider.provider).name).slice(0, 80),
    status,
    subStatus: s(latest.sub_status),
    lastEvent: (s(ev.description) || events[0]?.description || "").slice(0, 300),
    lastEventAt,
    lastLocation: (s(ev.location) || events[0]?.location || "").slice(0, 120),
    etaFrom: s(eta.from),
    etaTo: s(eta.to),
    deliveredAt: s(delivered?.time_iso) || s(delivered?.time_utc) || (status === "Delivered" ? lastEventAt : ""),
    events,
  };
}

/** One line for a person or for Claude: "In transit · Departed facility, Memphis TN · Dec 10 · arrives Dec 12–13". */
export function summaryLine(t: Pick<TrackSummary, "status" | "lastEvent" | "lastEventAt" | "lastLocation" | "etaFrom" | "etaTo" | "deliveredAt" | "carrier">): string {
  const day = (iso: string) => (iso && !isNaN(Date.parse(iso)) ? iso.slice(0, 10) : "");
  const parts = [STATUS_WORDS[t.status] ?? t.status];
  if (t.carrier) parts[0] += ` (${t.carrier})`;
  const ev = [t.lastEvent, t.lastLocation && !t.lastEvent.includes(t.lastLocation) ? t.lastLocation : ""].filter(Boolean).join(", ");
  if (ev) parts.push(ev);
  if (t.status === "Delivered" && day(t.deliveredAt)) parts.push(`delivered ${day(t.deliveredAt)}`);
  else if (day(t.lastEventAt)) parts.push(`last update ${day(t.lastEventAt)}`);
  if (t.status !== "Delivered" && day(t.etaTo || t.etaFrom)) parts.push(`expected ${[day(t.etaFrom), day(t.etaTo)].filter(Boolean).filter((d, i, a) => a.indexOf(d) === i).join(" to ")}`);
  return parts.join(" · ");
}

/** The secret part of the webhook address, derived from the API key (changes when the key changes). */
export function webhookToken(apiKey: string): string {
  return createHmac("sha256", apiKey).update("avant-hq-17track-webhook").digest("hex").slice(0, 32);
}

export function tokenMatches(apiKey: string, given: string | null | undefined): boolean {
  if (!given) return false;
  const want = Buffer.from(webhookToken(apiKey));
  const got = Buffer.from(given);
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * 17TRACK's own signature on a push: SHA-256 of the raw body + "/" + the API key, hex, in the "sign"
 * header. HQ uses the pushed tracking data only when it checks out; otherwise it reads the number again
 * from 17TRACK with its own key, so a forged push can never put made-up data on a ticket.
 */
export function signatureMatches(rawBody: string, apiKey: string, sign: string | null | undefined): boolean {
  if (!sign) return false;
  const want = Buffer.from(createHash("sha256").update(`${rawBody}/${apiKey}`, "utf8").digest("hex"));
  const got = Buffer.from(sign.trim().toLowerCase());
  return want.length === got.length && timingSafeEqual(want, got);
}

export interface PushEvent {
  event: string;
  number: string;
  carrierCode: number | null;
  trackInfo: unknown;
}

/** Reads a webhook body. Null when it isn't a 17TRACK push. */
export function parsePush(body: unknown): PushEvent | null {
  const b = obj(body);
  const d = obj(b.data);
  const number = s(d.number).trim().toUpperCase();
  if (!s(b.event) || !number) return null;
  return { event: s(b.event), number, carrierCode: typeof d.carrier === "number" ? d.carrier : null, trackInfo: d.track_info ?? null };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The 17TRACK API, paced to 3 requests a second, in batches of 40. */
export class Track17Client {
  private last = 0;

  constructor(
    private apiKey: string,
    private http: Track17Fetch = (url, init) => fetch(url, init),
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  private async call(path: string, body: unknown): Promise<Record<string, unknown>> {
    const wait = this.last + MIN_GAP_MS - Date.now();
    if (wait > 0) await this.sleep(wait);
    this.last = Date.now();
    let r = await this.http(`${API_BASE}/${path}`, { method: "POST", headers: { "17token": this.apiKey, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (r.status === 429) {
      await this.sleep(1500);
      r = await this.http(`${API_BASE}/${path}`, { method: "POST", headers: { "17token": this.apiKey, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }
    const json = obj(await r.json().catch(() => ({})));
    if (r.status === 401) throw new Error("17TRACK refused the API key (HTTP 401). Paste the access key again in Settings → Connections.");
    if (!r.ok) throw new Error(`17TRACK said HTTP ${r.status}${json.message ? `: ${s(json.message)}` : ""}.`);
    if (typeof json.code === "number" && json.code !== 0) {
      const err = obj(obj(json.data).errors ? arr(obj(json.data).errors)[0] : json.data);
      throw new Error(`17TRACK error ${json.code}${err.message ? `: ${s(err.message)}` : ""}.`);
    }
    return obj(json.data);
  }

  /** Registers numbers for tracking (one quota unit each, except ones already registered). */
  async register(items: { number: string; tag?: string }[]): Promise<RegisterResult> {
    const out: RegisterResult = { ok: [], rejected: [] };
    for (let i = 0; i < items.length; i += BATCH) {
      const data = await this.call(
        "register",
        items.slice(i, i + BATCH).map((x) => ({ number: x.number, ...(x.tag ? { tag: x.tag.slice(0, 100) } : {}) })),
      );
      for (const a of arr(data.accepted).map(obj)) out.ok.push(s(a.number).toUpperCase());
      for (const r of arr(data.rejected).map(obj)) {
        const e = obj(r.error);
        const code = typeof e.code === "number" ? e.code : null;
        if (code === ALREADY_REGISTERED) out.ok.push(s(r.number).toUpperCase());
        else out.rejected.push({ number: s(r.number).toUpperCase(), code, message: s(e.message) || "refused" });
      }
    }
    return out;
  }

  /** The latest state of registered numbers (no quota used). Unregistered ones come back in `missing`. */
  async trackInfo(numbers: string[]): Promise<{ found: TrackSummary[]; missing: string[] }> {
    const found: TrackSummary[] = [];
    const missing: string[] = [];
    for (let i = 0; i < numbers.length; i += BATCH) {
      const data = await this.call("gettrackinfo", numbers.slice(i, i + BATCH).map((number) => ({ number })));
      for (const a of arr(data.accepted).map(obj)) found.push(parseTrackInfo(s(a.number).toUpperCase(), a.carrier, a.track_info));
      for (const r of arr(data.rejected).map(obj)) missing.push(s(r.number).toUpperCase());
    }
    return { found, missing };
  }

  /** Quota left, for the Connections card. */
  async quota(): Promise<{ total: number | null; used: number | null; remain: number | null }> {
    const data = await this.call("getquota", {});
    const n = (v: unknown) => (typeof v === "number" ? v : null);
    return { total: n(data.quota_total), used: n(data.quota_used), remain: n(data.quota_remain) };
  }
}

export const describeError = msg;
