/**
 * Fulfillment cost tracker (roadmap 18): the importers. 3PL Service Netherlands invoices come by email
 * (the UBL XML attachment when there is one; otherwise Claude reads the PDF) with billing detail files
 * per order; the US warehouse (OTW) bills weekly through Bill.com with a CSV of per-order charges.
 * Invoice lines go to "Fulfillment Invoice Lines", per-order charges to "Fulfillment Charges". The math
 * is in fulfillment-kpi.ts.
 */
import type { KpiOrder } from "./fulfillment-kpi";
import { bills, fulfillmentCharges, fulfillmentInvoiceLines, fulfillmentOrders, FULFILLMENT_CATEGORIES } from "@/schema/db";
import { nlBill } from "./bills";
import { readDetailFile, classifyLine, type Charge } from "./fulfillment-detail";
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
  /** Total due including VAT, when the invoice states it (UBL PayableAmount, or Claude's "total"). */
  payable?: number | null;
  /** Payment due date, when stated. */
  dueDate?: string | null;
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
  const payableRaw = numOrNull(tag(tag(body, "LegalMonetaryTotal"), "PayableAmount"));
  const due = tag(head, "DueDate") || tag(tag(body, "PaymentMeans"), "PaymentDueDate");
  return { number, date, currency, lines, payable: payableRaw == null ? null : Math.round(sign * payableRaw * 100) / 100, dueDate: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : null };
}

/** Which bucket a 3PL line goes in. Duties and import VAT are customs; clearance and advance-payment commission are broker fees. */

export const CLAUDE_INVOICE_SYSTEM = `You read invoices from a Dutch 3PL warehouse (3PL Service Netherlands B.V.) for Avant Climbing.
Return only JSON: {"number": "...", "date": "YYYY-MM-DD", "dueDate": "YYYY-MM-DD or empty", "currency": "EUR", "total": 123.45, "lines": [{"lineNo": 1, "description": "...", "quantity": 1, "unitPrice": 2.5, "amount": 2.5, "orderRef": ""}]}.
Copy every invoice line exactly as printed, amounts excluding VAT, with a minus sign for credits. "total" is the amount due as printed (including VAT), or null if you can't see it. orderRef is any order or sales order number printed on the line, else "".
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
  const rr = raw as { total?: unknown; dueDate?: unknown };
  const total = rr.total == null || rr.total === "" ? null : Number(rr.total);
  const due = typeof rr.dueDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rr.dueDate) ? rr.dueDate : null;
  return lines.length ? { number: r.number, date: r.date, currency: String(r.currency || "EUR").toUpperCase().slice(0, 3), lines, payable: total != null && Number.isFinite(total) ? Math.round(total * 100) / 100 : null, dueDate: due } : null;
}

export interface MailFile {
  name: string;
  type: string;
  data: Buffer;
}

export interface InvoiceMail {
  search(query: string, max: number): Promise<string[]>;
  /** Message ids in a thread. */
  thread(threadId: string): Promise<{ id: string; from?: string; subject?: string }[]>;
  files(messageId: string): Promise<MailFile[]>;
}

export type ReadPdf = (system: string, prompt: string, pdf: Buffer) => Promise<unknown>;

/**
 * Imports new 3PL NL invoices: every invoice number not yet saved. XML first; a PDF alone is read by
 * Claude when it's connected, otherwise it's listed as skipped. Returns a summary for the job log.
 */
export async function importNlInvoices(deps: { db: SheetsDb; mail: InvoiceMail; readPdf?: ReadPdf; query: string; max?: number; now?: Date; billPayee?: string }): Promise<string> {
  const { db, mail } = deps;
  await db.ensureTables(deps.billPayee !== undefined ? [fulfillmentInvoiceLines, fulfillmentCharges, bills] : [fulfillmentInvoiceLines, fulfillmentCharges]);
  const have = new Set((await db.readTable(fulfillmentInvoiceLines)).map((r) => `${r.values.warehouse}|${r.values.invoiceNumber}`));
  const haveCharges = await chargeKeys(db);
  let detailCount = 0;
  const detailInvoices: string[] = [];
  const importedAt = (deps.now ?? new Date()).toISOString();
  const added: string[] = [];
  const skipped: string[] = [];
  let lineCount = 0;
  const threads = await mail.search(deps.query, deps.max ?? 100);
  for (const t of threads) {
    for (const m of await mail.thread(t)) {
      const files = await mail.files(m.id);
      const xmls = files.filter((f) => /\.xml$/i.test(f.name) || /xml/.test(f.type));
      // "Invoice specification …pdf" is a summary of a detail spreadsheet, not another invoice.
      const pdfs = files.filter((f) => /\.pdf$/i.test(f.name) && /factuur|invoice/i.test(f.name) && !/specifica/i.test(f.name));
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
            category: classifyLine(l.description),
            orderRef: l.orderRef,
            source,
            gmailId: m.id,
            importedAt,
          })),
        );
        added.push(inv.number);
        lineCount += inv.lines.length;
        // Finance → Invoices & payments: the invoice as a bill to pay (drafted in Wise from there).
        if (deps.billPayee !== undefined) {
          try {
            const lineTotal = inv.lines.reduce((t, l) => t + l.amount, 0);
            if ((inv.payable ?? lineTotal) > 0) await db.appendRows(bills, [nlBill({ ...inv, lineTotal, gmailId: m.id, source }, deps.billPayee || "3PL Service Netherlands B.V.", deps.now ?? new Date())]);
          } catch {
            /* the bills safety net (backfillNlBills) picks it up */
          }
        }
      }
      // The detail spreadsheets (per parcel, per order pick, storage, DDP duties) for this invoice.
      const numbers = new Set([...parsed.map((p) => p.inv.number), ...[...xmls, ...pdfs].map((f) => f.name.match(/(\d{5,})/)?.[1] ?? "").filter(Boolean)]);
      const details = files.map((f) => ({ f, d: readDetailFile(f.name, f.data) })).filter((x) => x.d && x.d.kind !== "us-bill");
      if (details.length && numbers.size === 1) {
        const number = [...numbers][0];
        if (!haveCharges.has(`NL|${number}`)) {
          haveCharges.add(`NL|${number}`);
          const rows = details.flatMap(({ f, d }, fi) => d!.charges.map((c, i) => chargeRow("NL", number, `${fi + 1}-${i + 1}`, c, f.name, m.id, importedAt)));
          if (rows.length) await db.appendRows(fulfillmentCharges, rows);
          detailCount += rows.length;
          detailInvoices.push(number);
        }
      } else if (details.length) skipped.push(`detail files in a message with ${numbers.size} invoices (can't tell which invoice they belong to)`);
    }
  }
  const head = added.length ? `Imported ${added.length} 3PL NL invoice${added.length === 1 ? "" : "s"} (${lineCount} lines): ${added.join(", ")}.` : "No new 3PL NL invoices.";
  const detail = detailInvoices.length ? ` Per-order detail for ${detailInvoices.length} invoice${detailInvoices.length === 1 ? "" : "s"} (${detailCount} charges).` : "";
  return skipped.length ? `${head}${detail} Skipped: ${skipped.join("; ")}.` : head + detail;
}

