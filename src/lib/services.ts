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
export function connections() {
  return {
    shopify: demo() || shopifyConfigured(),
    email: demo() || !!process.env.MAIL_FROM,
    deskMail: demo() || !!(process.env.CS_MAILBOX || process.env.MAIL_FROM),
    claude: demo() || claudeConfigured(),
    demo: demo(),
  };
}

export function jobDeps(sendEmail = true): JobDeps {
  return { db: getDb(), shopify: getShopify, mailer: sendEmail ? getMailer() : null, deskMail: getDeskMail, ask: getAsk() };
}
