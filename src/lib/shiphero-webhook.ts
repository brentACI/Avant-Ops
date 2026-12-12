/**
 * Instant PO receipts from ShipHero (roadmap 20). ShipHero calls a webhook ("PO Update") whenever a
 * purchase order changes, e.g. the warehouse receives units. HQ then re-reads that one PO from the
 * ShipHero API and applies it exactly like the morning ShipHero PO sync, so POs update within seconds.
 *
 * Security:
 * - The endpoint is public (ShipHero can't get through IAP), so it lives on the connector service
 *   (proxy.ts) and every request must carry ShipHero's HMAC-SHA256 signature of the raw body
 *   (header x-shiphero-hmac-sha256, base64), made with the secret ShipHero gave when the webhook was
 *   registered. Unsigned or wrongly signed requests are refused before anything is read or written.
 * - The payload is only a nudge. HQ never writes what the payload says: it takes the PO's identity
 *   from it and reads the PO's real numbers back from the ShipHero API with HQ's own token. A replayed or
 *   forged call can at most make HQ re-check a PO.
 *
 * Brent's rule still holds: HQ writes only purchase orders to ShipHero, never product data. Registering
 * this one webhook (webhook_create / webhook_delete for "PO Update") is the only other call that changes
 * anything there, and it changes nothing about products, inventory, vendors or orders.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { poLines } from "@/schema/db";
import type { SheetsDb } from "./sheets";

type Graphql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

export const PO_WEBHOOK = "PO Update";
/** The shop name the webhook is registered under (ShipHero's name for webhooks made through the API). */
export const WEBHOOK_SHOP = "api";
/** ShipHero gives up after 10 seconds; answer before that even if the work isn't finished. */
export const ANSWER_WITHIN_MS = 8000;
/** Bodies larger than this are refused (a PO Update is a few KB). */
export const MAX_BODY_BYTES = 1_000_000;
/** What ShipHero expects back. */
export const SUCCESS = { code: "200", Status: "Success" } as const;

/** Checks ShipHero's signature: base64 HMAC-SHA256 of the raw body with the shared secret. */
export function verifySignature(rawBody: string, header: string | null, secret: string | null): boolean {
  if (!header || !secret) return false;
  const want = createHmac("sha256", secret).update(rawBody, "utf8").digest();
  let got: Buffer;
  try {
    got = Buffer.from(header.trim(), "base64");
  } catch {
    return false;
  }
  return got.length === want.length && timingSafeEqual(got, want);
}

export interface PoUpdate {
  test: boolean;
  type: string;
  poNumber: string;
  /** Every id the payload gives for the PO (GraphQL id, uuid, legacy id), as strings. */
  ids: string[];
}

/** Reads the parts HQ uses from a PO Update body. Null if it isn't one. */
export function parsePoUpdate(body: unknown): PoUpdate | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  const po = (b.purchase_order && typeof b.purchase_order === "object" ? b.purchase_order : b) as Record<string, unknown>;
  const type = String(po.webhook_type ?? b.webhook_type ?? "");
  const ids = [po.id, po.po_id, po.po_uuid, po.uuid, po.legacy_id].filter((v) => typeof v === "string" || typeof v === "number").map((v) => String(v).trim()).filter(Boolean);
  const poNumber = String(po.po_number ?? "").trim();
  if (!ids.length && !poNumber) return null;
  return { test: b.test === true || b.test === 1 || b.test === "1" || b.test === "true", type, poNumber, ids };
}

/** An id and its other spellings: ShipHero's GraphQL ids are base64 of "PurchaseOrder:<legacy id>". */
export function idForms(id: string): string[] {
  const out = new Set([id]);
  if (/^[A-Za-z0-9+/=_-]{8,}$/.test(id)) {
    const decoded = Buffer.from(id, "base64").toString("utf8");
    const m = decoded.match(/^PurchaseOrder:(\d+)$/);
    if (m) out.add(m[1]);
  }
  if (/^\d+$/.test(id)) out.add(Buffer.from(`PurchaseOrder:${id}`, "utf8").toString("base64"));
  return [...out];
}

