/**
 * Shopify and email for server code (pages, actions). In demo mode
 * (`npm run dev:demo`) they're the pretend store and an in-memory outbox.
 */
import { getDb } from "./sheets";
import { createShopifyClient, shopifyConfigured, type ShopifyClient } from "./shopify";
import { GmailMailer, MemoryMailer, type Mailer } from "./mail";
import { poMailbox } from "./po-mailbox";
import type { JobDeps } from "./jobs";
import { GmailDesk, type CsMail } from "./cs/gmail";
import { GcsFiles, MemoryFiles, type FileStore } from "./files";
import { DriveBackupStore, MemoryBackupStore, type BackupStore } from "./backup";
import { shipheroConfigured, shipheroGraphql, shipheroPing } from "./shiphero";
import { qbPing, qbStatus } from "./quickbooks";
import { getPool, pgAvailable } from "./pg";
import { pgJobLock } from "./job-lock";
import { askClaudeJson, claudeConfigured, type AskJson } from "./cs/claude";
import type { DeskDeps } from "./cs/run";
import { delegatedGmailToken } from "./mail";
import { canStoreSecrets, getSecret } from "./secrets";
import { readSettings } from "./records";
import { DESK_MODEL, claudeClient } from "./cs/claude";
import { SHOPIFY_SCOPES, type CheckDeps } from "./connections";
import { WiseClient, wiseEnvOf, wiseHttp, type WiseEnv, type WiseFetch } from "./wise";
import { Track17Client, type Track17Fetch } from "./track17";

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";

let demoClient: ShopifyClient | undefined;
let demoMailer: MemoryMailer | undefined;
let demoDesk: CsMail | undefined;
// Demo files live on globalThis so server actions and route handlers (separate bundles in dev) share them.
const demoStore = globalThis as { __avantDemoFiles?: MemoryFiles };

export function getShopify(): ShopifyClient {
  if (demo()) {
    if (!demoClient) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { demoShopify } = require("./demo-shopify") as typeof import("./demo-shopify");
      demoClient = demoShopify();
    }
    return demoClient;
  }
  return createShopifyClient();
}

export function getMailer(): Mailer {
  if (demo()) return (demoMailer ??= new MemoryMailer());
  return new GmailMailer();
}

/** The PO mailbox (po@, PO_MAIL_FROM), never support@. Null with the reason when it isn't set up. */
export function getPoMailer(): { mailer: Mailer; address: string } | { mailer: null; reason: string } {
  if (demo()) return { mailer: (demoMailer ??= new MemoryMailer()), address: "po@demo.avantclimbing.com" };
  const box = poMailbox();
  return box.ok ? { mailer: new GmailMailer(box.address), address: box.address } : { mailer: null, reason: box.reason };
}

/** The customer service mailbox (Gmail with gmail.modify), or an in-memory inbox in demo mode. */
export function getDeskMail(): CsMail {
  if (demo()) {
    if (!demoDesk) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { demoInbox, seedMyGmailDemo } = require("./cs/demo") as typeof import("./cs/demo");
      demoDesk = seedMyGmailDemo(demoInbox());
    }
    return demoDesk;
  }
  return new GmailDesk();
}

/**
 * Brand assets and reply attachments: the FILES_BUCKET Cloud Storage bucket, or memory in demo
 * mode (seeded with the web logo). Null when no bucket is set up yet.
 */
export function getFiles(): FileStore | null {
  if (demo()) {
    let demoFiles = demoStore.__avantDemoFiles;
    if (!demoFiles) {
      demoFiles = demoStore.__avantDemoFiles = new MemoryFiles();
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require("node:fs") as typeof import("node:fs");
      try {
        void demoFiles.put("brand/web/Avant-logo.png", fs.readFileSync(`${process.cwd()}/public/avant-logo.png`), "image/png");
      } catch {
        // No logo on disk; the demo starts with no brand assets.
      }
    }
    return demoFiles;
  }
  const bucket = process.env.FILES_BUCKET;
  return bucket ? new GcsFiles(bucket) : null;
}

/** Claude for the desk (triage, Update the plan); canned answers in demo mode. */
export function getAsk(): AskJson {
  if (demo()) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return (require("./cs/demo") as typeof import("./cs/demo")).demoAsk;
  }
  return askClaudeJson;
}

export function deskDeps(): DeskDeps {
  return { db: getDb(), shopify: getShopify, mail: getDeskMail, files: getFiles };
}

