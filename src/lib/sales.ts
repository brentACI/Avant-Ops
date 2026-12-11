/**
 * Wholesale shop outreach (the Wholesale tab): follow-ups, the sample box, and the old sheet's import.
 * Pure helpers; Shopify calls live in sales-shopify.ts.
 */
import { SHOP_REGIONS, SHOP_STATUSES, SHOP_TIERS } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { ShippingAddress } from "./cs/types";

type Values = Record<string, CellValue>;

/** Statuses that are done with outreach: no follow-up badge. */
export const SETTLED_STATUSES = new Set(["Active Account", "Closed"]);

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** A shop whose follow-up date has come, and that's still being worked. */
export function isFollowUpDue(s: Values, today: string): boolean {
  const f = String(s.followUp ?? "");
  return !!f && f <= today && !SETTLED_STATUSES.has(String(s.status ?? ""));
}

export function followUpDays(settings: Record<string, string>): number {
  const n = Number(settings["sales.followUpDays"]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 14;
}

/** "1013 × 2" lines (x, *, or a space also work). Bad lines are reported, not dropped silently. */
export function parseSampleKit(text: string): { items: { sku: string; qty: number }[]; problems: string[] } {
  const items: { sku: string; qty: number }[] = [];
  const problems: string[] = [];
  for (const raw of String(text ?? "").replace(/\\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^(\S+)\s*(?:[×x*]\s*|\s+)(\d+)$/i) ?? line.match(/^(\S+)$/);
    if (!m) {
      problems.push(`Sample kit line "${line}" isn't "SKU × quantity".`);
      continue;
    }
    items.push({ sku: m[1], qty: m[2] ? Number(m[2]) : 1 });
  }
  return { items, problems };
}

// ---- Addresses --------------------------------------------------------------------------------

const ALIASES: Record<string, string> = {
  usa: "US", "u.s.": "US", "u.s.a.": "US", "united states of america": "US", america: "US",
  uk: "GB", "u.k.": "GB", england: "GB", scotland: "GB", wales: "GB", "great britain": "GB",
  holland: "NL", "the netherlands": "NL", czechia: "CZ", "czech republic": "CZ",
};
let byName: Map<string, string> | null = null;

/** ISO country code from a name ("Germany" → "DE"), or the code itself. Null if unknown. */
export function countryCode(name: unknown): string | null {
  const t = String(name ?? "").trim();
  if (!t) return null;
  const k = t.toLowerCase();
  if (ALIASES[k]) return ALIASES[k];
  if (/^[A-Z]{2}$/.test(t)) return t;
  if (!byName) {
    byName = new Map();
    const dn = new Intl.DisplayNames(["en"], { type: "region" });
    for (let a = 65; a <= 90; a++)
      for (let b = 65; b <= 90; b++) {
        const code = String.fromCharCode(a, b);
        const n = dn.of(code);
        if (n && n !== code) byName.set(n.toLowerCase(), code);
      }
  }
  return byName.get(k) ?? null;
}

export const EU_COUNTRIES = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]);

/** EU shops ship from the NL warehouse (Shopify tag "NL Fulfillment"). */
export function isEuShop(s: Values): boolean {
  const c = countryCode(s.country);
  return c ? EU_COUNTRIES.has(c) : s.region === "EU";
}

const US_STATES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ",
  "new mexico": "NM", "new york": "NY", "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC",
  "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
  "district of columbia": "DC",
  // Canada and Australia, where Shopify needs a province
  "british columbia": "BC", alberta: "AB", ontario: "ON", quebec: "QC", "new south wales": "NSW", victoria: "VIC", queensland: "QLD", tasmania: "TAS",
};

/**
 * Where the sample box goes, as Shopify wants it. Company = the shop, name line = the buyer, or
 * "Attn: Climbing Buyer" like the boxes sent by hand. Lists what's missing instead of guessing.
 */
export function sampleAddress(s: Values): { address: ShippingAddress | null; missing: string[] } {
  const str = (k: string) => String(s[k] ?? "").trim();
  const countryCodeV = countryCode(s.country);
  const missing: string[] = [];
  if (!str("street")) missing.push("street address");
  if (!str("city")) missing.push("city");
  if (!countryCodeV) missing.push(str("country") ? `a country Shopify knows ("${str("country")}" isn't one)` : "country");
  const needsProvince = countryCodeV === "US" || countryCodeV === "CA" || countryCodeV === "AU";
  const st = str("state");
  const provinceCode = /^[A-Z]{2,3}$/.test(st) ? st : US_STATES[st.toLowerCase()] ?? (st || undefined);
  if (needsProvince && !provinceCode) missing.push("state / province");
  if (countryCodeV !== "IE" && countryCodeV !== "HK" && !str("postalCode")) missing.push("postal code");
  if (missing.length) return { address: null, missing };
  const buyer = str("buyer").split(/\s+/).filter(Boolean);
  return {
    address: {
      company: str("name"),
      firstName: buyer.length ? buyer[0] : "Attn:",
      lastName: buyer.length > 1 ? buyer.slice(1).join(" ") : buyer.length ? "" : "Climbing Buyer",
      address1: str("street"),
      city: str("city"),
      provinceCode,
      zip: str("postalCode") || undefined,
      countryCode: countryCodeV!,
      phone: str("phone") || undefined,
    },
    missing,
  };
}