/** The HQ PO this update is about: a PO line sent to ShipHero with the same ShipHero id, else the same PO number. */
export function matchHqPo(lines: { poNumber: string; shipheroPo: string; status: string }[], u: PoUpdate): string | null {
  const sent = lines.filter((l) => l.shipheroPo && l.status !== "Closed" && l.status !== "Canceled");
  const want = new Set(u.ids.flatMap(idForms));
  const byId = sent.find((l) => idForms(l.shipheroPo).some((f) => want.has(f)));
  if (byId) return byId.poNumber;
  // HQ creates ShipHero POs with the HQ PO number, so that's a safe second match.
  const byNumber = u.poNumber ? sent.find((l) => l.poNumber === u.poNumber || `PO${l.poNumber}` === u.poNumber) : undefined;
  return byNumber?.poNumber ?? null;
}

/** Remembers recent delivery ids (X-Shiphero-Message-ID) so a retried delivery isn't worked twice. */
export class RecentIds {
  private seen = new Map<string, number>();
  constructor(private max = 500) {}
  has(id: string): boolean {
    return this.seen.has(id);
  }
  add(id: string) {
    this.seen.set(id, Date.now());
    while (this.seen.size > this.max) this.seen.delete(this.seen.keys().next().value!);
  }
  delete(id: string) {
    this.seen.delete(id);
  }
}

/** Runs one job per key at a time (two updates for the same PO back to back don't race each other). */
export class KeyedQueue {
  private tails = new Map<string, Promise<unknown>>();
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(fn);
    this.tails.set(key, next);
    void next.catch(() => undefined).finally(() => {
      if (this.tails.get(key) === next) this.tails.delete(key);
    });
    return next;
  }
}

export interface HandleDeps {
  db: SheetsDb;
  /** The shared secret; fresh=true skips the cache (after the webhook was just registered again). */
  secret: (fresh?: boolean) => Promise<string | null>;
  /** Re-reads the PO from ShipHero and applies it (the morning sync's code, for one PO). */
  sync: (poNumber: string) => Promise<string>;
  /** Writes a line to the Job Runs log. */
  log: (status: "OK" | "Failed", summary: string, seconds: number) => Promise<void>;
  recent: RecentIds;
  queue: KeyedQueue;
  answerWithinMs?: number;
}

export interface HandleResult {
  status: number;
  body: Record<string, string>;
  /** What happened, for the server log. */
  note: string;
}

let lastFreshRead = 0;

/** Handles one webhook call. Never throws. */
export async function handlePoWebhook(raw: string, headers: Headers, d: HandleDeps): Promise<HandleResult> {
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return { status: 413, body: { error: "Too large" }, note: "refused: body too large" };
  const sig = headers.get("x-shiphero-hmac-sha256");
  let ok = verifySignature(raw, sig, await d.secret().catch(() => null));
  // Right after "Turn on instant receipts" the cached secret may be the old one: re-read it, at most once a minute.
  if (!ok && sig && Date.now() - lastFreshRead > 60_000) {
    lastFreshRead = Date.now();
    ok = verifySignature(raw, sig, await d.secret(true).catch(() => null));
  }
  if (!ok) return { status: 401, body: { error: "Bad signature" }, note: "refused: bad or missing signature" };

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return { status: 400, body: { error: "Not JSON" }, note: "refused: not JSON" };
  }
  const u = parsePoUpdate(body);
  if (!u) return { status: 200, body: { ...SUCCESS }, note: "ignored: not a purchase order update" };
  if (u.type && u.type !== PO_WEBHOOK) return { status: 200, body: { ...SUCCESS }, note: `ignored: ${u.type}` };
  if (u.test) return { status: 200, body: { ...SUCCESS }, note: "test delivery" };

  const messageId = headers.get("x-shiphero-message-id")?.trim() ?? "";
  if (messageId && d.recent.has(messageId)) return { status: 200, body: { ...SUCCESS }, note: `duplicate delivery ${messageId}` };

  const lines = (await d.db.readTable(poLines)).map((r) => ({ poNumber: String(r.values.poNumber ?? ""), shipheroPo: String(r.values.shipheroPo ?? ""), status: String(r.values.status ?? "") }));
  const po = matchHqPo(lines, u);
  if (!po) return { status: 200, body: { ...SUCCESS }, note: `no open HQ PO for ShipHero PO ${u.poNumber || u.ids[0]}` };
  if (messageId) d.recent.add(messageId);

  const started = Date.now();
  const work = d.queue.run(po, async () => {
    try {
      const summary = await d.sync(po);
      // Only log when something changed, so Job Runs isn't flooded by every PO edit in ShipHero.
      if (!/Nothing new|no open lines/i.test(summary)) await d.log("OK", `Instant (ShipHero webhook): ${summary}`, (Date.now() - started) / 1000).catch(() => undefined);
      return { ok: true as const, summary };
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      await d.log("Failed", `Instant (ShipHero webhook) for PO ${po}: ${m}`, (Date.now() - started) / 1000).catch(() => undefined);
      if (messageId) d.recent.delete(messageId); // let ShipHero's retry try again
      return { ok: false as const, summary: m };
    }
  });
  const timeout = new Promise<"slow">((r) => setTimeout(() => r("slow"), d.answerWithinMs ?? ANSWER_WITHIN_MS).unref?.());
  const out = await Promise.race([work, timeout]);
  if (out === "slow") return { status: 200, body: { ...SUCCESS }, note: `PO ${po}: still working after answering (the morning sync is the backstop)` };
  // A failure answers 503 so ShipHero retries (up to 5 times); the morning sync catches anything left.
  if (!out.ok) return { status: 503, body: { error: "Couldn't update the PO yet" }, note: `PO ${po}: failed: ${out.summary}` };
  return { status: 200, body: { ...SUCCESS }, note: `PO ${po}: ${out.summary}` };
}

