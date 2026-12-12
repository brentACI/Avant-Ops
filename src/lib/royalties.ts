/**
 * Monthly royalties (Brent, 2026-12-11). After each month ends, the morning run works out every license
 * deal's royalty for that month and puts it in Invoices to pay as a Royalty bill, with the reconciliation
 * kept on the bill. When Wise reports the bill paid, the licensor gets ONE email: a short summary in the
 * body and a PDF statement (page 1 the payment, page 2 the reconciliation). Never emailed twice.
 */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { bills, products, vendors } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { SheetsDb } from "./sheets";
import type { ShopifyClient } from "./shopify";
import type { Mailer } from "./mail";
import { saveRecord } from "./records";
import { readBills, type Bill } from "./bills";
import { cogsMap, dealSkus, fetchRoyaltyLines, periodRange, readDeals, royaltyBill, royaltyReport } from "./licensing";
import { vendorEmails } from "./po-email";

/** Last month as YYYY-MM, from today's date (YYYY-MM-DD). */
export function lastMonthKey(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/**
 * Adds last month's Royalty bill for each deal that was live that month and doesn't have one yet. A month
 * with nothing owed is saved as an Ignored bill ($0) so the history is complete and it isn't worked out again.
 */
export async function monthlyRoyalties(db: SheetsDb, shopify: ShopifyClient, today: string, now = new Date()): Promise<string> {
  const deals = await readDeals(db);
  if (!deals.length) return "No license deals.";
  const period = periodRange(lastMonthKey(today), today);
  const live = deals.filter((d) => (!d.startDate || d.startDate <= period.to) && (!d.endDate || d.endDate >= period.from));
  const have = new Set((await readBills(db).catch(() => [])).map((b) => b.id));
  const todo = live.filter((d) => !have.has(`ROY-${d.id}-${period.key}`));
  if (!todo.length) return `${period.label} royalties already worked out.`;
  const [prods, vendorRows] = await Promise.all([db.readTableIfExists(products), db.readTable(vendors)]);
  const allSkus = prods.map((p) => String(p.values.sku ?? "")).filter(Boolean);
  const skus = [...new Set(todo.flatMap((d) => dealSkus(d, allSkus)))];
  const lines = await fetchRoyaltyLines(shopify, period.from, period.to, skus);
  const report = royaltyReport(todo, lines, cogsMap(prods.map((p) => p.values)));
  const rows = report.map((r) => {
    const recipient = String(vendorRows.find((v) => String(v.values.name ?? "").trim() === r.deal.licensor)?.values.wiseRecipient ?? "");
    const row = royaltyBill(r, period, recipient, "Monthly royalties (HQ)", now);
    return r.royalty > 0 ? row : { ...row, status: "Ignored", note: `Nothing owed for ${period.label} (net sales $${r.net.toFixed(2)}).` };
  });
  await db.ensureTables([bills]);
  await db.appendRows(bills, rows);
  const owed = report.filter((r) => r.royalty > 0);
  return owed.length
    ? `${period.label} royalties added to Invoices to pay: ${owed.map((r) => `${r.deal.licensor} $${r.royalty.toFixed(2)}`).join(", ")}.`
    : `${period.label}: no royalties owed.`;
}

const money = (n: number, cur = "USD") => `${cur === "USD" ? "$" : ""}${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur === "USD" ? "" : ` ${cur}`}`;

/** The one email to the licensor once the royalty is paid. */
export function royaltyEmail(b: Bill, company: string, signer: string): { subject: string; html: string } {
  const period = b.invoiceNumber.replace(/^Royalty\s*/i, "") || b.invoiceDate.slice(0, 7);
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const summary = b.detail.split("\n").filter((l) => /^(Orders:|Collected:|Royalty:)/.test(l));
  const html = `<p>Hi,</p>
<p>Your ${esc(company)} royalty for ${esc(period)} has been paid: <strong>${esc(money(b.amount, b.currency))}</strong>${b.paidAt ? ` on ${esc(b.paidAt.slice(0, 10))}` : ""}, through Wise${b.wiseTransfer ? ` (transfer ${esc(b.wiseTransfer)})` : ""}.</p>
${summary.length ? `<p>${summary.map(esc).join("<br>")}</p>` : ""}
<p>The attached statement has the payment on page 1 and the full reconciliation by SKU on page 2.</p>
<p>Thanks,<br>${esc(signer)}<br>${esc(company)}</p>`;
  return { subject: `${company} royalty statement: ${period}`, html };
}

/** Two pages: the payment, then the reconciliation text. */
export async function royaltyStatementPdf(b: Bill, company: string): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);
  const red = rgb(0.765, 0.035, 0.122);
  const W = 612, H = 792, M = 54;
  const period = b.invoiceNumber.replace(/^Royalty\s*/i, "") || b.invoiceDate.slice(0, 7);

  const p1 = pdf.addPage([W, H]);
  p1.drawText(company, { x: M, y: H - M - 6, size: 18, font: bold, color: red });
  p1.drawText(`Royalty statement: ${period}`, { x: M, y: H - M - 40, size: 16, font: bold });
  const rows: [string, string][] = [
    ["Paid to", b.payee],
    ["Period", period],
    ["Amount", money(b.amount, b.currency)],
    ["Status", b.status === "Paid" ? `Paid${b.paidAt ? ` on ${b.paidAt.slice(0, 10)}` : ""}` : b.status],
    ["Paid through", b.wiseTransfer ? `Wise, transfer ${b.wiseTransfer}` : "Wise"],
    ["Basis", b.note || ""],
  ];
  let y = H - M - 84;
  for (const [k, v] of rows) {
    p1.drawText(k, { x: M, y, size: 11, font: bold });
    for (const line of wrap(v, 70)) {
      p1.drawText(line, { x: M + 110, y, size: 11, font });
      y -= 16;
    }
    y -= 6;
  }
  p1.drawText("Page 2: reconciliation by SKU.", { x: M, y: y - 10, size: 10, font, color: rgb(0.4, 0.4, 0.4) });
  p1.drawText("Page 1 of 2", { x: W - M - 60, y: M - 20, size: 9, font, color: rgb(0.4, 0.4, 0.4) });

  let page = pdf.addPage([W, H]);
  let pageNo = 2;
  y = H - M;
  page.drawText("Reconciliation", { x: M, y, size: 14, font: bold });
  y -= 26;
  for (const raw of (b.detail || "No reconciliation saved on this bill.").split("\n")) {
    for (const line of wrap(raw, 88)) {
      if (y < M) {
        page = pdf.addPage([W, H]);
        pageNo++;
        y = H - M;
      }
      page.drawText(line.replace(/[^\x20-\x7E]/g, "-"), { x: M, y, size: 9.5, font: mono });
      y -= 13;
    }
  }
  if (pageNo === 2) page.drawText("Page 2 of 2", { x: W - M - 60, y: M - 20, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  return pdf.save();
}

function wrap(text: string, width: number): string[] {
  if (text.length <= width) return [text];
  const out: string[] = [];
  let cur = "";
  const indent = text.match(/^\s*/)?.[0] ?? "";
  for (const w of text.trim().split(/\s+/)) {
    if ((cur + " " + w).trim().length > width - indent.length) {
      out.push(indent + cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) out.push(indent + cur);
  return out;
}

/**
 * Emails each paid Royalty bill's statement to its licensor, once (Statement Sent At). Needs the PO mailbox
 * (po@, never support@) and an email on the licensor's vendor row; otherwise it says why and tries tomorrow.
 */
export async function sendRoyaltyStatements(db: SheetsDb, mailer: Mailer | null, settings: Record<string, string>, email = "royalties@hq"): Promise<string> {
  const due = (await readBills(db).catch(() => [])).filter((b) => b.kind === "Royalty" && b.status === "Paid" && !b.notifiedAt && b.record);
  if (!due.length) return "";
  if (!mailer) return `${due.length} paid royalt${due.length === 1 ? "y" : "ies"} waiting to email: the po@ mailbox isn't set up (SETUP §13).`;
  const vendorRows = await db.readTable(vendors);
  const company = settings["company.name"] || "Avant Climbing";
  const sent: string[] = [];
  const skipped: string[] = [];
  for (const b of due) {
    const v = vendorRows.find((r) => String(r.values.name ?? "").trim() === b.payee.trim())?.values ?? ({} as Record<string, CellValue>);
    const to = vendorEmails(v);
    if (!to.length) {
      skipped.push(`${b.payee} (no email on the vendor row)`);
      continue;
    }
    const { subject, html } = royaltyEmail(b, company, company);
    const pdf = await royaltyStatementPdf(b, company);
    const cc = settings["company.email"] && !to.includes(settings["company.email"]) ? [settings["company.email"]] : [];
    await mailer.send({ to, cc, subject, html, fromName: company, attachments: [{ filename: `${subject.replace(/[^\w .-]+/g, "")}.pdf`, mimeType: "application/pdf", content: Buffer.from(pdf) }] });
    await saveRecord(db, email, bills, b.record!, { notifiedAt: new Date().toISOString() }, { status: "Paid" });
    sent.push(`${b.payee} (${b.invoiceNumber})`);
  }
  return [sent.length ? `Royalty statements emailed: ${sent.join(", ")}.` : "", skipped.length ? `Not emailed: ${skipped.join(", ")}.` : ""].filter(Boolean).join(" ");
}
