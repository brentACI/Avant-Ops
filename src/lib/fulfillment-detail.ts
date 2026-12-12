/**
 * Per-order fulfillment charges (roadmap 18) from the billing detail files:
 * - NL: the spreadsheets 3PL Service Netherlands attaches to an invoice. Carrier shipment lists
 *   ("… - Shipments - Avant Climbing - DPD/FedEx …"), the outbound, storage and inbound "Preview output"
 *   files, and FedEx's "DDP cost" file (duties and VAT paid for UK, Swiss and Norwegian customers).
 * - US: the bill CSV that OTW attaches to each weekly Bill.com invoice.
 * Each charge carries the Shopify order number when the file has one.
 */
import { readCsv, readXlsx, excelDate, withHeaders, type Cell } from "./xlsx";
import type { FULFILLMENT_CATEGORIES } from "@/schema/db";

export type ChargeCategory = (typeof FULFILLMENT_CATEGORIES)[number];

export interface Charge {
  date: string;
  category: ChargeCategory;
  description: string;
  orderRef: string;
  country: string;
  amount: number;
  currency: string;
}

export interface DetailFile {
  kind: "nl-shipments" | "nl-outbound" | "nl-ddp" | "us-bill";
  charges: Charge[];
  /** The bill number written in the file (US). */
  billNumber?: string;
  total: number;
}

/** Categories that belong to one order. */
export const ORDER_CATEGORIES: readonly ChargeCategory[] = ["Pick & pack", "Postage", "Packaging", "DDP duties", "DDP broker", "Returns"];
/** Outbound charges: an order with one of these has fulfillment data. */
export const OUTBOUND_CATEGORIES: readonly ChargeCategory[] = ["Pick & pack", "Postage", "Packaging"];
export const DDP_CATEGORIES: readonly ChargeCategory[] = ["DDP duties", "DDP broker"];

const r2 = (n: number) => Math.round(n * 100) / 100;
const num = (v: Cell) => (typeof v === "number" ? v : Number(String(v ?? "").replace(",", ".")) || 0);
const str = (v: Cell) => String(v ?? "").trim();

