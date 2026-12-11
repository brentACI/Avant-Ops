/**
 * Demo data for Finance → Fulfillment costs: a year of orders for both warehouses, the per-order
 * warehouse charges and the NL invoices, made to look like the real thing (deterministic).
 * - US (OTW): weekly bills with pick & pack and postage per order; the last week isn't billed yet.
 * - NL (3PL NL): monthly invoices billed the next month. February to April came as invoice totals only.
 *   FedEx DDP for non-EU orders is billed about three months late. Some months have import duties on
 *   inbound stock.
 */
import type { KpiOrder } from "./fulfillment-kpi";

const EU = ["DE", "NL", "FR", "BE", "AT", "IT", "ES", "SE", "DK", "PL"];
const NON_EU = ["GB", "GB", "GB", "CH", "NO"];
const INTL = ["CA", "CA", "AU", "JP"];

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const pick = <T,>(r: () => number, xs: T[]) => xs[Math.floor(r() * xs.length)];

export interface DemoFulfillment {
  orders: KpiOrder[];
  charges: Record<string, string | number>[];
  lines: Record<string, string | number>[];
}

let cached: { key: string; value: DemoFulfillment } | null = null;

/** Everything from Dec 1 last year up to `today` (YYYY-MM-DD). */
export function demoFulfillment(today = new Date().toISOString().slice(0, 10)): DemoFulfillment {
  if (cached?.key === today) return cached.value;
  const r = rng(42);
  const year = Number(today.slice(0, 4));
  const orders: KpiOrder[] = [];
  let no = 17200;
  for (let t = Date.UTC(year - 1, 11, 1); new Date(t).toISOString().slice(0, 10) <= today; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    const n = 3 + Math.floor(r() * 4);
    for (let i = 0; i < n; i++) {
      const nl = r() < 0.35;
      const intl = r() < (nl ? 0.25 : 0.08);
      const country = nl ? (intl ? pick(r, NON_EU) : pick(r, EU)) : intl ? pick(r, INTL) : "US";
      const subtotal = r() < 0.03 ? 0 : r2(25 + r() * 160);
      const freeShip = subtotal >= 100 && !intl;
      const recent = day >= new Date(Date.parse(today) - 2 * 86_400_000).toISOString().slice(0, 10);
      orders.push({
        name: `#${no++}`,
        createdAt: `${day}T${String(8 + i).padStart(2, "0")}:15:00Z`,
        subtotal,
        shipping: freeShip ? 0 : intl ? r2(18 + r() * 12) : r2(5 + r() * 4),
        duties: nl && intl && country !== "GB" ? r2(subtotal * 0.08) : 0,
        country,
        warehouse: nl ? "NL" : "US",
        shipped: !(recent && r() < 0.6),
      });
    }
  }

  const charges: DemoFulfillment["charges"] = [];
  const lines: DemoFulfillment["lines"] = [];
  const add = (c: { wh: string; inv: string; date: string; category: string; description: string; orderRef?: string; country?: string; amount: number; currency: string }) =>
    charges.push({ id: `${c.wh}-${c.inv}-${charges.length + 1}`, warehouse: c.wh, invoiceNumber: c.inv, chargeDate: c.date, category: c.category, description: c.description, orderRef: c.orderRef ?? "", country: c.country ?? "", amount: r2(c.amount), currency: c.currency, sourceFile: "demo", gmailId: "", importedAt: today });
  const line = (inv: string, date: string, description: string, amount: number, category: string) =>
    lines.push({ id: `NL-${inv}-${lines.length + 1}`, warehouse: "NL", invoiceNumber: inv, invoiceDate: date, lineNo: lines.length + 1, description, quantity: 1, unitPrice: r2(amount), amount: r2(amount), currency: "EUR", category, orderRef: "", source: "demo", gmailId: "", importedAt: today });

  // US: weekly bills (Mondays) for the week before; the latest week isn't billed yet.
  const us = orders.filter((o) => o.warehouse === "US" && o.shipped);
  const weekOf = (iso: string) => {
    const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 7);
    return d.toISOString().slice(0, 10);
  };
  const billedUntil = new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10);
  for (const o of us) {
    const bill = weekOf(o.createdAt);
    if (bill > billedUntil) continue;
    if (r() < 0.03) continue; // a few orders the bills never name
    const inv = `OTW-${bill.replace(/-/g, "")}`;
    add({ wh: "US", inv, date: bill, category: "Pick & pack", description: "Pick fee", orderRef: o.name, country: o.country, amount: 3.25 + r() * 1.5, currency: "USD" });
    add({ wh: "US", inv, date: bill, category: "Postage", description: "USPS Priority", orderRef: o.name, country: o.country, amount: o.country === "US" ? 8 + r() * 6 : 28 + r() * 20, currency: "USD" });
    if (r() < 0.4) add({ wh: "US", inv, date: bill, category: "Packaging", description: "Box", orderRef: o.name, country: o.country, amount: 0.6, currency: "USD" });
  }
  for (let m = 1; m <= 12; m++) {
    const d = `${year}-${String(m).padStart(2, "0")}-01`;
    if (d > billedUntil) break;
    add({ wh: "US", inv: `OTW-${d.replace(/-/g, "")}-S`, date: d, category: "Storage", description: "Monthly storage", amount: 140 + r() * 30, currency: "USD" });
    add({ wh: "US", inv: `OTW-${d.replace(/-/g, "")}-S`, date: d, category: "Account fees", description: "Account management", amount: 50, currency: "USD" });
  }
  add({ wh: "US", inv: "OTW-MISC", date: `${year}-03-09`, category: "Postage", description: "USPS Priority", orderRef: "#99999", amount: 12.4, currency: "USD" }); // unknown order

  // NL: one invoice a month for the month before.
  const nl = orders.filter((o) => o.warehouse === "NL" && o.shipped);
  for (let m = 1; m <= 12; m++) {
    const mm = String(m).padStart(2, "0");
    const invDate = m === 12 ? `${year + 1}-01-05` : `${year}-${String(m + 1).padStart(2, "0")}-05`;
    if (invDate > today) break;
    const inv = `${year}${mm}01`;
    const inMonth = nl.filter((o) => o.createdAt.slice(0, 7) === `${year}-${mm}`);
    const totalsOnly = m >= 2 && m <= 4;
    let pickSum = 0;
    let postSum = 0;
    for (const o of inMonth) {
      const pk = 2.6 + r() * 0.8;
      const post = EU.includes(o.country) ? 6 + r() * 7 : 14 + r() * 10;
      pickSum += pk;
      postSum += post;
      if (!totalsOnly) {
        add({ wh: "NL", inv, date: invDate, category: "Pick & pack", description: "Outbound order", orderRef: o.name, country: o.country, amount: pk, currency: "EUR" });
        add({ wh: "NL", inv, date: invDate, category: "Postage", description: "DPD parcel", orderRef: o.name, country: o.country, amount: post, currency: "EUR" });
      }
    }
    const storage = 85 + r() * 25;
    if (!totalsOnly) add({ wh: "NL", inv, date: invDate, category: "Storage", description: `Storage ${mm}-${year}`, amount: storage, currency: "EUR" });
    // The invoice lines match the detail files (rounded per line, like the real ones).
    line(inv, invDate, `Outbound ${mm}-${year}`, r2(pickSum), "Pick & pack");
    line(inv, invDate, "Invoice specification parcels DPD", r2(postSum), "Postage");
    line(inv, invDate, `Storage ${mm}-${year}`, r2(storage), "Storage");
    if (m % 4 === 1) line(inv, invDate, "Import Duty", 310 + r() * 120, "Stock import duties");
  }
  // FedEx DDP for non-EU NL orders, billed ~3 months late.
  for (const o of nl.filter((x) => !EU.includes(x.country))) {
    const billed = new Date(Date.parse(o.createdAt) + 95 * 86_400_000).toISOString().slice(0, 10);
    if (billed > today) continue;
    const inv = `DDP-${billed.slice(0, 7)}`;
    add({ wh: "NL", inv, date: billed, category: "DDP duties", description: "BTW / VAT", orderRef: o.name, country: o.country, amount: o.subtotal * 0.2, currency: "EUR" });
    add({ wh: "NL", inv, date: billed, category: "DDP broker", description: "Disbursement fee", orderRef: o.name, country: o.country, amount: 11 + r() * 3, currency: "EUR" });
  }
  const value = { orders, charges, lines };
  cached = { key: today, value };
  return value;
}
