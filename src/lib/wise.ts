/**
 * Wise (Brent, 2026-12-11): HQ drafts transfers, Brent approves and pays them in Wise.
 *
 * What HQ does: read profiles and recipients, make a quote, and create a transfer from it. A new
 * transfer waits in Wise ("To pay" / incoming_payment_waiting) until Brent pays it there, and Wise cancels
 * it by itself after about 14 days if nobody does. HQ can also cancel its own draft and read a
 * transfer's status. HQ never funds a transfer: there is no call to the payments endpoint, and a test
 * checks that this file never names it.
 *
 * Auth: a personal API token (Settings → Connections), sent as a Bearer token. Hosts: live api.wise.com,
 * sandbox api.wise-sandbox.com (Settings → Wise payments → environment).
 */
import { createHash } from "node:crypto";

export const WISE_HOSTS = { Live: "https://api.wise.com", Sandbox: "https://api.wise-sandbox.com" } as const;
export type WiseEnv = keyof typeof WISE_HOSTS;
export const wiseEnvOf = (v: unknown): WiseEnv => (String(v ?? "").trim().toLowerCase() === "sandbox" ? "Sandbox" : "Live");

/** A transfer's page in Wise, where Brent pays or cancels it. */
export const wiseTransferUrl = (env: WiseEnv, id: string) =>
  `${env === "Sandbox" ? "https://wise-sandbox.com" : "https://wise.com"}/transactions/activities/by-resource/TRANSFER/${encodeURIComponent(id)}`;

export interface WiseProfile {
  id: string;
  type: "business" | "personal" | string;
  name: string;
}
export interface WiseRecipient {
  id: string;
  name: string;
  currency: string;
  /** Last digits or a short summary of the account, as Wise shows it. Never a full account number. */
  summary: string;
}
export interface WiseQuote {
  id: string;
  sourceAmount: number | null;
  sourceCurrency: string;
  targetAmount: number | null;
  targetCurrency: string;
  fee: number | null;
  rate: number | null;
}
export interface WiseTransfer {
  id: string;
  status: string;
  sourceValue: number | null;
  sourceCurrency: string;
  targetValue: number | null;
  targetCurrency: string;
  reference: string;
}

/** The raw HTTP call (injectable, so tests and demo never reach Wise). */
export type WiseFetch = (method: "GET" | "POST" | "PUT", path: string, body?: unknown) => Promise<unknown>;