async function chargeKeys(db: SheetsDb): Promise<Set<string>> {
  return new Set((await db.readTable(fulfillmentCharges)).map((r) => `${r.values.warehouse}|${r.values.invoiceNumber}`));
}

function chargeRow(warehouse: string, invoiceNumber: string, n: string, c: Charge, file: string, gmailId: string, importedAt: string) {
  return {
    id: `${warehouse}-${invoiceNumber}-${n}`,
    warehouse,
    invoiceNumber,
    chargeDate: c.date,
    category: c.category,
    description: c.description,
    orderRef: c.orderRef,
    country: c.country,
    amount: c.amount,
    currency: c.currency,
    sourceFile: file.slice(0, 200),
    gmailId,
    importedAt,
  };
}

/**
 * Imports the US warehouse's (OTW, on ShipHero) weekly bills: the CSV attached to each Bill.com
 * invoice email has every charge of the week, order charges with the order number. Each bill once.
 */
export async function importUsBills(deps: { db: SheetsDb; mail: InvoiceMail; query: string; max?: number; now?: Date }): Promise<string> {
  const { db, mail } = deps;
  await db.ensureTables([fulfillmentCharges]);
  const have = await chargeKeys(db);
  const importedAt = (deps.now ?? new Date()).toISOString();
  const added: string[] = [];
  let count = 0;
  for (const t of await mail.search(deps.query, deps.max ?? 80)) {
    for (const m of await mail.thread(t)) {
      for (const f of (await mail.files(m.id)).filter((x) => /\.csv$/i.test(x.name))) {
        const d = readDetailFile(f.name, f.data);
        if (!d || d.kind !== "us-bill" || !d.billNumber || have.has(`US|${d.billNumber}`)) continue;
        have.add(`US|${d.billNumber}`);
        const rows = d.charges.map((c, i) => chargeRow("US", d.billNumber!, String(i + 1), c, f.name, m.id, importedAt));
        // In chunks: a week can hold a thousand charges.
        for (let i = 0; i < rows.length; i += 500) await db.appendRows(fulfillmentCharges, rows.slice(i, i + 500));
        added.push(d.billNumber);
        count += rows.length;
      }
    }
  }
  return added.length ? `Imported ${added.length} US warehouse bill${added.length === 1 ? "" : "s"} (${count} charges): ${added.join(", ")}.` : "No new US warehouse bills.";
}