/** What's connected, for the Jobs page. */
export async function connections() {
  const [shopify, claude] = demo() ? [true, true] : await Promise.all([shopifyConfigured(), claudeConfigured()]);
  return {
    shopify,
    email: demo() || !!process.env.MAIL_FROM,
    deskMail: demo() || !!(process.env.CS_MAILBOX || process.env.MAIL_FROM),
    claude,
    demo: demo(),
  };
}

export const isDemo = demo;

let backupStore: BackupStore | null = null;
/** The Shared drive for off-site backups (memory in demo mode). */
export function getBackupStore(): BackupStore {
  backupStore ??= demo() ? new MemoryBackupStore() : new DriveBackupStore();
  return backupStore;
}

export function jobDeps(sendEmail = true): JobDeps {
  return { db: getDb(), shopify: getShopify, mailer: sendEmail ? getMailer() : null, alertMailer: getMailer(), deskMail: getDeskMail, ask: getAsk(), files: getFiles, checks: checkDeps, backupStore: getBackupStore, shiphero: demo() ? getShipheroGql() : undefined, wise: getWise, poMailer: getPoMailer().mailer, lock: jobLock(), track17: getTrack17 };
}

/** Run-at-a-time lock for jobs, on the database (none in the demo or tests). */
export function jobLock(): JobDeps["lock"] {
  if (demo() || !pgAvailable()) return undefined;
  return pgJobLock(getPool);
}

const GMAIL_SCOPE = { send: "https://www.googleapis.com/auth/gmail.send", modify: "https://www.googleapis.com/auth/gmail.modify" };

