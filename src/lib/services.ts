/**
 * Shopify and email for server code (pages, actions). In demo mode
 * (`npm run dev:demo`) they're the pretend store and an in-memory outbox.
 */
import { getDb } from "./sheets";
import { createShopifyClient, shopifyConfigured, type ShopifyClient } from "./shopify";
import { GmailMailer, MemoryMailer, type Mailer } from "./mail";
import type { JobDeps } from "./jobs";
import { GmailDesk, type CsMail } from "./cs/gmail";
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

/** The customer service mailbox (Gmail with gmail.modify), or an in-memory inbox in demo mode. */
export function getDeskMail(): CsMail {
  if (demo()) {
    if (!demoDesk) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { demoInbox } = require("./cs/demo") as typeof import("./cs/demo");
      demoDesk = demoInbox();
    }
    return demoDesk;
  }
  return new GmailDesk();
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
  return { db: getDb(), shopify: getShopify, mail: getDeskMail };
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

export function jobDeps(sendEmail = true): JobDeps {
  return { db: getDb(), shopify: getShopify, mailer: sendEmail ? getMailer() : null, alertMailer: getMailer(), deskMail: getDeskMail, ask: getAsk(), checks: checkDeps };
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
  };
}
