/**
 * "Email PO to vendor" (roadmap 23 step 1): the PO as an HTML email, with a reply-back checklist, so the
 * vendor's commitments (quantities, price, ready date, payment) arrive in email where the app can
 * follow them instead of in a chat.
 */
import type { CellValue } from "@/schema/types";
import { fmtMoney, fmtNum, lineTotals, sumTotals } from "./po";

type Values = Record<string, CellValue>;

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const br = (v: unknown) => esc(v).replace(/\r?\n/g, "<br>");

export interface PoEmailInput {
  poNumber: string;
  lines: Values[];
  vendor: Values;
  settings: Record<string, string>;
  /** Who's sending, for the sign-off. */
  senderName: string;
  senderTitle?: string;
}

/** Vendor email addresses from the vendor's Email field (may hold several, split by , ; or spaces). */
export function vendorEmails(vendor: Values): string[] {
  return String(vendor.email ?? "")
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e));
}

export function poEmailSubject(poNumber: string, company: string): string {
  return `Purchase order PO${poNumber} from ${company || "Avant Climbing"}`;
}

export function poEmailHtml(p: PoEmailInput): string {
  const { poNumber, lines, vendor, settings } = p;
  const has = (k: string) => lines.some((l) => typeof l[k] === "number" && (l[k] as number) > 0);
  const shipTo = [
    has("usQty") && ["US warehouse", settings["warehouse.us"], "usQty"],
    has("nlQty") && ["EU warehouse (NL)", settings["warehouse.nl"], "nlQty"],
    has("officeQty") && ["US design office", settings["warehouse.office"], "officeQty"],
  ].filter(Boolean) as [string, string, string][];
  const split = shipTo.length > 1;
  const totals = sumTotals(lines);
  const shipping = lines.reduce((s, l) => s + (typeof l.shippingCost === "number" ? l.shippingCost : 0), 0);
  const arrival = lines.map((l) => lineTotals(l).expectedArrival ?? "").sort().pop() || "";
  const methods = [...new Set(lines.map((l) => String(l.shippingMethod ?? "")).filter(Boolean))].join(", ");
  const contact = String(vendor.contactName ?? "").trim().split(/\s+/)[0] || "there";
  const td = 'style="border:1px solid #ccc;padding:4px 8px"';
  const tdn = 'style="border:1px solid #ccc;padding:4px 8px;text-align:right"';
  const head = ["SKU", "Product", "Barcode", ...(split ? shipTo.map(([l]) => `${l.split(" ")[0]} qty`) : []), split ? "Total qty" : "Qty", "Case qty", "Unit cost", "Total (USD)"];
  const rows = lines
    .map((l) => {
      const t = lineTotals(l);
      const per = split ? shipTo.map(([, , k]) => `<td ${tdn}>${fmtNum(l[k])}</td>`).join("") : "";
      return `<tr><td ${td}>${esc(l.sku)}</td><td ${td}>${esc(l.productName)}</td><td ${td}>${esc(l.unitBarcode)}</td>${per}<td ${tdn}>${fmtNum(t.orderQty)}</td><td ${tdn}>${fmtNum(l.caseQty)}</td><td ${tdn}>${fmtMoney(l.unitCost)}</td><td ${tdn}>${fmtMoney(t.subtotal)}</td></tr>`;
    })
    .join("");
  const ship = shipTo.map(([label, addr]) => `<p style="margin:4px 0"><strong>Ship to (${esc(label)}):</strong><br>${br(addr) || "(address to follow)"}</p>`).join("");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
<p>Hi ${esc(contact)},</p>
<p>Please find our purchase order <strong>PO${esc(poNumber)}</strong> below.</p>
<p><strong>Please reply to this email with:</strong></p>
<ol>
<li>Confirmation of the quantities and unit prices below (or any changes)</li>
<li>The date the goods will be ready</li>
<li>Your proforma invoice and payment details (deposit and balance)</li>
<li>The tracking number once it ships</li>
</ol>
<table style="border-collapse:collapse;margin:12px 0">
<tr>${head.map((h) => `<th ${td} bgcolor="#efefeb">${h}</th>`).join("")}</tr>
${rows}
<tr><td ${td} colspan="${head.length - 1}" align="right">Subtotal</td><td ${tdn}>${fmtMoney(totals.subtotal)}</td></tr>
${shipping ? `<tr><td ${td} colspan="${head.length - 1}" align="right">Shipping</td><td ${tdn}>${fmtMoney(shipping)}</td></tr>` : ""}
<tr><td ${td} colspan="${head.length - 1}" align="right"><strong>Total</strong></td><td ${tdn}><strong>${fmtMoney(totals.landed)}</strong></td></tr>
</table>
${ship}
${methods ? `<p style="margin:4px 0"><strong>Shipping method:</strong> ${esc(methods)}</p>` : ""}
${arrival ? `<p style="margin:4px 0"><strong>Needed by:</strong> ${esc(arrival)}</p>` : ""}
${vendor.paymentTerms ? `<p style="margin:4px 0"><strong>Payment terms:</strong> ${esc(vendor.paymentTerms)}</p>` : ""}
${settings["company.billTo"] ? `<p style="margin:4px 0"><strong>Bill to:</strong><br>${br(settings["company.billTo"])}</p>` : ""}
${settings["po.terms"] ? `<p><strong>Notes:</strong><br>${br(settings["po.terms"])}</p>` : ""}
${settings["po.requirements"] ? `<p><strong>PO requirements:</strong><br>${br(settings["po.requirements"])}</p>` : ""}
<p>Thank you!</p>
<p>${esc(p.senderName)}${p.senderTitle ? `<br>${esc(p.senderTitle)}` : ""}<br>${esc(settings["company.name"] || "Avant Climbing Innovations")}</p>
</div>`;
}