const YEAR_ORDERS = `query FulfillmentOrders($q: String!, $cursor: String) {
  orders(first: 250, after: $cursor, query: $q, sortKey: CREATED_AT) {
    pageInfo { hasNextPage endCursor }
    nodes {
      name createdAt cancelledAt test tags displayFulfillmentStatus
      currentSubtotalPriceSet { shopMoney { amount } }
      currentShippingPriceSet { shopMoney { amount } }
      currentTotalDutiesSet { shopMoney { amount } }
      shippingAddress { countryCodeV2 }
    }
  }
}`;

/**
 * Every order created in [start, end), for the fulfillment KPIs. Warehouse: NL when tagged with the NL
 * tag, else US. Cancelled and test orders are left out; $0 orders (warranty, samples) stay, since they
 * cost fulfillment too.
 */
export async function fetchYearOrders(shop: ShopifyClient, nlTag: string, start: string, end: string): Promise<KpiOrder[]> {
  const q = `created_at:>=${start} created_at:<${end}`;
  const out: KpiOrder[] = [];
  let cursor: string | null = null;
  const money = (m: { shopMoney: { amount: string } } | null) => Number(m?.shopMoney.amount ?? 0);
  type Node = { name: string; createdAt: string; cancelledAt: string | null; test: boolean; tags: string[]; displayFulfillmentStatus: string; currentSubtotalPriceSet: { shopMoney: { amount: string } } | null; currentShippingPriceSet: { shopMoney: { amount: string } } | null; currentTotalDutiesSet: { shopMoney: { amount: string } } | null; shippingAddress: { countryCodeV2: string } | null };
  type Page = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } };
  const tag = nlTag.toLowerCase();
  for (let page = 0; page < 80; page++) {
    const d: Page = await shop.graphql<Page>(YEAR_ORDERS, { q, cursor });
    for (const o of d.orders.nodes) {
      if (o.cancelledAt || o.test) continue;
      out.push({
        name: o.name,
        createdAt: o.createdAt,
        subtotal: money(o.currentSubtotalPriceSet),
        shipping: money(o.currentShippingPriceSet),
        duties: money(o.currentTotalDutiesSet),
        country: o.shippingAddress?.countryCodeV2 ?? "",
        warehouse: o.tags.some((t) => t.toLowerCase() === tag) ? "NL" : "US",
        shipped: /FULFILLED/.test(o.displayFulfillmentStatus) && o.displayFulfillmentStatus !== "UNFULFILLED",
      });
    }
    if (!d.orders.pageInfo.hasNextPage) break;
    cursor = d.orders.pageInfo.endCursor;
  }
  return out;
}

/**
 * Rebuilds the Fulfillment Orders table from Shopify: every order since Dec 1 two years back (the page
 * shows this year and last; a January charge for a December order needs that December). Daily in the
 * morning run, and from the Sync now button on Finance → Fulfillment costs.
 */
export async function syncFulfillmentOrders(db: SheetsDb, shop: ShopifyClient, nlTag: string, now = new Date()): Promise<string> {
  const y = now.getUTCFullYear();
  const orders = await fetchYearOrders(shop, nlTag, `${y - 2}-12-01`, `${y + 1}-01-01`);
  const at = now.toISOString();
  await db.ensureTables([fulfillmentOrders]);
  await db.replaceRows(
    fulfillmentOrders,
    orders.map((o) => ({ name: o.name, createdAt: o.createdAt, subtotal: o.subtotal, shipping: o.shipping, duties: o.duties, country: o.country || null, warehouse: o.warehouse, shipped: o.shipped ? "Yes" : "No", syncedAt: at })),
  );
  return `Fulfillment orders: ${orders.length.toLocaleString("en-US")} orders from Shopify saved for Finance → Fulfillment costs.`;
}

/** The saved orders, and when they were last synced (null when never). */
export async function readFulfillmentOrders(db: SheetsDb): Promise<{ orders: KpiOrder[]; syncedAt: string | null }> {
  const rows = await db.readTableIfExists(fulfillmentOrders);
  let syncedAt: string | null = null;
  const orders = rows.map(({ values: v }) => {
    const at = String(v.syncedAt ?? "");
    if (at && (!syncedAt || at > syncedAt)) syncedAt = at;
    return {
      name: String(v.name ?? ""),
      createdAt: String(v.createdAt ?? ""),
      subtotal: Number(v.subtotal) || 0,
      shipping: Number(v.shipping) || 0,
      duties: Number(v.duties) || 0,
      country: String(v.country ?? ""),
      warehouse: (v.warehouse === "NL" ? "NL" : "US") as KpiOrder["warehouse"],
      shipped: v.shipped === "Yes",
    };
  });
  return { orders, syncedAt };
}
