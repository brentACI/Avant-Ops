/**
 * Tracking pieces that are safe in the browser (no server imports): the shape the screens get, and
 * reading tracking numbers out of text. See track17.ts and tracking.ts for the rest.
 */

export interface TrackEvent {
  at: string;
  description: string;
  location: string;
}

/** A tracking number as the screens show it (plain data, safe to send to the browser). */
export interface TrackView {
  number: string;
  kind: string;
  ref: string;
  carrier: string;
  status: string;
  words: string;
  line: string;
  lastEventAt: string;
  etaFrom: string;
  etaTo: string;
  deliveredAt: string;
  problem: string;
  isProblem: boolean;
  delivered: boolean;
  url: string;
  events: TrackEvent[];
  updatedAt: string;
}

/** 17TRACK's public page for a number (no sign-in needed), for links on the desk and PO page. */
export const trackUrl = (number: string) => `https://t.17track.net/en#nums=${encodeURIComponent(number)}`;

/**
 * Tracking numbers in free text: a PO's Tracking box ("DHL 1234567890, 1234567891"), a carrier link, or
 * an order status line. Keeps tokens of 8 to 35 letters and digits with at least 6 digits, upper-cased.
 */
export function trackingNumbersIn(text: string | null | undefined): string[] {
  const out = new Set<string>();
  const raw = text == null ? "" : String(text);
  for (const url of raw.match(/https?:\/\/\S+/g) ?? []) {
    try {
      const u = new URL(url);
      for (const [k, v] of u.searchParams) if (/track|num|awb|label|ref|id|code|^q$/i.test(k)) for (const n of v.split(/[,;\s]+/)) add(n);
    } catch {
      // not a URL after all
    }
  }
  for (const tok of raw.replace(/https?:\/\/\S+/g, " ").split(/[\s,;|/()[\]]+/)) add(tok);
  function add(tok: string) {
    const t = tok.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (t.length >= 8 && t.length <= 35 && (t.match(/\d/g)?.length ?? 0) >= 6) out.add(t);
  }
  return [...out].slice(0, 10);
}


/** The tracking numbers on a desk ticket's order: saved with the ticket, else read from its status line (older tickets). */
export function ticketTrackingNumbers(t: { order?: { status?: string; tracking?: { number: string }[] } }): string[] {
  const saved = (t.order?.tracking ?? []).map((x) => String(x.number).toUpperCase()).filter(Boolean);
  return saved.length ? saved : trackingNumbersIn(t.order?.status);
}
