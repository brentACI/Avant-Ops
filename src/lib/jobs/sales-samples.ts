/**
 * Sample box tracking (Brent, 2026-12-11): watch each sample order's fulfillment in Shopify, and
 * when it's delivered, make the follow-up email due (Settings → Wholesale: days after delivery).
 * Runs in the morning job; also "Check deliveries now" on the Wholesale tab.
 */
import { shops } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";
import type { SheetsDb } from "../sheets";
import type { ShopifyClient } from "../shopify";
import { readSettings, saveRecordEdits } from "../records";
import { reportTimeZone } from "../reports";
import { todayIso } from "../forms";
import { addDays, addNote, SETTLED_STATUSES } from "../sales";
import { matchPastSamples, pastSampleOrders, sampleTracking } from "../sales-shopify";

export const SAMPLE_JOB_BY = "Sample tracking (job)";
export const DELIVERED_ACTION = "Email the buyer: did the sample box arrive? Ask what they think and share wholesale pricing";

export async function trackSamples(db: SheetsDb, shop: ShopifyClient): Promise<string> {
  await db.ensureTables([shops]); // adds the Sample Tracking column the first time
  let rows = await db.readTableIfExists(shops);
  const linked = await linkPastSamples(db, shop, rows);
  if (linked) rows = await db.readTableIfExists(shops);
  // Still on the way, or delivered before its tracking link was saved.
  const open = rows.filter((r) => r.values.sampleOrderId && ((!r.values.sampleDelivered && !SETTLED_STATUSES.has(String(r.values.status))) || !r.values.sampleTracking));
  if (!open.length) return `No sample boxes on the way.${linked ? ` Linked ${linked} older sample box${linked === 1 ? "" : "es"} to Shopify.` : ""}`;
  const { values: settings } = await readSettings(db);
  const days = Math.max(0, Math.round(Number(settings["sales.deliveredFollowUpDays"] ?? 2)) || 0);
  const tz = reportTimeZone();
  const today = todayIso(tz);
  const found = await sampleTracking(shop, open.map((r) => String(r.values.sampleOrderId)));
  const edits: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  let delivered = 0;
  for (const r of open) {
    const t = found.get(String(r.values.sampleOrderId));
    if (!t) continue;
    const changes: Record<string, CellValue> = { sampleStatus: t.status };
    if (t.tracking && t.tracking !== r.values.sampleTracking) {
      changes.sampleTracking = t.tracking;
      if (!r.values.sampleDelivered && !t.deliveredAt)
        changes.notes = addNote(r.values.notes, `${today} Shopify: sample box ${r.values.sampleOrder ?? ""} shipped, tracking ${t.tracking}`.replace("  ", " "));
    }
    if (t.deliveredAt && !r.values.sampleDelivered) {
      const day = todayIso(tz, new Date(t.deliveredAt));
      Object.assign(changes, {
        sampleDelivered: day,
        followUp: addDays(day, days) < today ? today : addDays(day, days),
        nextAction: DELIVERED_ACTION,
        notes: addNote(r.values.notes, `${today} Shopify: sample box ${r.values.sampleOrder ?? ""} delivered ${day}`.replace("  ", " ")),
        updatedAt: today,
        updatedBy: SAMPLE_JOB_BY,
      });
      delivered++;
    }
    edits.push({ record: r, changes });
  }
  const { changed, warning } = await saveRecordEdits(db, SAMPLE_JOB_BY, shops, edits, "Sample tracking");
  const past = linked ? ` Linked ${linked} older sample box${linked === 1 ? "" : "es"} to Shopify.` : "";
  return `Checked ${open.length} sample box${open.length === 1 ? "" : "es"}: ${delivered} newly delivered (follow-up due), ${changed} updated.${past}${warning ? ` ${warning}` : ""}`;
}

/**
 * Shops with a sample box sent before the app (a date or "Sample Box Sent", no Shopify order) get
 * their order found by name and saved, so tracking picks them up. Delivered dates come from Shopify;
 * a box delivered before this ran doesn't move the follow-up date (that was handled by hand).
 */
async function linkPastSamples(db: SheetsDb, shop: ShopifyClient, rows: SheetRecord[]): Promise<number> {
  const need = rows.filter((r) => !r.values.sampleOrderId && (r.values.sampleSent || r.values.status === "Sample Box Sent"));
  if (!need.length) return 0;
  const matches = matchPastSamples(await pastSampleOrders(shop), need.map((r) => ({ id: String(r.values.id), name: String(r.values.name ?? "") })));
  if (!matches.size) return 0;
  const found = await sampleTracking(shop, [...matches.values()].map((o) => o.id));
  const tz = reportTimeZone();
  const edits = need.flatMap((r) => {
    const o = matches.get(String(r.values.id));
    if (!o) return [];
    const t = found.get(o.id);
    const changes: Record<string, CellValue> = {
      sampleOrderId: o.id,
      sampleOrder: o.name,
      sampleSent: r.values.sampleSent ?? todayIso(tz, new Date(o.createdAt)),
      ...(t ? { sampleStatus: t.status, sampleTracking: t.tracking } : {}),
      ...(t?.deliveredAt ? { sampleDelivered: todayIso(tz, new Date(t.deliveredAt)) } : {}),
    };
    return [{ record: r, changes }];
  });
  const { changed } = await saveRecordEdits(db, SAMPLE_JOB_BY, shops, edits, "Older sample boxes");
  return changed;
}