/** What the connection checks call. In demo mode everything answers as connected. */
export function checkDeps(): CheckDeps {
  if (demo()) {
    return {
      db: getDb(),
      shopify: () => ({ graphql: async <T,>() => ({ shop: { name: "Demo store" }, currentAppInstallation: { accessScopes: SHOPIFY_SCOPES.map((handle) => ({ handle })) } }) as T }),
      shopifyKeySet: async () => true,
      claudeKeySet: async () => true,
      claudePing: async () => undefined,
      gmail: async () => ["Support", "Orders@"],
      canStoreSecrets: async () => true,
      mailFrom: "reports@avantclimbing.com",
      deskMailbox: "support@avantclimbing.com",
      database: null,
      shiphero: { configured: async () => true, ping: async () => ({ account: "demo@avantclimbing.com", renewed: false, expiresAt: Date.now() + 20 * 86_400_000 }) },
      quickbooks: { status: async () => "connected", ping: async () => "Avant Climbing Innovations (demo)" },
      wise: { configured: async () => true, ping: async () => "Connected to Avant Climbing Innovations (demo), Wise sandbox." },
      track17: { configured: async () => true, quota: async () => ({ total: 200, used: 12, remain: 188 }) },
      apns: { config: async () => null, ping: async () => ({ ok: true, detail: "Apple accepts the key (demo)." }) },
    };
  }
  return {
    db: getDb(),
    shopify: getShopify,
    shopifyKeySet: shopifyConfigured,
    claudeKeySet: claudeConfigured,
    claudePing: async () => {
      await (await claudeClient()).models.retrieve(DESK_MODEL);
    },
    gmail: async (mailbox, scope) => {
      const token = await delegatedGmailToken(mailbox, [GMAIL_SCOPE[scope]]);
      if (scope !== "modify") return;
      const r = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(mailbox)}/labels`, { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error(`Gmail said HTTP ${r.status} when listing labels.`);
      return ((await r.json()) as { labels?: { name: string }[] }).labels?.map((l) => l.name) ?? [];
    },
    canStoreSecrets,
    mailFrom: process.env.MAIL_FROM,
    deskMailbox: process.env.CS_MAILBOX || process.env.MAIL_FROM,
    database: pgAvailable()
      ? async () => {
          const [{ getPool }, { appliedMigrations }, { MIGRATIONS }, { parseDbTables }, { DB_TABLES }] = await Promise.all([import("./pg"), import("./pg-mirror"), import("@/db/migrations"), import("./pg-transport"), import("@/schema/db")]);
          const pool = await getPool();
          const version = String((await pool.query<{ v: string }>("select current_setting('server_version') as v")).rows[0]?.v ?? "");
          const applied = await appliedMigrations(pool);
          // Read only (no bootstrap): what the app routes to the database right now.
          const routed = await pool.query<{ value: string }>(`select "value" from "db_routing" where "key" = 'tables'`).catch(() => ({ rows: [] as { value: string }[] }));
          const onDb = parseDbTables(routed.rows[0]?.value ?? "");
          return { version, migrationsApplied: applied.filter((id) => MIGRATIONS.some((m) => m.id === id)).length, migrationsTotal: MIGRATIONS.length, tablesOnDb: DB_TABLES.filter((t) => onDb.has(t.name)).length, tablesTotal: DB_TABLES.length };
        }
      : null,
    shiphero: {
      configured: () => shipheroConfigured(),
      ping: () => shipheroPing(),
      webhook: async () => {
        const [{ poWebhooks }, { shipheroWebhookUrl }, { secretInfo }] = await Promise.all([import("./shiphero-webhook"), import("./config"), import("./secrets")]);
        const [registered, info] = await Promise.all([poWebhooks((q, v) => shipheroGraphql(q, v)), secretInfo("shipheroWebhook")]);
        return { registered, url: shipheroWebhookUrl(), secretSet: info.set };
      },
    },
    quickbooks: { status: () => qbStatus(), ping: () => qbPing() },
    wise: {
      configured: async () => !!(await getSecret("wise")),
      ping: async () => {
        const w = await getWise();
        if (!w) throw new Error("No Wise token.");
        const profiles = await w.client.profiles();
        const id = await w.client.profileId(w.profileId);
        const p = profiles.find((x) => x.id === id);
        return `Connected to ${p?.name || `profile ${id}`}${w.env === "Sandbox" ? " (Wise sandbox)" : ""}.`;
      },
    },
    track17: {
      configured: async () => !!(await getSecret("track17")),
      quota: async () => {
        const c = await getTrack17();
        if (!c) throw new Error("No 17TRACK key.");
        return c.quota();
      },
    },
    apns: {
      config: async () => {
        const [{ apnsConfig }, { readSettings }] = await Promise.all([import("./phone/apns"), import("./records")]);
        const c = await apnsConfig((await readSettings(getDb())).values);
        return typeof c === "string" ? c : null;
      },
      ping: async () => {
        const [{ apnsConfig, apnsPing }, { readSettings }] = await Promise.all([import("./phone/apns"), import("./records")]);
        const c = await apnsConfig((await readSettings(getDb())).values);
        if (typeof c === "string") throw new Error(c);
        return apnsPing(c);
      },
    },
  };
}

/** ShipHero GraphQL for POs; a stand-in in demo mode that answers the three calls the PO send makes. */
export function getShipheroGql(): <T>(query: string, variables?: Record<string, unknown>) => Promise<T> {
  if (!demo()) return (q, v) => shipheroGraphql(q, v);
  return async <T,>(query: string, variables?: Record<string, unknown>) => {
    if (query.includes("Warehouses")) return { account: { data: { warehouses: [{ id: "V2FyZWhvdXNlOjE=", identifier: "OTW Warehouse" }] } } } as T;
    if (query.includes("Vendors")) return { vendors: { data: { edges: [] } } } as T;
    if (query.includes("query PurchaseOrder")) return { purchase_order: { data: { id: String(variables?.id ?? ""), po_number: "", fulfillment_status: "pending", tracking_number: "1ZDEMO0001", line_items: { edges: [] } } } } as T;
    const data = (variables?.data ?? {}) as { po_number?: string };
    return { purchase_order_create: { purchase_order: { id: `UHVyY2hhc2VPcmRlcjo${Date.now() % 100000}`, po_number: data.po_number ?? "" } } } as T;
  };
}

/** Whether ShipHero tokens are pasted (always in demo mode). */
export async function shipheroReady(): Promise<boolean> {
  return demo() ? true : shipheroConfigured();
}

/**
 * Wise for Finance → Invoices & payments. Null when no token is pasted. Demo mode answers from a
 * stand-in with three recipients that keeps transfers in memory (never reaches Wise).
 */
export async function getWise(): Promise<{ client: WiseClient; env: WiseEnv; profileId: string; sourceCurrency: string } | null> {
  const { values } = await readSettings(getDb());
  const env = wiseEnvOf(values["wise.env"]);
  const base = { env, profileId: values["wise.profileId"] ?? "", sourceCurrency: (values["wise.sourceCurrency"] || "USD").toUpperCase() };
  if (demo()) return { client: new WiseClient(demoWiseFetch()), ...base, env: "Sandbox" };
  const token = await getSecret("wise");
  return token ? { client: new WiseClient(wiseHttp(token, env)), ...base } : null;
}

let demoTransfers: Map<string, { status: string; body: Record<string, unknown> }> | null = null;
function demoWiseFetch(): WiseFetch {
  demoTransfers ??= new Map();
  const transfers = demoTransfers;
  const recipients = [
    { id: 70001, accountHolderName: "3PL Service Netherlands B.V.", currency: "EUR", type: "iban", details: { iban: "NL00DEMO0000004321" } },
    { id: 70002, accountHolderName: "Harbor Buckle Ltd.", currency: "USD", type: "swift_code", details: { accountNumber: "DEMO8812" } },
    { id: 70003, accountHolderName: "Northwind Webbing Co.", currency: "CNY", type: "chinese_alipay", details: { accountNumber: "DEMO5550" } },
  ];
  const rates: Record<string, number> = { EUR: 0.93, CNY: 7.1, USD: 1 };
  return async (method, path, body) => {
    if (path === "/v2/profiles") return [{ id: 5551, type: "BUSINESS", businessName: "Avant Climbing Innovations (demo)" }];
    if (path.startsWith("/v1/accounts")) {
      const cur = new URLSearchParams(path.split("?")[1] ?? "").get("currency");
      return recipients.filter((r) => !cur || r.currency === cur);
    }
    if (path.includes("/quotes")) {
      const b = body as { sourceCurrency: string; targetCurrency: string; targetAmount?: number; sourceAmount?: number };
      const rate = (rates[b.targetCurrency] ?? 1) / (rates[b.sourceCurrency] ?? 1);
      const target = b.targetAmount ?? Math.round((b.sourceAmount ?? 0) * rate * 100) / 100;
      const fee = Math.round((target / rate) * 0.0045 * 100) / 100 + 0.5;
      return { id: `demo-quote-${Date.now()}`, rate, sourceCurrency: b.sourceCurrency, targetCurrency: b.targetCurrency, paymentOptions: [{ payIn: "BALANCE", sourceAmount: Math.round((target / rate + fee) * 100) / 100, targetAmount: target, fee: { total: fee } }] };
    }
    if (path === "/v1/transfers" && method === "POST") {
      const b = body as { customerTransactionId: string; details: { reference: string } };
      const id = `9${String(Math.abs([...b.customerTransactionId].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))).slice(0, 8)}`;
      if (!transfers.has(id)) transfers.set(id, { status: "incoming_payment_waiting", body: { ...b, reference: b.details.reference } });
      const t = transfers.get(id)!;
      return { id, status: t.status, reference: b.details.reference };
    }
    const m = path.match(/^\/v1\/transfers\/([^/]+)(\/cancel)?$/);
    if (m) {
      const t = transfers.get(m[1]);
      if (!t) throw new Error("Wise GET transfer failed (404): not found");
      if (m[2]) t.status = "cancelled";
      return { id: m[1], status: t.status, reference: t.body.reference };
    }
    throw new Error(`Demo Wise doesn't answer ${method} ${path}`);
  };
}

