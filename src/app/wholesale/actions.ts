"use server";

import { refresh } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { getShopify } from "@/lib/services";
import { readSettings, saveRecord, saveRecordEdits } from "@/lib/records";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { addDays, addNote, followUpDays } from "@/lib/sales";
import { syncWholesale } from "@/lib/jobs/wholesale-sync";
import { trackSamples } from "@/lib/jobs/sales-samples";
import { customerByEmail, sendSampleBox } from "@/lib/sales-shopify";
import { isAmbiguous } from "@/lib/cs/shopify-ops";
import { SHOP_STATUSES, shops } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";

export interface SalesResult {
  ok: boolean;
  message: string;
  url?: string | null;
}

const NO_USER: SalesResult = { ok: false, message: "Your role can't change shops. Ask an Avant HQ admin for Sales (Edit)." };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const who = (email: string) => email.split("@")[0];

async function findShop(id: string): Promise<SheetRecord | null> {
  const rows = await getDb().readTableIfExists(shops);
  return rows.find((r) => r.values.id === id) ?? null;
}

/**
 * Logs a touch (email, call, visit): sets Last Touch to today, the status and next step, the
 * follow-up date (default: today + Settings → Wholesale days), and puts a dated line on the notes.
 */
export async function logTouchAction(_prev: SalesResult | null, form: FormData): Promise<SalesResult> {
  const user = await getCurrentUser("outreach.edit");
  if (!user) return NO_USER;
  try {
    const shop = await findShop(String(form.get("id")));
    if (!shop) return { ok: false, message: "That shop isn't in the list anymore. Reload the page." };
    const db = getDb();
    const today = todayIso(reportTimeZone());
    const status = String(form.get("status") ?? "");
    const note = String(form.get("note") ?? "").trim();
    const next = String(form.get("nextAction") ?? "").trim();
    const settled = status === "Active Account" || status === "Closed";
    const fu = String(form.get("followUp") ?? "").trim() || (settled ? "" : addDays(today, followUpDays((await readSettings(db)).values)));
    if (!(SHOP_STATUSES as readonly string[]).includes(status)) return { ok: false, message: "Pick a status." };
    const changes: Record<string, CellValue> = {
      status,
      lastTouch: today,
      nextAction: next || null,
      followUp: fu || null,
      updatedAt: today,
      updatedBy: user.email,
    };
    if (note) changes.notes = addNote(shop.values.notes, `${today} ${who(user.email)}: ${note}`);
    const warning = await saveRecord(db, user.email, shops, shop, changes);
    refresh();
    return { ok: !warning, message: warning ?? `Logged.${fu ? ` Follow up on ${fu}.` : ""}` };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/**
 * Sends the sample box: a $0 Shopify order of the Settings kit to the shop, then marks the shop
 * "Sample Box Sent" with today's date and a follow-up. The draft is saved on the shop first, so
 * pressing again after a failure finishes that order instead of creating a second one.
 */
export async function sendSampleAction(_prev: SalesResult | null, form: FormData): Promise<SalesResult> {
  const user = await getCurrentUser("outreach.edit");
  if (!user) return NO_USER;
  const db = getDb();
  let shop = await findShop(String(form.get("id"))).catch(() => null);
  if (!shop) return { ok: false, message: "That shop isn't in the list anymore. Reload the page." };
  if (shop.values.sampleOrder && !shop.values.sampleDraftId && form.get("again") !== "1")
    return { ok: false, message: `A sample box already went out (${shop.values.sampleOrder}). Tick "Send another" to send a second one.` };
  if (form.get("again") === "1" && shop.values.sampleOrder) {
    // A deliberate second box starts fresh.
    await saveRecord(db, user.email, shops, shop, { sampleDraftId: null });
    shop = { ...shop, values: { ...shop.values, sampleDraftId: null } };
  }
  const { values: settings } = await readSettings(db);
  const today = todayIso(reportTimeZone());
  try {
    const r = await sendSampleBox(getShopify(), shop.values, settings, async (draftId) => {
      await saveRecord(db, user.email, shops, shop!, { sampleDraftId: draftId });
    });
    const fresh = (await findShop(String(shop.values.id))) ?? shop;
    const fu = addDays(today, followUpDays(settings));
    const warning = await saveRecord(db, user.email, shops, fresh, {
      sampleDraftId: null,
      sampleOrder: r.orderName ?? "created",
      sampleOrderId: r.orderId,
      sampleStatus: "Ordered",
      sampleDelivered: null,
      sampleSent: today,
      status: SHOP_STATUSES.indexOf(String(fresh.values.status) as (typeof SHOP_STATUSES)[number]) > SHOP_STATUSES.indexOf("Sample Box Sent") ? (fresh.values.status as string) : "Sample Box Sent",
      lastTouch: today,
      nextAction: "Email the buyer once the sample box is delivered",
      followUp: fu,
      notes: addNote(fresh.values.notes, `${today} ${who(user.email)}: sample box sent, order ${r.orderName ?? "(see Shopify)"}`),
      updatedAt: today,
      updatedBy: user.email,
    });
    refresh();
    return { ok: true, message: `Sample box ordered: ${r.orderName ?? "order created"} at $0. Follow-up set for ${fu}.${warning ? ` ${warning}` : ""}`, url: r.url };
  } catch (e) {
    refresh();
    const unclear = isAmbiguous(e);
    return {
      ok: false,
      message: unclear
        ? `Shopify didn't answer clearly (${msg(e)}). Check Shopify's draft orders before pressing again; pressing again finishes the same draft, it won't make a second order.`
        : `No order was made: ${msg(e)}`,
    };
  }
}

/**
 * Looks every shop (or one) up in Shopify by its emails and saves its customer, lifetime orders
 * and spend. One write for all shops.
 */
export async function refreshShopifyAction(_prev: SalesResult | null, form: FormData): Promise<SalesResult> {
  const user = await getCurrentUser("outreach.edit");
  if (!user) return NO_USER;
  try {
    const db = getDb();
    const only = String(form.get("id") ?? "");
    // The whole list: the same sync as the morning job (links, totals, new wholesale customers).
    if (!only) {
      const message = `${await syncWholesale(db, getShopify(), user.email)} ${await trackSamples(db, getShopify())}`;
      refresh();
      return { ok: !/couldn't|failed/i.test(message), message };
    }
    const rows = (await db.readTableIfExists(shops)).filter((r) => !only || r.values.id === only);
    const shop = getShopify();
    const now = new Date().toISOString();
    const edits: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
    let found = 0;
    for (const r of rows) {
      const emails = [r.values.email, r.values.billingEmail].flatMap((e) => String(e ?? "").split(/[,;\s]+/)).filter((e) => e.includes("@"));
      if (!emails.length) continue;
      let c = null;
      for (const e of emails) if (!c) c = await customerByEmail(shop, e);
      if (c) found++;
      edits.push({
        record: r,
        changes: c
          ? { shopifyCustomerId: c.id, totalOrders: c.orders, totalSpent: Math.round(c.spent * 100) / 100, shopifyCheckedAt: now }
          : { shopifyCheckedAt: now },
      });
    }
    const { changed, warning } = await saveRecordEdits(db, user.email, shops, edits, "Shopify totals");
    refresh();
    return {
      ok: !warning,
      message: warning ?? `Checked ${edits.length} shop${edits.length === 1 ? "" : "s"} with an email: ${found} found in Shopify, ${changed} updated.`,
    };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
