/**
 * Fulfillment cost tracker (roadmap 18), NL first. Reads 3PL Service Netherlands invoices from email
 * (the UBL XML attachment when there is one; otherwise Claude reads the PDF), saves each line, and
 * compares invoiced fulfillment, customs and broker fees with what NL customers paid for shipping and
 * duties, per month.
 */
import { fulfillmentInvoiceLines, FULFILLMENT_CATEGORIES } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import type { ShopifyClient } from "./shopify";

export type Category = (typeof FULFILLMENT_CATEGORIES)[number];

export interface InvoiceLine {
  lineNo: number;
  description: string;
  quantity: number | null;
  unitPrice: number | null;
  amount: number;
  orderRef: string;
}

export interface ParsedInvoice {
  number: string;
  date: string;
  currency: string;
  lines: InvoiceLine[];
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`))?.[1]?.trim() ?? "";
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const numOrNull = (s: string) => (s.trim() === "" || !Number.isFinite(Number(s)) ? null : Number(s));

/** Reads a UBL 2.1 invoice (what 3PL NL's accounting system attaches as XML). Credit notes come out negative. */
export function parseUblInvoice(xml: string): ParsedInvoice {
  const body = xml.replace(/<(?:\w+:)?EmbeddedDocumentBinaryObject[\s\S]*?<\/(?:\w+:)?EmbeddedDocumentBinaryObject>/g, "");
  const credit = /<(?:\w+:)?CreditNote\b/.test(body);
  const lineTag = credit ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = credit ? "CreditedQuantity" : "InvoicedQuantity";
  const sign = credit ? -1 : 1;
  const head = body.split(new RegExp(`<(?:\\w+:)?${lineTag}\\b`))[0];
  const number = unxml(tag(head, "ID"));
  const date = tag(head, "IssueDate");
  const currency = tag(head, "DocumentCurrencyCode") || "EUR";
  const blocks = [...body.matchAll(new RegExp(`<(?:\\w+:)?${lineTag}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${lineTag}>`, "g"))].map((m) => m[1]);
  const lines = blocks.map((b, i) => {
    const item = tag(b, "Item");
    const amount = Number(tag(b, "LineExtensionAmount")) || 0;
    return {
      lineNo: Number(tag(b, "ID")) || i + 1,
      description: unxml(tag(item, "Name") || tag(item, "Description") || tag(b, "Note")),
      quantity: numOrNull(tag(b, qtyTag)),
      unitPrice: numOrNull(tag(tag(b, "Price"), "PriceAmount")),
      amount: Math.round(sign * amount * 100) / 100,
      orderRef: unxml(tag(b, "SalesOrderID")),
    };
  });
  if (!number || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("This doesn't look like a UBL invoice (no number or date).");
  return { number, date, currency, lines };
}

/** Which bucket a 3PL line goes in. Duties and import VAT are customs; clearance and advance-payment commission are broker fees. */
export function classify(description: string): Category {
  const d = description.toLowerCase();
  if (/import dut|\bduty\b|\bduties\b|douane|invoerrecht|customs dut|import vat|import btw/.test(d)) return "Customs";
  if (/commission|broker|clearance|inklaring|declaration|aangifte|customs fee|customs clearance/.test(d)) return "Broker";
  if (/pick|pack|label|shipping|postage|parcel|fulfil|storage|opslag|handling|order|return|retour|inbound|receiv|pallet|dhl|ups|postnl|gls|dpd|fedex|freight|transport|surcharge|toeslag|fuel|material/.test(d)) return "Fulfillment";
  return "Other";
}

export const CLAUDE_INVOICE_SYSTEM = `You read invoices from a Dutch 3PL warehouse (3PL Service Netherlands B.V.) for Avant Climbing.
Return only JSON: {"number": "...", "date": "YYYY-MM-DD", "currency": "EUR", "lines": [{"lineNo": 1, "description": "...", "quantity": 1, "unitPrice": 2.5, "amount": 2.5, "orderRef": ""}]}.
Copy every invoice line exactly as printed, amounts excluding VAT, with a minus sign for credits. orderRef is any order or sales order number printed on the line, else "".
Never invent lines or totals. If the document isn't an invoice, return {"number": "", "lines": []}.`;

/** Checks what Claude returned for a PDF invoice. */
export function checkClaudeInvoice(raw: unknown): ParsedInvoice | null {
  const r = raw as Partial<ParsedInvoice> | null;
  if (!r || typeof r.number !== "string" || !r.number || typeof r.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.date) || !Array.isArray(r.lines) || !r.lines.length) return null;
  const lines = r.lines
    .map((l, i) => ({
      lineNo: Number(l?.lineNo) || i + 1,
      description: String(l?.description ?? "").slice(0, 300),
      quantity: l?.quantity == null ? null : Number(l.quantity),
      unitPrice: l?.unitPrice == null ? null : Number(l.unitPrice),
      amount: Math.round(Number(l?.amount) * 100) / 100,
      orderRef: String(l?.orderRef ?? ""),
    }))
    .filter((l) => Number.isFinite(l.amount));
  return lines.length ? { number: r.number, date: r.date, currency: String(r.currency || "EUR").toUpperCase().slice(0, 3), lines } : null;
}