/**
 * 17TRACK (live package tracking). Null until the API key is pasted in Settings → Connections. Demo mode
 * answers from a stand-in that never reaches 17TRACK.
 */
export async function getTrack17(): Promise<Track17Client | null> {
  if (demo()) return new Track17Client("demo", demoTrack17Fetch(), async () => undefined);
  const key = await getSecret("track17");
  return key ? new Track17Client(key) : null;
}

function demoTrack17Fetch(): Track17Fetch {
  const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ code: 0, data }) });
  return async (url, init) => {
    const items = JSON.parse(init.body) as { number: string }[] | Record<string, never>;
    if (url.endsWith("/getquota")) return ok({ quota_total: 200, quota_used: 12, quota_remain: 188 });
    const list = Array.isArray(items) ? items : [];
    if (url.endsWith("/register")) return ok({ accepted: list.map((i) => ({ number: i.number, carrier: 21051 })), rejected: [] });
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 19) + "Z";
    return ok({
      accepted: list.map((i, k) => ({
        number: i.number,
        carrier: 21051,
        track_info: {
          latest_status: { status: k % 2 ? "Delivered" : "InTransit", sub_status: k % 2 ? "Delivered_Other" : "InTransit_Other" },
          latest_event: { time_iso: day(k % 2 ? 1 : 0), description: k % 2 ? "Delivered, In/At Mailbox" : "Departed USPS Regional Facility", location: k % 2 ? "BOULDER, CO 80301" : "DENVER CO DISTRIBUTION CENTER" },
          time_metrics: { estimated_delivery_date: { from: k % 2 ? null : day(-1), to: k % 2 ? null : day(-2) } },
          milestone: k % 2 ? [{ key_stage: "Delivered", time_iso: day(1) }] : [],
          tracking: { providers: [{ provider: { name: "USPS" }, events: [{ time_iso: day(2), description: "Accepted at USPS Origin Facility", location: "SALT LAKE CITY, UT 84101" }] }] },
        },
      })),
      rejected: [],
    });
  };
}
