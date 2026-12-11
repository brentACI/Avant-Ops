/**
 * Monthly VAT export: last month's NL-fulfilled orders as a CSV, emailed to Settings → VAT
 * recipients (CC the VAT broker once Brent is happy with it). Runs in the morning job on the first
 * mornings of a month until that month's export exists; "Run now" on the Jobs page sends it again.
 */
import { reports } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import type { Mailer } from "../mail";
import type { ShopifyClient } from "../shopify";
import { readSettings } from "../records";
import { escapeHtml, parseRecipients } from "../reports";
import { buildVatExport, fetchVatOrders, monthRange, previousMonth, VAT_TZ, vatCsv, vatFileName, type VatExport } from "../vat";

export const vatReportId = (month: string) => `vat-${month}`;

export async function buildVat(db: SheetsDb, shop: ShopifyClient, month: string): Promise<{ x: VatExport; csv: string; settings: Record<string, string> }> {
  const { values: settings } = await readSettings(db);
  const tz = settings["vat.timeZone"]?.trim() || VAT_TZ;
  const { start, end } = monthRange(month, tz);
  const orders = await fetchVatOrders(shop, settings["vat.tag"]?.trim() || "NL Fulfillment", start, end);
  const x = buildVatExport(orders, month, tz);
  return { x, csv: vatCsv(x, new Date(), tz), settings };
}

function emailHtml(x: VatExport, appUrl?: string): string {
  const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const list = (items: string[]) => escapeHtml(items.slice(0, 40).join(", ") + (items.length > 40 ? `, and ${items.length - 40} more` : ""));
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
<p>Attached: <strong>${escapeHtml(vatFileName(x.month))}</strong>, the VAT export for <strong>${escapeHtml(x.label)}</strong> (orders fulfilled from the NL warehouse).</p>
<p>${x.totals.orders} orders with a VAT invoice. Totals (mixed currencies, as in the old sheet): gross ${money(x.totals.gross)}, VAT ${money(x.totals.vat)}, net ${money(x.totals.net)}.</p>
${x.noInvoice.length ? `<p style="color:#666">Not in the file, no VAT invoice in Shopify (usually outside the EU): ${list(x.noInvoice)}.</p>` : ""}
${x.skipped.length ? `<p style="color:#666">Not in the file, not paid or cancelled: ${list(x.skipped)}.</p>` : ""}
${appUrl ? `<p style="color:#666">Download any month again: ${escapeHtml(appUrl)}/admin/vat</p>` : ""}
</div>`;
}

export async function vatExportJob(db: SheetsDb, shop: ShopifyClient, mailer: Mailer | null, now = new Date(), month?: string): Promise<string> {
  const m = month ?? previousMonth(now, VAT_TZ);
  const { x, csv, settings } = await buildVat(db, shop, m);
  const to = parseRecipients(settings["vat.to"] ?? "");
  const cc = parseRecipients(settings["vat.cc"] ?? "");
  let emailed = "";
  if (mailer && to.length) {
    await mailer.send({
      to,
      cc,
      subject: `Avant Climbing – VAT export ${x.label} (NL fulfilled)`,
      html: emailHtml(x, process.env.APP_URL),
      attachments: [{ filename: vatFileName(m), mimeType: "text/csv", content: csv }],
    });
    emailed = [...to, ...cc].join(", ");
  }
  await db.ensureTables([reports]);
  const values = { kind: "vat", period: x.label, createdAt: new Date().toISOString(), emailedTo: emailed, data: JSON.stringify({ totals: x.totals, noInvoice: x.noInvoice, skipped: x.skipped }) };
  const existing = (await db.readTable(reports)).find((r) => r.values.id === vatReportId(m));
  if (existing) await db.updateFields(reports, existing, values);
  else await db.appendRows(reports, [{ id: vatReportId(m), ...values }]);
  return `VAT export ${x.label}: ${x.totals.orders} orders, ${x.noInvoice.length} without a VAT invoice left out; ${emailed ? `emailed to ${emailed}` : to.length ? "not emailed (no mailer)" : "not emailed (set Settings → Monthly VAT export → Send to)"}.`;
}

/** True once last month's export has been emailed, so the morning job sends it only once. */
export async function vatDone(db: SheetsDb, now = new Date()): Promise<boolean> {
  const id = vatReportId(previousMonth(now, VAT_TZ));
  return (await db.readTableIfExists(reports)).some((r) => r.values.id === id && String(r.values.emailedTo ?? "").trim() !== "");
}
