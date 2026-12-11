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
import { sampleTracking } from "../sales-shopify";

export const SAMPLE_JOB_BY = "Sample tracking (job)";
export const DELIVERED_ACTION = "Email the buyer: did the sample box arrive? Ask what they think and share wholesale pricing";

export async function trackSamples(db: SheetsDb, shop: ShopifyClient): Promise<string> {
  const rows = await db.readTableIfExists(shops);
  const open = rows.filter((r) => r.values.sampleOrderId && !r.values.sampleDelivered && !SETTLED_STATUSES.has(String(r.values.status)));
  if (!open.length) return "No sample boxes on the way.";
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
    if (t.deliveredAt) {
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
  return `Checked ${open.length} sample box${open.length === 1 ? "" : "es"}: ${delivered} newly delivered (follow-up due), ${changed} updated.${warning ? ` ${warning}` : ""}`;
}