export interface MailFile {
  name: string;
  type: string;
  data: Buffer;
}

export interface InvoiceMail {
  search(query: string, max: number): Promise<string[]>;
  /** Message ids in a thread. */
  thread(threadId: string): Promise<{ id: string }[]>;
  files(messageId: string): Promise<MailFile[]>;
}

export type ReadPdf = (system: string, prompt: string, pdf: Buffer) => Promise<unknown>;

/**
 * Imports new 3PL NL invoices: every invoice number not yet saved. XML first; a PDF alone is read by
 * Claude when it's connected, otherwise it's listed as skipped. Returns a summary for the job log.
 */
export async function importNlInvoices(deps: { db: SheetsDb; mail: InvoiceMail; readPdf?: ReadPdf; query: string; max?: number; now?: Date }): Promise<string> {
  const { db, mail } = deps;
  await db.ensureTables([fulfillmentInvoiceLines]);
  const have = new Set((await db.readTable(fulfillmentInvoiceLines)).map((r) => `${r.values.warehouse}|${r.values.invoiceNumber}`));
  const importedAt = (deps.now ?? new Date()).toISOString();
  const added: string[] = [];
  const skipped: string[] = [];
  let lineCount = 0;
  const threads = await mail.search(deps.query, deps.max ?? 100);
  for (const t of threads) {
    for (const m of await mail.thread(t)) {
      const files = await mail.files(m.id);
      const xmls = files.filter((f) => /\.xml$/i.test(f.name) || /xml/.test(f.type));
      const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) && /factuur|invoice/i.test(f.name));
      const parsed: { inv: ParsedInvoice; source: string }[] = [];
      for (const x of xmls) {
        try {
          parsed.push({ inv: parseUblInvoice(x.data.toString("utf8")), source: "xml" });
        } catch {
          /* not an invoice XML */
        }
      }
      if (!parsed.length) {
        for (const p of pdfs) {
          const numberInName = p.name.match(/(\d{5,})/)?.[1];
          if (numberInName && have.has(`NL|${numberInName}`)) continue;
          if (!deps.readPdf) {
            skipped.push(`${p.name} (PDF only; connect Claude to read it)`);
            continue;
          }
          try {
            const inv = checkClaudeInvoice(await deps.readPdf(CLAUDE_INVOICE_SYSTEM, `Read this invoice PDF (${p.name}).`, p.data));
            if (inv) parsed.push({ inv, source: "pdf (Claude)" });
            else skipped.push(`${p.name} (Claude couldn't read it as an invoice)`);
          } catch (e) {
            skipped.push(`${p.name} (${e instanceof Error ? e.message : String(e)})`);
          }
        }
      }
      for (const { inv, source } of parsed) {
        const key = `NL|${inv.number}`;
        if (have.has(key)) continue;
        have.add(key);
        await db.appendRows(
          fulfillmentInvoiceLines,
          inv.lines.map((l) => ({
            id: `NL-${inv.number}-${l.lineNo}`,
            warehouse: "NL",
            invoiceNumber: inv.number,
            invoiceDate: inv.date,
            lineNo: l.lineNo,
            description: l.description,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            amount: l.amount,
            currency: inv.currency,
            category: classify(l.description),
            orderRef: l.orderRef,
            source,
            gmailId: m.id,
            importedAt,
          })),
        );
        added.push(inv.number);
        lineCount += inv.lines.length;
      }
    }
  }
  const head = added.length ? `Imported ${added.length} 3PL NL invoice${added.length === 1 ? "" : "s"} (${lineCount} lines): ${added.join(", ")}.` : "No new 3PL NL invoices.";
  return skipped.length ? `${head} Skipped: ${skipped.join("; ")}.` : head;
}

export interface NlOrder {
  name: string;
  createdAt: string;
  subtotal: number;
  shipping: number;
  duties: number;
  country: string;
}

const NL_ORDERS = `query NlOrders($q: String!, $cursor: String) {
  orders(first: 250, after: $cursor, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name createdAt cancelledAt test
      currentSubtotalPriceSet { shopMoney { amount } }
      totalShippingPriceSet { shopMoney { amount } }
      currentTotalDutiesSet { shopMoney { amount } }
      shippingAddress { countryCodeV2 }
    }
  }
}`;

