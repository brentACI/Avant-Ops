/**
 * The US warehouse's (OTW) emailed fulfillment data (Brent, 2026-12-12): OTW bills through its own platform
 * but will also email CSVs of fulfillment charges. No sample existed when this was built, so the reader is
 * tolerant: it finds the header row, maps columns by name (amount, order #, date, fee, category, country,
 * invoice #, currency), and classifies each charge. A file it can't map is never dropped: the job lists it
 * (sender, file, headers) and fails, so it shows on the Settings badge until the reader learns the format or
 * the file is put on the ignore list (setting fulfillment.usCsvIgnore).
 */
import { createHash } from "node:crypto";
import { readCsv, readXlsx, type Cell } from "./xlsx";
import { classifyLine, readDetailFile, usBillCategory, type Charge, type ChargeCategory } from "./fulfillment-detail";
import { fulfillmentCharges } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import type { InvoiceMail } from "./fulfillment";

export type ColumnRole = "amount" | "unitPrice" | "quantity" | "order" | "date" | "description" | "category" | "country" | "invoice" | "currency";

/** Header words per role, best first. Headers are compared lowercased with punctuation turned into spaces. */
const EXACT: Record<ColumnRole, string[]> = {
  amount: ["total charge", "charge total", "total amount", "amount", "total", "charge amount", "total cost", "cost", "fee amount", "line total", "amount usd", "total usd", "billed amount", "net amount", "price total", "extended price"],
  unitPrice: ["unit price", "rate", "price", "unit cost", "fee rate"],
  quantity: ["quantity", "qty", "units", "count"],
  order: ["order", "order number", "order no", "order id", "order name", "shopify order", "shopify order number", "store order", "store order number", "order ref", "order reference", "partner order id", "reference", "customer reference"],
  date: ["charge date", "date", "ship date", "shipped date", "date shipped", "shipped at", "invoice date", "transaction date", "created", "created at", "billed date"],
  description: ["description", "fee", "fee name", "charge name", "charge description", "service", "line item", "item", "details", "memo", "fee type", "charge type"],
  category: ["category", "charge category", "fee category", "type", "billing category", "group"],
  country: ["country", "ship to country", "destination country", "country code", "shipping country", "recipient country"],
  invoice: ["invoice", "invoice number", "invoice no", "invoice id", "bill", "bill number", "bill no", "statement", "statement number", "billing id"],
  currency: ["currency", "currency code"],
};

/** Looser matching when no exact header fits: the header contains one of these words, and none of the "not" words. */
const LOOSE: Partial<Record<ColumnRole, { any: RegExp; not?: RegExp }>> = {
  amount: { any: /\b(total|amount|cost)\b/, not: /\b(order total|order value|declared|insured|subtotal|weight|qty|quantity|count|items|unit|date|type|category|name|description|id|number|no)\b/ },
  order: { any: /\border\b/, not: /\b(date|total|value|amount|status|type|qty|quantity|items|line)\b/ },
  date: { any: /\bdate\b/, not: /\b(due|order date)\b/ },
  country: { any: /\bcountry\b/ },
  invoice: { any: /\b(invoice|bill)\b/, not: /\b(date|due|total|amount|to|address|status)\b/ },
};

export const normHeader = (h: Cell) =>
  String(h ?? "")
    .toLowerCase()
    .replace(/#/g, " number ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\bnum\b/g, "number")
    .trim();

/** Which column (index) plays which role. A column plays at most one role. */
export function mapColumns(header: Cell[]): Partial<Record<ColumnRole, number>> {
  const names = header.map(normHeader);
  const used = new Set<number>();
  const out: Partial<Record<ColumnRole, number>> = {};
  const roles = Object.keys(EXACT) as ColumnRole[];
  for (const role of roles) {
    for (const want of EXACT[role]) {
      const i = names.findIndex((n, j) => !used.has(j) && n === want);
      if (i >= 0) {
        out[role] = i;
        used.add(i);
        break;
      }
    }
  }
  for (const role of roles) {
    const loose = LOOSE[role];
    if (out[role] != null || !loose) continue;
    const i = names.findIndex((n, j) => !used.has(j) && n && loose.any.test(n) && !loose.not?.test(n));
    if (i >= 0) {
      out[role] = i;
      used.add(i);
    }
  }
  return out;
}

/** "$1,234.50", "(3.20)", "-3.20", "3,20" → number; blank or text → null. */
export function money(v: Cell): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v ?? "").trim();
  if (!s) return null;
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s);
  s = s.replace(/[()$€£\s]|USD|EUR/gi, "").replace(/^-|-$/g, "");
  // "1.234,50" or "3,20" (comma decimals) vs "1,234.50" (comma thousands).
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return negative ? -n : n;
}

