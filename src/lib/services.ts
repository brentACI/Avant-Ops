/**
 * Shopify and email for server code (pages, actions). In demo mode
 * (`npm run dev:demo`) they're the pretend store and an in-memory outbox.
 */
import { getDb } from "./sheets";
import { createShopifyClient, shopifyConfigured, type ShopifyClient } from "./shopify";
import { GmailMailer, MemoryMailer, type Mailer } from "./mail";
import type { JobDeps } from "./jobs";

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";

let demoClient: ShopifyClient | undefined;
let demoMailer: MemoryMailer | undefined;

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

/** What's connected, for the Jobs page. */
export function connections() {
  return {
    shopify: demo() || shopifyConfigured(),
    email: demo() || !!process.env.MAIL_FROM,
    demo: demo(),
  };
}

export function jobDeps(sendEmail = true): JobDeps {
  return { db: getDb(), shopify: getShopify, mailer: sendEmail ? getMailer() : null };
}
