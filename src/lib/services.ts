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
import { pgAvailable } from "./pg";
import { askClaudeJson, claudeConfigured, type AskJson } from "./cs/claude";
import type { DeskDeps } from "./cs/run";
import { delegatedGmailToken } from "./mail";
import { canStoreSecrets } from "./secrets";
import { DESK_MODEL, claudeClient } from "./cs/claude";
import { SHOPIFY_SCOPES, type CheckDeps } from "./connections";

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
  return { db: getDb(), shopify: getShopify, mailer: sendEmail ? getMailer() : null, alertMailer: getMailer(), deskMail: getDeskMail, ask: getAsk(), files: getFiles, checks: checkDeps, backupStore: getBackupStore, shiphero: demo() ? getShipheroGql() : undefined };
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
    shiphero: { configured: () => shipheroConfigured(), ping: () => shipheroPing() },
    quickbooks: { status: () => qbStatus(), ping: () => qbPing() },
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