/** "Avant:#19366-31086", "AVANT:#15961-7414", "#19362", "19362" → "#19362". Shop POs and blanks → "". */
export function orderRefOf(v: Cell): string {
  const s = str(v);
  const m = s.match(/#\s*(\d{4,7})\b/) ?? s.match(/^(\d{4,7})$/);
  return m ? `#${m[1]}` : "";
}

/**
 * Reads one attachment, or returns null when it isn't a billing detail file this app knows.
 * The kind is told by the header row, not the file name.
 */
export function readDetailFile(name: string, data: Buffer): DetailFile | null {
  let rows: Cell[][];
  if (/\.xlsx$/i.test(name)) {
    try {
      rows = readXlsx(data);
    } catch {
      return null;
    }
  } else if (/\.csv$/i.test(name)) rows = readCsv(data.toString("utf8"));
  else return null;
  const { header, records } = withHeaders(rows);
  const has = (...h: string[]) => h.every((x) => header.includes(x));
  const charges: Charge[] = [];
  const add = (c: Charge) => {
    if (c.amount !== 0) charges.push({ ...c, amount: r2(c.amount) });
  };

  if (has("Shipment reference", "P - Total price")) {
    // Carrier shipments: one row per parcel, already priced with fuel and surcharges.
    const carrier = name.match(/Shipments - .*? - (.+?)(?: B\.?V\.?)?\.xlsx$/i)?.[1] ?? "";
    for (const r of records) {
      if (!str(r["Shipment number"])) continue;
      add({ date: excelDate(r["Shipment date"]), category: "Postage", description: [carrier, str(r["Product"]), str(r["Shipment number"])].filter(Boolean).join(" · "), orderRef: orderRefOf(r["Shipment reference"]), country: str(r["Country"]), amount: num(r["P - Total price"]), currency: "EUR" });
    }
    return { kind: "nl-shipments", charges, total: r2(charges.reduce((s, c) => s + c.amount, 0)) };
  }

  if (has("Ordernummer", "V - Totaal bedrag")) {
    // The warehouse's own fees. A Shopify order number = an outbound pick; "Shop PO 64" = stock received; a day with neither = storage.
    for (const r of records) {
      const amount = num(r["V - Totaal bedrag"]);
      const ref = str(r["Ordernummer"]);
      const date = excelDate(r["Datum"]);
      if (!date && !ref) continue;
      const order = ref.startsWith("#") ? orderRefOf(ref) : "";
      const category: ChargeCategory = order ? "Pick & pack" : /\bPO\b|^shop/i.test(ref) || num(r["A - Inbound mixed boxes"]) || num(r["A - Inbound pallet"]) ? "Inbound" : ref ? "Other" : "Storage";
      add({ date, category, description: order ? `Outbound pick ${order}` : ref ? `Inbound ${ref}` : "Storage", orderRef: order, country: str(r["Landcode"]), amount, currency: "EUR" });
    }
    return { kind: "nl-outbound", charges, total: r2(charges.reduce((s, c) => s + c.amount, 0)) };
  }

  if (has("Shipper Reference 1", "Air Waybill Total Amount")) {
    // FedEx duty and tax for DDP parcels (billed weeks or months after the order shipped). Import VAT and
    // duties are the customer's duties; advance commission and disbursement fees are the broker.
    for (const r of records) {
      if (!str(r["Air Waybill Number"])) continue;
      const order = orderRefOf(r["Shipper Reference 1"]);
      const country = str(r["Recipient Address Country/Territory"]);
      const date = excelDate(r["Invoice Date"]) || excelDate(r["Ship Date"]);
      let duties = 0;
      let broker = 0;
      let labelled = 0;
      for (let i = 1; i <= 30; i++) {
        const label = str(r[i === 1 ? "Air Waybill Charge Label" : `Air Waybill Charge Label ${i}`]);
        const amount = num(r[i === 1 ? "Air Waybill Charge Amount" : `Air Waybill Charge Amount ${i}`]);
        if (!label) continue;
        labelled += amount;
        if (/btw|vat|tax|invoerrecht|duty|duties|douane|mwst|moms|mva/i.test(label)) duties += amount;
        else broker += amount;
      }
      // Whatever the labels don't explain is counted as broker fees, so the total always matches FedEx.
      broker += num(r["Air Waybill Total Amount"]) - labelled;
      add({ date, category: "DDP duties", description: `FedEx duty & tax ${str(r["Air Waybill Number"])}`, orderRef: order, country, amount: duties, currency: "EUR" });
      add({ date, category: "DDP broker", description: `FedEx DDP fees ${str(r["Air Waybill Number"])}`, orderRef: order, country, amount: broker, currency: "EUR" });
    }
    return { kind: "nl-ddp", charges, total: r2(charges.reduce((s, c) => s + c.amount, 0)) };
  }

  if (has("Category (charge)", "Fee (charge)", "Total (charge)")) {
    // OTW (ShipHero) bill: every charge of the week, order charges carrying the order number.
    let billNumber = "";
    for (const r of records) {
      billNumber ||= str(r["Bill # (bill)"]);
      const cat = str(r["Category (charge)"]).toLowerCase();
      const fee = str(r["Fee (charge)"]);
      const category = usBillCategory(cat, fee);
      add({
        date: excelDate(r["Date (charge)"]),
        category,
        description: fee || str(r["Description (charge)"]).slice(0, 120),
        orderRef: cat === "order" || cat === "return" ? orderRefOf(r["Order # (shipment)"]) : "",
        country: str(r["Country (shipment)"]),
        amount: num(r["Total (charge)"]),
        currency: "USD",
      });
    }
    billNumber ||= name.match(/_(\d{5,})_/)?.[1] ?? "";
    return { kind: "us-bill", charges, billNumber, total: r2(charges.reduce((s, c) => s + c.amount, 0)) };
  }
  return null;
}

/** OTW (ShipHero) charge category ("order", "return", "storage", "recurring", …) and fee name → bucket. */
export function usBillCategory(cat: string, fee: string): ChargeCategory {
  const f = fee.toLowerCase();
  return cat === "order"
    ? /postage|label|shipping/.test(f)
      ? "Postage"
      : /pick|pack(?!aging)/.test(f)
        ? "Pick & pack"
        : "Packaging" // boxes, inserts, order value charges
    : cat === "return" || /return/.test(f)
      ? "Returns"
      : cat === "storage"
        ? "Storage"
        : /receiv|po |inbound|pallet/.test(f)
          ? "Inbound"
          : cat === "recurring"
            ? "Account fees"
            : "Other";
}

/** Puts an invoice line (the invoice itself, not a detail file) in a bucket. */
export function classifyLine(description: string): ChargeCategory {
  const d = description.toLowerCase();
  // Duties and the advance commission on stock coming into the EU: landed cost of the inventory.
  if (/import dut|invoerrecht|import vat|import btw|douane|advance (payment )?commission|advance commission|voorschot|inklaring|clearance|^import (fedex|ups|dhl|tnt)/.test(d)) return "Stock import duties";
  if (/\bddp\b/.test(d)) return "DDP duties";
  if (/storage|opslag/.test(d)) return "Storage";
  if (/inbound|receiv|pallet|ontvangst/.test(d)) return "Inbound";
  if (/return|retour/.test(d)) return "Returns";
  if (/parcel|shipment|postage|shipping|label|dpd|postnl|dhl|fedex|ups|gls|freight|transport|fuel|surcharge|toeslag/.test(d)) return "Postage";
  if (/outbound|pick|pack|order|fulfil|handling/.test(d)) return "Pick & pack";
  if (/material|box|carton|insert/.test(d)) return "Packaging";
  if (/subscription|integration|account|monthly fee|abonnement/.test(d)) return "Account fees";
  return "Other";
}
