/** Server-side reads for the Marketing tab: the weekly rows, settings, and live Shopify numbers for a week. */
import { marketingWeekly } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import { readSettings } from "./records";
import { getShopify } from "./services";
import { fetchCustomerIdsWithTag, fetchMarketingOrders } from "./shopify";
import { reportTimeZone, shiftDate } from "./reports";
import { retailWeek, weekEnd, type RetailWeek } from "./marketing";

export async function loadMarketing(db: SheetsDb): Promise<{ rows: SheetRecord[]; settings: Record<string, string> }> {
  const [rows, { values }] = await Promise.all([db.readTableIfExists(marketingWeekly), readSettings(db)]);
  return { rows, settings: values };
}

/** Retail sales, orders, first-time customers and AOV for one week, live from Shopify. */
export async function shopifyWeek(weekStart: string, settings: Record<string, string>): Promise<RetailWeek> {
  const client = getShopify();
  // A day of slack each side; retailWeek keeps only the week's days in the report time zone.
  const [orders, wholesale] = await Promise.all([
    fetchMarketingOrders(client, shiftDate(weekStart, -1), shiftDate(weekEnd(weekStart), 1)),
    fetchCustomerIdsWithTag(client, settings["shopify.wholesaleTag"] ?? ""),
  ]);
  return retailWeek(orders, wholesale, weekStart, reportTimeZone());
}
