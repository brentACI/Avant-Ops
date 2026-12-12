/**
 * Fulfillment KPIs (roadmap 18): what fulfillment really costs per order against what customers paid
 * for shipping and duties, per warehouse and month.
 *
 * The rules, in short:
 * - Costs follow the ORDER's month, not the invoice date (3PL NL bills a month later; FedEx bills DDP
 *   duties weeks or months later).
 * - Per-order charges (pick & pack, postage, packaging, DDP) come from the billing detail files and are
 *   matched to Shopify orders by order number.
 * - Everything billed that isn't tied to an order in the year (storage, inbound receiving, account fees,
 *   invoices with no detail file, charges for unknown orders) is overhead for the month it was billed in.
 *   Nothing billed is dropped.
 * - Import duties on stock coming into the EU are landed cost of the inventory, shown on their own and
 *   left out of the fulfillment numbers.
 * - A shipped order with no postage or pick charge yet gets an estimate: the average for its lane
 *   (domestic/EU vs international/DDP) that month, else that year. A DDP order (UK, CH, NO…) whose
 *   duties aren't billed yet gets the year's average DDP cost. No estimate is made for a month whose
 *   costs only came as invoice totals (the money is already counted as overhead).
 */
import { DDP_CATEGORIES, ORDER_CATEGORIES, classifyLine, type ChargeCategory } from "./fulfillment-detail";

export type Warehouse = "US" | "NL";

export interface KpiOrder {
  name: string;
  createdAt: string;
  subtotal: number;
  shipping: number;
  duties: number;
  country: string;
  warehouse: Warehouse;
  shipped: boolean;
}

export interface KpiCharge {
  warehouse: string;
  invoiceNumber: string;
  date: string;
  category: ChargeCategory;
  orderRef: string;
  amount: number;
  currency: string;
  description?: string;
}

export interface KpiInvoiceLine {
  warehouse: string;
  invoiceNumber: string;
  invoiceDate: string;
  description: string;
  amount: number;
  currency: string;
}

export interface CostRow {
  key: string;
  /** Shipped orders (the KPIs are per shipped order). Not-yet-shipped ones are in `unshipped`. */
  orders: number;
  /** Shipped orders with both a pick and a postage charge. */
  withData: number;
  /** Shipped orders missing postage and/or pick (estimated). */
  missing: number;
  /** DDP orders whose duties aren't billed yet (estimated). */
  ddpMissing: number;
  unshipped: number;
  gross: number;
  collectedShipping: number;
  collectedDuties: number;
  direct: number;
  estimated: number;
  overhead: number;
  total: number;
  /** True when some of the month's outbound costs came only as invoice totals. */
  invoiceTotalsOnly: boolean;
}

export interface WarehouseKpis {
  warehouse: Warehouse;
  months: CostRow[];
  lanes: CostRow[];
  countries: CostRow[];
  year: CostRow;
  missingOrders: { name: string; month: string; lacks: string }[];
  unmatched: { count: number; amount: number };
  priorYear: { count: number; amount: number };
  stockImportDuties: number;
  byCategory: Record<string, number>;
  /**
   * The costs this warehouse bills per order (postage, pick & pack). "Full cost data" means an order has
   * every one of these; costs billed only as invoice totals don't count against it (Brent, 2026-12-12:
   * full data read 0% because NL bills pick & pack only as totals). Empty: no per-order bills yet.
   */
  perOrder: ("postage" | "handling")[];
}

export const EU = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "MC"]);

export const laneOf = (wh: Warehouse, country: string) => (wh === "NL" ? (EU.has(country) || !country ? "EU" : "Non-EU (DDP)") : country === "US" || !country ? "US" : "International");

const r2 = (n: number) => Math.round(n * 100) / 100;
const monthOf = (iso: string, timeZone: string) => new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString("en-CA", { timeZone }).slice(0, 7);
const orderNo = (ref: string) => Number(ref.replace(/\D/g, "")) || 0;
/** "Outbound 11-2026" → 2026-11. */
const periodOf = (description: string) => {
  const m = description.match(/\b(0[1-9]|1[0-2])[-/](20\d{2})\b/);
  return m ? `${m[2]}-${m[1]}` : "";
};