/** US dates: M/D/YYYY (D/M only when the first number can't be a month), ISO, Excel serials, "Dec 1, 2026". */
export function usDate(v: Cell): string {
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86_400_000)).toISOString().slice(0, 10);
  const s = String(v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/);
  if (m) {
    let [a, b] = [Number(m[1]), Number(m[2])];
    if (a > 12 && b <= 12) [a, b] = [b, a];
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    if (a < 1 || a > 12 || b < 1 || b > 31) return "";
    return `${y}-${String(a).padStart(2, "0")}-${String(b).padStart(2, "0")}`;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) && /[a-z]/i.test(s) ? new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 10) : "";
}

/** "#19362", "19362", "Avant-19362", "AV19362" → "#19362" (4–7 digits). Blank or not an order → "". */
export function usOrderRef(v: Cell): string {
  const s = String(v ?? "").trim();
  const m = s.match(/#\s*(\d{4,7})\b/) ?? s.match(/^[A-Za-z]{0,8}[-_ ]?(\d{4,7})$/);
  return m ? `#${m[1]}` : "";
}

/** Puts one row in a bucket from its category and fee text. Order-tied rows that say nothing else are pick & pack. */
export function categorize(category: string, fee: string, hasOrder: boolean): ChargeCategory {
  const cat = category.trim().toLowerCase();
  if (["order", "orders", "shipment", "shipments", "return", "returns", "storage", "recurring"].includes(cat)) return usBillCategory(cat.replace(/s$/, "").replace(/^shipment$/, "order"), fee);
  const text = `${category} ${fee}`.trim();
  // US carriers classifyLine (written for the NL invoices) doesn't know.
  if (/\b(usps|ground advantage|priority mail|first class|parcel select|ontrac|lasership|amazon shipping|postage|label)\b/i.test(text) && !/return/i.test(text)) return "Postage";
  const c = classifyLine(text);
  if (c === "Stock import duties") return hasOrder ? "DDP duties" : "Inbound";
  if (c === "DDP duties") return "DDP duties";
  if (c === "Other" && hasOrder) return "Pick & pack";
  return c;
}

export type UsCsvResult =
  | { ok: true; kind: "us-bill" | "flex"; billNumber: string; charges: Charge[]; total: number; columns: string[] }
  | { ok: false; reason: string; header: string[] };

const isTotalRow = (cells: Cell[]) => cells.some((c) => /^(grand |invoice |bill )?(sub)?totals?:?$/i.test(String(c ?? "").trim()));

/**
 * Reads one emailed CSV (or XLSX) of US fulfillment charges. Bill.com's OTW bill CSV goes through its
 * existing reader; anything else is mapped by header names. Returns why it couldn't when it can't.
 */
export function readUsFulfillmentFile(name: string, data: Buffer): UsCsvResult {
  const known = readDetailFile(name, data);
  if (known?.kind === "us-bill") return { ok: true, kind: "us-bill", billNumber: known.billNumber || `F-${hash(data)}`, charges: known.charges, total: known.total, columns: [] };
  let rows: Cell[][];
  try {
    rows = /\.xlsx$/i.test(name) ? readXlsx(data) : readCsv(data.toString("utf8"));
  } catch (e) {
    return { ok: false, reason: `couldn't open it (${e instanceof Error ? e.message : String(e)})`, header: [] };
  }
  rows = rows.filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
  // The header row: the first of the top 15 rows with an amount (or price) column and at least one other known column.
  let headerAt = -1;
  let cols: Partial<Record<ColumnRole, number>> = {};
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const c = mapColumns(rows[i]);
    const hasMoney = c.amount != null || c.unitPrice != null;
    const others = (["order", "date", "description", "category", "invoice"] as const).filter((k) => c[k] != null).length;
    if (hasMoney && others >= 1) {
      headerAt = i;
      cols = c;
      break;
    }
  }
  const header = (rows[headerAt >= 0 ? headerAt : 0] ?? []).map((h) => String(h ?? "").trim()).filter(Boolean);
  if (headerAt < 0) return { ok: false, reason: "no column that looks like a charge amount next to an order, date, fee or invoice column", header };
  const get = (r: Cell[], k: ColumnRole) => (cols[k] == null ? null : (r[cols[k]!] ?? null));
  const charges: Charge[] = [];
  let billNumber = "";
  let unreadable = 0;
  for (const r of rows.slice(headerAt + 1)) {
    if (isTotalRow(r)) continue;
    let amount = money(get(r, "amount"));
    if (amount == null && cols.unitPrice != null) {
      const price = money(get(r, "unitPrice"));
      const qty = cols.quantity != null ? money(get(r, "quantity")) : 1;
      if (price != null && qty != null) amount = price * qty;
    }
    if (amount == null) {
      if (String(get(r, "amount") ?? "").trim()) unreadable++;
      continue;
    }
    if (amount === 0) continue;
    billNumber ||= String(get(r, "invoice") ?? "").trim();
    const orderRef = usOrderRef(get(r, "order"));
    const category = String(get(r, "category") ?? "").trim();
    const fee = String(get(r, "description") ?? "").trim();
    const currency = String(get(r, "currency") ?? "").trim().toUpperCase();
    charges.push({
      date: usDate(get(r, "date")),
      category: categorize(category, fee, !!orderRef),
      description: (fee || category || "Charge").slice(0, 120),
      orderRef,
      country: String(get(r, "country") ?? "").trim().slice(0, 40),
      amount: Math.round(amount * 100) / 100,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : "USD",
    });
  }
  // More than a few amounts that aren't numbers means the mapping is wrong: flag it rather than import half.
  if (unreadable > Math.max(2, charges.length / 10)) return { ok: false, reason: `${unreadable} rows have an amount that isn't a number (column "${header[cols.amount ?? cols.unitPrice ?? 0] ?? "?"}")`, header };
  if (!charges.length) return { ok: false, reason: "no rows with an amount", header };
  billNumber = (billNumber || name.match(/(?:^|[^\d])(\d{5,})(?:[^\d]|$)/)?.[1] || `F-${hash(data)}`).slice(0, 60);
  const columns = (Object.entries(cols) as [ColumnRole, number][]).map(([role, i]) => `${role}=${String(rows[headerAt][i] ?? "").trim()}`);
  return { ok: true, kind: "flex", billNumber, charges, total: Math.round(charges.reduce((s, c) => s + c.amount, 0) * 100) / 100, columns };
}