export interface WebhookInfo {
  id: string;
  url: string;
  shop: string;
  enabled: boolean | null;
  health: string;
}

/** The registered PO Update webhooks (read only). */
export async function poWebhooks(gql: Graphql): Promise<WebhookInfo[]> {
  const d = await gql<{ webhooks: { data: { edges: { node: { id: string; name: string; url: string | null; shop_name: string | null; enabled?: boolean | null; health?: string | null } }[] } } }>(
    `query Webhooks { webhooks { request_id data(first: 100) { edges { node { id name url shop_name enabled health } } } } }`,
  );
  return d.webhooks.data.edges
    .map((e) => e.node)
    .filter((n) => n.name === PO_WEBHOOK)
    .map((n) => ({ id: n.id, url: n.url ?? "", shop: n.shop_name ?? WEBHOOK_SHOP, enabled: n.enabled ?? null, health: n.health ?? "" }));
}

async function deleteWebhook(gql: Graphql, shop: string): Promise<void> {
  await gql(`mutation DeleteWebhook($data: DeleteWebhookInput!) { webhook_delete(data: $data) { request_id } }`, { data: { name: PO_WEBHOOK, shop_name: shop } });
}

/**
 * Turns instant receipts on: removes any old PO Update webhook, registers a new one pointing at url,
 * and saves the signing secret ShipHero returns (it's shown only once).
 */
export async function registerPoWebhook(gql: Graphql, url: string, saveSecret: (s: string) => Promise<void>): Promise<string> {
  if (!/^https:\/\/[^\s/]+\/api\/shiphero\/webhook$/.test(url)) throw new Error(`The webhook address must be https and end in /api/shiphero/webhook (got ${url}).`);
  for (const w of await poWebhooks(gql)) await deleteWebhook(gql, w.shop);
  const made = await gql<{ webhook_create: { webhook: { id: string; shared_signature_secret: string | null } | null } }>(
    `mutation CreateWebhook($data: CreateWebhookInput!) { webhook_create(data: $data) { request_id webhook { id name url shared_signature_secret } } }`,
    { data: { name: PO_WEBHOOK, url, shop_name: WEBHOOK_SHOP } },
  );
  const secret = made.webhook_create.webhook?.shared_signature_secret;
  if (!secret) {
    await deleteWebhook(gql, WEBHOOK_SHOP).catch(() => undefined);
    throw new Error("ShipHero didn't return the webhook's signing secret, so instant receipts stay off.");
  }
  try {
    await saveSecret(secret);
  } catch (e) {
    await deleteWebhook(gql, WEBHOOK_SHOP).catch(() => undefined);
    throw new Error(`Couldn't save the webhook's signing secret, so instant receipts stay off: ${e instanceof Error ? e.message : String(e)}`);
  }
  return `Instant receipts are on. ShipHero now tells HQ about PO changes at ${url}.`;
}

/** Turns instant receipts off (the morning sync keeps running). */
export async function unregisterPoWebhook(gql: Graphql): Promise<string> {
  const all = await poWebhooks(gql);
  for (const w of all) await deleteWebhook(gql, w.shop);
  return all.length ? "Instant receipts are off. The morning ShipHero sync still runs." : "Instant receipts were already off.";
}