export function wiseHttp(token: string, env: WiseEnv, fetchImpl: typeof fetch = fetch): WiseFetch {
  return async (method, path, body) => {
    const r = await fetchImpl(`${WISE_HOSTS[env]}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await r.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!r.ok) throw new Error(`Wise ${method} ${path.split("?")[0]} failed (${r.status}): ${wiseError(data)}`);
    return data;
  };
}

/** The most useful message from a Wise error body. */
export function wiseError(data: unknown): string {
  if (!data || typeof data !== "object") return String(data ?? "no details").slice(0, 300);
  const d = data as { errors?: { message?: string; code?: string }[]; error?: string; error_description?: string; message?: string };
  const first = d.errors?.find((e) => e.message)?.message;
  return String(first ?? d.error_description ?? d.message ?? d.error ?? JSON.stringify(data)).slice(0, 300);
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown) => (v == null ? "" : String(v));

/**
 * A stable UUID for one bill, so asking twice (a double click, a retry after a timeout) makes one transfer,
 * not two: Wise treats a repeated customerTransactionId as the same transfer.
 */
export function idempotencyUuid(key: string): string {
  const h = createHash("sha1").update(`avant-hq-wise:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export class WiseClient {
  constructor(private readonly call: WiseFetch) {}

  async profiles(): Promise<WiseProfile[]> {
    const raw = (await this.call("GET", "/v2/profiles")) as unknown[];
    return (Array.isArray(raw) ? raw : []).map((p) => {
      const o = p as Record<string, unknown>;
      const details = (o.details ?? {}) as Record<string, unknown>;
      const name = str(o.businessName ?? o.fullName ?? details.name ?? [details.firstName, details.lastName].filter(Boolean).join(" "));
      return { id: str(o.id), type: str(o.type).toLowerCase(), name };
    });
  }

  /** The profile to pay from: the one set in Settings, else the business profile, else the first. */
  async profileId(preferred?: string): Promise<string> {
    if (preferred?.trim()) return preferred.trim();
    const all = await this.profiles();
    const pick = all.find((p) => p.type === "business") ?? all[0];
    if (!pick) throw new Error("This Wise token has no profiles.");
    return pick.id;
  }

  /** Saved recipients (Wise's own list; HQ never creates one or types bank details). */
  async recipients(profileId: string, currency?: string): Promise<WiseRecipient[]> {
    const q = `?profile=${encodeURIComponent(profileId)}${currency ? `&currency=${encodeURIComponent(currency)}` : ""}`;
    const raw = await this.call("GET", `/v1/accounts${q}`);
    const list = Array.isArray(raw) ? raw : ((raw as { content?: unknown[] })?.content ?? []);
    return list
      .map((a) => {
        const o = a as Record<string, unknown>;
        const d = (o.details ?? {}) as Record<string, unknown>;
        const acct = str(d.iban ?? d.accountNumber ?? d.cardNumber ?? d.email ?? "");
        const name = str(o.accountHolderName ?? (o.name as { fullName?: string })?.fullName ?? o.name ?? "");
        return { id: str(o.id), name, currency: str(o.currency).toUpperCase(), summary: acct ? `…${acct.replace(/\s/g, "").slice(-4)}` : str(o.type) };
      })
      .filter((r) => r.id);
  }

  /** A quote for paying `targetAmount` in the bill's currency to the recipient, from the source balance. */
  async quote(profileId: string, q: { sourceCurrency: string; targetCurrency: string; recipientId: string } & ({ targetAmount: number } | { sourceAmount: number })): Promise<WiseQuote> {
    const raw = (await this.call("POST", `/v3/profiles/${encodeURIComponent(profileId)}/quotes`, {
      sourceCurrency: q.sourceCurrency,
      targetCurrency: q.targetCurrency,
      ...("targetAmount" in q ? { targetAmount: Math.round(q.targetAmount * 100) / 100 } : { sourceAmount: Math.round(q.sourceAmount * 100) / 100 }),
      targetAccount: Number(q.recipientId) || q.recipientId,
      payOut: "BANK_TRANSFER",
    })) as Record<string, unknown>;
    const options = (raw.paymentOptions ?? []) as Record<string, unknown>[];
    const chosen = options.find((o) => o.payIn === "BALANCE" && !o.disabled) ?? options.find((o) => !o.disabled);
    const fee = chosen ? num((chosen.fee as Record<string, unknown>)?.total) : null;
    return {
      id: str(raw.id),
      sourceAmount: num(chosen?.sourceAmount ?? raw.sourceAmount),
      sourceCurrency: str(raw.sourceCurrency) || q.sourceCurrency,
      targetAmount: num(chosen?.targetAmount ?? raw.targetAmount),
      targetCurrency: str(raw.targetCurrency) || q.targetCurrency,
      fee,
      rate: num(raw.rate),
    };
  }

  /** Creates the transfer from the quote. It waits in Wise until Brent pays it. */
  async createTransfer(t: { recipientId: string; quoteId: string; key: string; reference: string }): Promise<WiseTransfer> {
    const raw = await this.call("POST", "/v1/transfers", {
      targetAccount: Number(t.recipientId) || t.recipientId,
      quoteUuid: t.quoteId,
      customerTransactionId: idempotencyUuid(t.key),
      details: { reference: wiseReference(t.reference) },
    });
    return toTransfer(raw);
  }

  async transfer(id: string): Promise<WiseTransfer> {
    return toTransfer(await this.call("GET", `/v1/transfers/${encodeURIComponent(id)}`));
  }

  /** Cancels a draft HQ made (only works while it still waits for payment). */
  async cancel(id: string): Promise<WiseTransfer> {
    return toTransfer(await this.call("PUT", `/v1/transfers/${encodeURIComponent(id)}/cancel`));
  }
}

function toTransfer(raw: unknown): WiseTransfer {
  const o = (raw ?? {}) as Record<string, unknown>;
  const details = (o.details ?? {}) as Record<string, unknown>;
  return {
    id: str(o.id),
    status: str(o.status),
    sourceValue: num(o.sourceValue),
    sourceCurrency: str(o.sourceCurrency),
    targetValue: num(o.targetValue),
    targetCurrency: str(o.targetCurrency),
    reference: str(o.reference ?? details.reference),
  };
}

/** Wise payment references: short, plain characters (most banks allow letters, digits, spaces, - / .). */
export function wiseReference(s: string): string {
  return s.replace(/[^A-Za-z0-9 \-/.]/g, " ").replace(/\s+/g, " ").trim().slice(0, 18) || "Avant Climbing";
}

/** What a Wise transfer status means for the bill. */
export function billStatusFromWise(status: string): "Wise draft" | "Paid" | "To pay" {
  const s = status.toLowerCase();
  if (["outgoing_payment_sent", "funds_converted", "processing", "incoming_payment_initiated"].includes(s)) return "Paid";
  if (["cancelled", "funds_refunded", "bounced_back", "charged_back"].includes(s)) return "To pay";
  return "Wise draft";
}

/** Plain words for a Wise status, for the table. */
export function wiseStatusLabel(status: string): string {
  const map: Record<string, string> = {
    incoming_payment_waiting: "Waiting for you to pay in Wise",
    incoming_payment_initiated: "Paying (money on its way to Wise)",
    processing: "Wise is processing",
    funds_converted: "Converted, sending",
    outgoing_payment_sent: "Sent",
    cancelled: "Cancelled",
    funds_refunded: "Refunded",
    bounced_back: "Bounced back",
    charged_back: "Charged back",
  };
  return map[status.toLowerCase()] ?? status;
}