const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 10);

export interface UnknownFile {
  file: string;
  from: string;
  subject: string;
  gmailId: string;
  reason: string;
  header: string[];
}

/**
 * Imports the CSVs OTW emails (setting fulfillment.usCsvQuery) into Fulfillment Charges, warehouse US, each
 * file once (by its invoice number, else the number in the file name, else a hash of the file). Charges
 * already imported from a Bill.com bill (same order, date and amount) are skipped so nothing counts twice.
 * Returns the summary and the files it couldn't read.
 */
export async function importUsFulfillmentCsvs(deps: { db: SheetsDb; mail: InvoiceMail; query: string; ignore?: string; max?: number; now?: Date }): Promise<{ summary: string; unknown: UnknownFile[] }> {
  const { db, mail } = deps;
  await db.ensureTables([fulfillmentCharges]);
  const existing = (await db.readTable(fulfillmentCharges)).map((r) => r.values);
  const haveBills = new Set(existing.map((v) => `${v.warehouse}|${v.invoiceNumber}`));
  const chargeKey = (orderRef: string, date: string, amount: number) => `${orderRef}|${date}|${amount.toFixed(2)}`;
  const haveCharges = new Set(existing.filter((v) => v.warehouse === "US" && v.orderRef).map((v) => chargeKey(String(v.orderRef), String(v.chargeDate ?? "").slice(0, 10), Number(v.amount) || 0)));
  const ignore = new Set(
    String(deps.ignore ?? "")
      .split(/[,;\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  const importedAt = (deps.now ?? new Date()).toISOString();
  const added: string[] = [];
  const unknown: UnknownFile[] = [];
  let count = 0;
  let dupes = 0;
  const seenMessages = new Set<string>();
  for (const t of await mail.search(deps.query, deps.max ?? 60)) {
    for (const m of await mail.thread(t)) {
      if (seenMessages.has(m.id)) continue;
      seenMessages.add(m.id);
      const files = (await mail.files(m.id)).filter((f) => /\.(csv|xlsx)$/i.test(f.name) || /csv/i.test(f.type));
      for (const f of files) {
        if (ignore.has(m.id.toLowerCase()) || ignore.has(f.name.toLowerCase())) continue;
        const r = readUsFulfillmentFile(f.name, f.data);
        if (!r.ok) {
          unknown.push({ file: f.name, from: m.from ?? "", subject: m.subject ?? "", gmailId: m.id, reason: r.reason, header: r.header.slice(0, 25) });
          continue;
        }
        const key = `US|${r.billNumber}`;
        if (haveBills.has(key)) continue;
        haveBills.add(key);
        const fresh = r.charges.filter((c) => {
          if (!c.orderRef) return true;
          const k = chargeKey(c.orderRef, c.date, c.amount);
          if (haveCharges.has(k)) {
            dupes++;
            return false;
          }
          return true;
        });
        // Keys added after the filter, so two charges with the same order, date and amount in ONE file both count.
        for (const c of fresh) if (c.orderRef) haveCharges.add(chargeKey(c.orderRef, c.date, c.amount));
        const rows = fresh.map((c, i) => ({
          id: `US-${r.billNumber}-${i + 1}`,
          warehouse: "US",
          invoiceNumber: r.billNumber,
          chargeDate: c.date,
          category: c.category,
          description: c.description,
          orderRef: c.orderRef,
          country: c.country,
          amount: c.amount,
          currency: c.currency,
          sourceFile: `${r.kind === "flex" ? "OTW CSV" : "OTW bill CSV"}: ${f.name}`.slice(0, 200),
          gmailId: m.id,
          importedAt,
        }));
        for (let i = 0; i < rows.length; i += 500) await db.appendRows(fulfillmentCharges, rows.slice(i, i + 500));
        added.push(`${r.billNumber} (${f.name})`);
        count += rows.length;
      }
    }
  }
  const parts = [added.length ? `Imported ${added.length} OTW fulfillment file${added.length === 1 ? "" : "s"} (${count} charges): ${added.join(", ")}.` : "No new OTW fulfillment CSVs."];
  if (dupes) parts.push(`${dupes} charge${dupes === 1 ? " was" : "s were"} already in from a Bill.com bill, skipped.`);
  return { summary: parts.join(" "), unknown };
}

/** The job-log text for files the reader couldn't map: enough to teach it the format. */
export function describeUnknown(files: UnknownFile[]): string {
  return `Couldn't read ${files.length} OTW CSV${files.length === 1 ? "" : "s"}, kept in Gmail and retried each run (add the file name or Gmail message id to Settings → Fulfillment → "OTW CSVs to ignore" if one isn't billing data): ${files
    .map((f) => `${f.file} from ${f.from || "?"}${f.subject ? ` ("${f.subject.slice(0, 80)}")` : ""}, Gmail ${f.gmailId}: ${f.reason}. Columns: ${f.header.join(" | ") || "none"}`)
    .join("; ")}.`;
}