// ---- Import of the old outreach sheet ---------------------------------------------------------

/** The old sheet's statuses → the app's. */
export function canonicalShopStatus(raw: unknown): (typeof SHOP_STATUSES)[number] {
  const t = String(raw ?? "").trim();
  const exact = SHOP_STATUSES.find((s) => s.toLowerCase() === t.toLowerCase());
  if (exact) return exact;
  if (/onboarding/i.test(t)) return "Onboarding";
  if (/^closed|not a fit|declined/i.test(t)) return "Closed";
  if (/warm|interested/i.test(t)) return "Interested - Warm";
  if (/active/i.test(t)) return "Active Account";
  if (/sample/i.test(t)) return "Sample Box Sent";
  if (/follow/i.test(t)) return "Follow-Up Sent";
  if (/cold|emailed/i.test(t)) return "Cold Email Sent";
  return "Not Contacted";
}

const pick = <T extends readonly string[]>(list: T, v: unknown): T[number] | null => {
  const t = String(v ?? "").trim();
  return list.find((o) => o.toLowerCase() === t.toLowerCase()) ?? null;
};

/**
 * Rows for the Shops tab from the outreach JSON (/mnt/project-files/avant-ops/shop-outreach.json, made
 * from the "Winter 2026 Shop Outreach List" sheet). Ids are slugs of the shop name.
 */
export function parseShopImport(raw: unknown, slug: (s: string) => string): Values[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === "object" && Array.isArray((raw as { shops?: unknown }).shops) ? (raw as { shops: unknown[] }).shops : null;
  if (!list) throw new Error("Expected a list of shops.");
  const taken = new Set<string>();
  const out: Values[] = [];
  const s = (v: unknown) => {
    const t = String(v ?? "").trim();
    return t ? t : null;
  };
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : Number.isFinite(Number(v)) && String(v ?? "").trim() !== "" ? Number(v) : null);
  const d = (v: unknown) => (/^\d{4}-\d{2}-\d{2}/.test(String(v ?? "")) ? String(v).slice(0, 10) : null);
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const name = s(o.name);
    if (!name) continue;
    let id = slug(name) || "shop";
    for (let k = 2; taken.has(id); k++) id = `${slug(name)}-${k}`;
    taken.add(id);
    const status = canonicalShopStatus(o.status);
    const sampleYes = /^y/i.test(String(o.sampleYes ?? "")) || status === "Sample Box Sent";
    const notes = [s(o.notes), sampleYes && !d(o.sampleSent) && !d(o.lastTouch) ? "Sample box sent (date not recorded)." : null].filter(Boolean).join("\n");
    out.push({
      id,
      name,
      region: pick(SHOP_REGIONS, o.region) ?? (/non-eu|intl/i.test(String(o.region ?? "")) ? "Intl (Non-EU)" : null),
      destination: s(o.destination),
      focus: s(o.focus),
      tier: pick(SHOP_TIERS, String(o.tier ?? "").replace(/\D/g, "")),
      status,
      lastTouch: d(o.lastTouch),
      nextAction: s(o.nextAction),
      followUp: d(o.followUp),
      sampleSent: d(o.sampleSent) ?? (sampleYes ? d(o.lastTouch) : null),
      buyer: s(o.buyer),
      email: s(o.email),
      billingEmail: s(o.billingEmail),
      phone: s(o.phone),
      website: s(o.website),
      street: s(o.street),
      city: s(o.city),
      state: s(o.state),
      postalCode: s(o.postalCode),
      country: s(o.country),
      taxNotes: s(o.taxNotes),
      notes: notes || null,
      totalOrders: n(o.totalOrders),
      totalSpent: n(o.totalSpent),
    });
  }
  return out;
}

/** "2026-12-11 Brent: called, wants a sample" on top of the notes. */
export function addNote(notes: unknown, line: string): string {
  const prev = String(notes ?? "").trim();
  return prev ? `${line}\n${prev}` : line;
}

/** Active accounts by spend (highest first), then everyone else by tier, then shop name. */
export function defaultShopOrder(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const act = (v: Record<string, unknown>) => v.status === "Active Account";
  if (act(a) !== act(b)) return act(a) ? -1 : 1;
  if (act(a)) {
    const d = (Number(b.totalSpent) || 0) - (Number(a.totalSpent) || 0);
    if (d) return d;
  } else {
    const ta = String(a.tier ?? ""), tb = String(b.tier ?? "");
    if (ta !== tb) return !ta ? 1 : !tb ? -1 : ta.localeCompare(tb, "en", { numeric: true });
  }
  return String(a.name ?? "").localeCompare(String(b.name ?? ""), "en", { sensitivity: "base" });
}