/** NL-fulfilled orders (by tag) created in [start, end). Cancelled and test orders are left out. */
export async function fetchNlOrders(shop: ShopifyClient, tagName: string, start: string, end: string): Promise<NlOrder[]> {
  const q = `tag:${JSON.stringify(tagName)} created_at:>=${start} created_at:<${end}`;
  const out: NlOrder[] = [];
  let cursor: string | null = null;
  type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { name: string; createdAt: string; cancelledAt: string | null; test: boolean; currentSubtotalPriceSet: { shopMoney: { amount: string } } | null; totalShippingPriceSet: { shopMoney: { amount: string } } | null; currentTotalDutiesSet: { shopMoney: { amount: string } } | null; shippingAddress: { countryCodeV2: string } | null }[] } };
  for (let page = 0; page < 40; page++) {
    const d: Page = await shop.graphql<Page>(NL_ORDERS, { q, cursor });
    for (const o of d.orders.nodes) {
      if (o.cancelledAt || o.test) continue;
      out.push({
        name: o.name,
        createdAt: o.createdAt,
        subtotal: Number(o.currentSubtotalPriceSet?.shopMoney.amount ?? 0),
        shipping: Number(o.totalShippingPriceSet?.shopMoney.amount ?? 0),
        duties: Number(o.currentTotalDutiesSet?.shopMoney.amount ?? 0),
        country: o.shippingAddress?.countryCodeV2 ?? "",
      });
    }
    if (!d.orders.pageInfo.hasNextPage) break;
    cursor = d.orders.pageInfo.endCursor;
  }
  return out;
}

export interface MonthRow {
  month: string;
  orders: number;
  gross: number;
  collectedShipping: number;
  collectedDuties: number;
  invoicedFulfillmentEur: number;
  invoicedCustomsEur: number;
  invoicedBrokerEur: number;
  invoicedOtherEur: number;
  invoicedUsd: number;
  shippingRatio: number | null;
  dutiesRatio: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const monthOf = (iso: string, timeZone: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-CA", { timeZone }).slice(0, 7);

/**
 * Per month: NL orders and what they collected, against invoiced 3PL costs (by invoice date). Amounts
 * not in EUR or USD are left out of the EUR columns. USD estimates use one rate (Settings).
 */
export function monthlyNl(orders: NlOrder[], lines: { invoiceDate: string; amount: number; currency: string; category: Category }[], eurUsd: number, timeZone = "Europe/Amsterdam"): MonthRow[] {
  const by = new Map<string, MonthRow>();
  const row = (m: string) => {
    let r = by.get(m);
    if (!r) by.set(m, (r = { month: m, orders: 0, gross: 0, collectedShipping: 0, collectedDuties: 0, invoicedFulfillmentEur: 0, invoicedCustomsEur: 0, invoicedBrokerEur: 0, invoicedOtherEur: 0, invoicedUsd: 0, shippingRatio: null, dutiesRatio: null }));
    return r;
  };
  for (const o of orders) {
    const r = row(monthOf(o.createdAt, timeZone));
    r.orders++;
    r.gross += o.subtotal;
    r.collectedShipping += o.shipping;
    r.collectedDuties += o.duties;
  }
  for (const l of lines) {
    const r = row(l.invoiceDate.slice(0, 7));
    const eur = l.currency === "EUR" ? l.amount : l.currency === "USD" ? l.amount / eurUsd : 0;
    if (l.category === "Fulfillment") r.invoicedFulfillmentEur += eur;
    else if (l.category === "Customs") r.invoicedCustomsEur += eur;
    else if (l.category === "Broker") r.invoicedBrokerEur += eur;
    else r.invoicedOtherEur += eur;
  }
  for (const r of by.values()) {
    for (const k of ["gross", "collectedShipping", "collectedDuties", "invoicedFulfillmentEur", "invoicedCustomsEur", "invoicedBrokerEur", "invoicedOtherEur"] as const) r[k] = r2(r[k]);
    r.invoicedUsd = r2((r.invoicedFulfillmentEur + r.invoicedCustomsEur + r.invoicedBrokerEur + r.invoicedOtherEur) * eurUsd);
    const fulUsd = r.invoicedFulfillmentEur * eurUsd;
    const cusUsd = (r.invoicedCustomsEur + r.invoicedBrokerEur) * eurUsd;
    r.shippingRatio = fulUsd > 0 ? r.collectedShipping / fulUsd : null;
    r.dutiesRatio = cusUsd > 0 ? r.collectedDuties / cusUsd : null;
  }
  return [...by.values()].sort((a, b) => a.month.localeCompare(b.month));
}