const emptyRow = (key: string): CostRow => ({ key, orders: 0, withData: 0, missing: 0, ddpMissing: 0, unshipped: 0, gross: 0, collectedShipping: 0, collectedDuties: 0, direct: 0, estimated: 0, overhead: 0, total: 0, invoiceTotalsOnly: false });

type Component = "handling" | "postage" | "ddp";
const componentOf = (c: ChargeCategory): Component | null => (c === "Postage" ? "postage" : c === "Pick & pack" || c === "Packaging" ? "handling" : DDP_CATEGORIES.includes(c) ? "ddp" : null);

export interface KpiOptions {
  year: number;
  eurUsd: number;
  timeZone: Record<Warehouse, string>;
}

/** All the numbers for one warehouse and year. */
export function warehouseKpis(wh: Warehouse, allOrders: KpiOrder[], allCharges: KpiCharge[], allLines: KpiInvoiceLine[], opt: KpiOptions): WarehouseKpis {
  const usd = (amount: number, currency: string) => (currency === "EUR" ? amount * opt.eurUsd : currency === "USD" ? amount : 0);
  const tz = opt.timeZone[wh];
  const yearStr = String(opt.year);
  // Every order of the year (any warehouse), for matching and for "is this charge for last year?".
  const yearOrders = allOrders.filter((o) => monthOf(o.createdAt, opt.timeZone[o.warehouse]).startsWith(yearStr));
  const byName = new Map(yearOrders.map((o) => [o.name, o]));
  const firstNo = Math.min(...yearOrders.map((o) => orderNo(o.name)).filter(Boolean), Infinity);
  const orders = yearOrders.filter((o) => o.warehouse === wh);
  const charges = allCharges.filter((c) => c.warehouse === wh);

  // Per-order costs, by component.
  const per = new Map<string, Record<Component, number>>();
  const overheadByMonth = new Map<string, number>();
  const addOverhead = (month: string, n: number) => {
    if (month.startsWith(yearStr)) overheadByMonth.set(month, (overheadByMonth.get(month) ?? 0) + n);
  };
  const byCategory: Record<string, number> = {};
  const unmatched = { count: 0, amount: 0 };
  const priorYear = { count: 0, amount: 0 };
  const detailByInvoice = new Map<string, number>();
  for (const c of charges) {
    const amount = usd(c.amount, c.currency);
    detailByInvoice.set(c.invoiceNumber, (detailByInvoice.get(c.invoiceNumber) ?? 0) + amount);
    const comp = componentOf(c.category);
    const order = c.orderRef ? byName.get(c.orderRef) : undefined;
    if (ORDER_CATEGORIES.includes(c.category) && c.orderRef && !order) {
      if (orderNo(c.orderRef) < firstNo) {
        priorYear.count++;
        priorYear.amount += amount;
        continue; // last year's order: it belongs to last year's numbers
      }
      if (!c.date.startsWith(yearStr)) continue;
      unmatched.count++;
      unmatched.amount += amount;
    }
    if (order && comp) {
      const p = per.get(order.name) ?? { handling: 0, postage: 0, ddp: 0 };
      p[comp] += amount;
      per.set(order.name, p);
      if (monthOf(order.createdAt, tz).startsWith(yearStr)) byCategory[c.category] = (byCategory[c.category] ?? 0) + amount;
    } else if ((periodOf(c.description ?? "") || c.date).startsWith(yearStr)) {
      // "Storage 01-2026" billed in February is January's cost.
      addOverhead(periodOf(c.description ?? "") || c.date.slice(0, 7), amount);
      byCategory[c.category] = (byCategory[c.category] ?? 0) + amount;
    }
  }

  // Which costs come per order here: a part counts once at least a fifth of the year's shipped orders have
  // it on a per-order bill. The rest is billed in bulk and lands in overhead.
  const shippedHere = orders.filter((o) => o.shipped);
  const share = (comp: Component) => (shippedHere.length ? shippedHere.filter((o) => (per.get(o.name)?.[comp] ?? 0) > 0).length / shippedHere.length : 0);
  const perOrder = (["postage", "handling"] as const).filter((c) => share(c) >= 0.2);

  // Invoices (NL): money the detail files don't explain is overhead in the month it covers. Months whose
  // outbound costs came only as invoice totals are marked (no estimates there).
  let stockImportDuties = 0;
  const totalsOnly = new Set<string>();
  const lineGroups = new Map<string, KpiInvoiceLine[]>();
  for (const l of allLines.filter((x) => x.warehouse === wh)) lineGroups.set(l.invoiceNumber, [...(lineGroups.get(l.invoiceNumber) ?? []), l]);
  for (const [inv, lines] of lineGroups) {
    let rest = 0;
    // The month the invoice covers: from a line like "Outbound 11-2026", else its date.
    const month = lines.map((l) => periodOf(l.description)).find(Boolean) || lines[0].invoiceDate.slice(0, 7);
    for (const l of lines) {
      const cat = classifyLine(l.description);
      const amount = usd(l.amount, l.currency);
      const m = periodOf(l.description) || month;
      if (cat === "Stock import duties") {
        if (l.invoiceDate.startsWith(yearStr)) stockImportDuties += amount;
        continue;
      }
      rest += amount;
      if (!detailByInvoice.has(inv) && m.startsWith(yearStr)) {
        addOverhead(m, amount);
        byCategory[`${cat} (invoice totals)`] = (byCategory[`${cat} (invoice totals)`] ?? 0) + amount;
        const comp = componentOf(cat);
        if (comp && comp !== "ddp" && (perOrder.includes(comp) || !perOrder.length)) totalsOnly.add(m);
      }
    }
    // Rounding, or a line the detail files don't cover.
    const gap = rest - (detailByInvoice.get(inv) ?? 0);
    if (detailByInvoice.has(inv) && Math.abs(gap) >= 0.5) addOverhead(month, gap);
  }

  // Averages for the estimates: per lane and month, then per lane for the year.
  const avg = new Map<string, { sum: number; n: number }>();
  const note = (key: string, v: number) => {
    const a = avg.get(key) ?? { sum: 0, n: 0 };
    a.sum += v;
    a.n++;
    avg.set(key, a);
  };
  for (const o of orders) {
    const p = per.get(o.name);
    if (!p || !o.shipped) continue;
    const lane = laneOf(wh, o.country);
    const month = monthOf(o.createdAt, tz);
    for (const comp of ["handling", "postage", "ddp"] as const) {
      if (p[comp] > 0) {
        note(`${lane}|${month}|${comp}`, p[comp]);
        note(`${lane}|year|${comp}`, p[comp]);
      }
    }
  }
  const mean = (lane: string, month: string, comp: Component) => {
    const a = (comp !== "ddp" && avg.get(`${lane}|${month}|${comp}`)) || avg.get(`${lane}|year|${comp}`);
    return a && a.n ? a.sum / a.n : 0;
  };

  const months = new Map<string, CostRow>();
  const lanes = new Map<string, CostRow>();
  const countries = new Map<string, CostRow>();
  const year = emptyRow(yearStr);
  const missingOrders: WarehouseKpis["missingOrders"] = [];
  const get = (map: Map<string, CostRow>, key: string) => map.get(key) ?? (map.set(key, emptyRow(key)), map.get(key)!);
  for (const o of orders) {
    const month = monthOf(o.createdAt, tz);
    const lane = laneOf(wh, o.country);
    const rows = [get(months, month), get(lanes, lane), get(countries, o.country || "?"), year];
    if (!o.shipped) {
      for (const r of rows) r.unshipped++;
      continue;
    }
    const p = per.get(o.name) ?? { handling: 0, postage: 0, ddp: 0 };
    const direct = p.handling + p.postage + p.ddp;
    let estimated = 0;
    const lacks: string[] = [];
    const ddpLane = wh === "NL" && lane !== "EU";
    if (!totalsOnly.has(month)) {
      if (perOrder.includes("postage") && !p.postage) {
        estimated += mean(lane, month, "postage");
        lacks.push("postage");
      }
      if (perOrder.includes("handling") && !p.handling) {
        estimated += mean(lane, month, "handling");
        lacks.push("pick & pack");
      }
    }
    if (ddpLane && !p.ddp) {
      estimated += mean(lane, month, "ddp");
      lacks.push("DDP duties");
    }
    if (lacks.length && !(lacks.length === 1 && lacks[0] === "DDP duties")) missingOrders.push({ name: o.name, month, lacks: lacks.join(", ") });
    for (const r of rows) {
      r.orders++;
      r.gross += o.subtotal;
      r.collectedShipping += o.shipping;
      r.collectedDuties += o.duties;
      r.direct += direct;
      r.estimated += estimated;
      if (perOrder.length && perOrder.every((c) => p[c] > 0)) r.withData++;
      else if (perOrder.length && !totalsOnly.has(month)) r.missing++;
      if (ddpLane && !p.ddp) r.ddpMissing++;
    }
  }
  // Overhead: per month as billed; lanes and countries get a share by order count.
  for (const [m, n] of overheadByMonth) {
    const row = get(months, m);
    row.overhead += n;
    year.overhead += n;
    if (totalsOnly.has(m)) row.invoiceTotalsOnly = true;
  }
  const shareRows = (map: Map<string, CostRow>, keyOf: (o: KpiOrder) => string) => {
    for (const [m, n] of overheadByMonth) {
      const inMonth = orders.filter((o) => o.shipped && monthOf(o.createdAt, tz) === m);
      if (!inMonth.length) continue;
      for (const o of inMonth) get(map, keyOf(o)).overhead += n / inMonth.length;
    }
  };
  shareRows(lanes, (o) => laneOf(wh, o.country));
  shareRows(countries, (o) => o.country || "?");
  if ([...totalsOnly].some((m) => m.startsWith(yearStr))) year.invoiceTotalsOnly = true;
  const finish = (r: CostRow) => {
    r.total = r2(r.direct + r.estimated + r.overhead);
    for (const k of ["gross", "collectedShipping", "collectedDuties", "direct", "estimated", "overhead"] as const) r[k] = r2(r[k]);
    return r;
  };
  for (const k of Object.keys(byCategory)) byCategory[k] = r2(byCategory[k]);
  return {
    warehouse: wh,
    months: [...months.values()].map(finish).sort((a, b) => a.key.localeCompare(b.key)),
    lanes: [...lanes.values()].map(finish).sort((a, b) => b.orders - a.orders),
    countries: [...countries.values()].map(finish).sort((a, b) => b.orders - a.orders),
    year: finish(year),
    missingOrders: missingOrders.sort((a, b) => a.name.localeCompare(b.name)),
    unmatched: { count: unmatched.count, amount: r2(unmatched.amount) },
    priorYear: { count: priorYear.count, amount: r2(priorYear.amount) },
    stockImportDuties: r2(stockImportDuties),
    byCategory,
    perOrder: [...perOrder],
  };
}

/** The headline ratios of a row. */
export function ratios(r: CostRow) {
  const collected = r.collectedShipping + r.collectedDuties;
  return {
    collected,
    costPerOrder: r.orders ? r.total / r.orders : null,
    /** Collected shipping and duties ÷ what fulfillment cost. */
    recovery: r.total > 0 ? collected / r.total : null,
    /** What fulfillment cost Avant after what customers paid for it, as a share of gross sales (negative = a cost). */
    deficitPct: r.gross > 0 ? (collected - r.total) / r.gross : null,
    costPct: r.gross > 0 ? r.total / r.gross : null,
    /** Shipped orders with full per-order data. */
    coverage: r.orders ? r.withData / r.orders : null,
    /** Share of the total that is estimated. */
    estimatedShare: r.total > 0 ? r.estimated / r.total : null,
  };
}
