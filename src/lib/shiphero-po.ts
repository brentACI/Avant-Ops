/**
 * Sending a PO's US warehouse lines to ShipHero (roadmap 20).
 *
 * Brent, 2026-12-11, important: a light touch. This creates purchase orders and reads what it needs to
 * (warehouses, vendors). It never creates or changes products, vendors or inventory in ShipHero. A SKU
 * ShipHero doesn't know makes ShipHero refuse the PO; the fix is the product upload, done by hand.
 *
 * The fields match what Brent fills in by hand: SKU, quantity, unit price, product name, expected weight,
 * vendor, PO number and date, plus the US warehouse.
 */
import type { CellValue } from "@/schema/types";
import { shipheroGraphql } from "./shiphero";

type Values = Record<string, CellValue>;
type Graphql = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

const num = (v: CellValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : Number(v) || 0);
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);

export interface ShipheroLine {
  sku: string;
  quantity: number;
  price: string;
  product_name: string;
  expected_weight_in_lbs: string;
  fulfillment_status: "pending";
  quantity_received: 0;
  vendor_id?: string;
}

export interface ShipheroPoInput {
  po_number: string;
  po_date?: string;
  warehouse_id: string;
  vendor_id?: string;
  subtotal: string;
  shipping_price: string;
  total_price: string;
  fulfillment_status: "pending";
  po_note: string;
  line_items: ShipheroLine[];
}

/** The lines that go to ShipHero: open lines with US warehouse units. */
export function usLines(lines: Values[]): Values[] {
  return lines.filter((l) => num(l.usQty) > 0 && l.status !== "Canceled" && l.status !== "Closed");
}

/**
 * Builds the purchase_order_create input from a PO's lines. Only US warehouse quantities go
 * (ShipHero runs the US warehouse; the EU warehouse and the design office are elsewhere).
 */
export function buildShipheroPo(
  poNumber: string,
  lines: Values[],
  opts: { warehouseId: string; vendorId?: string; weightBySku?: Map<string, number | null> },
): ShipheroPoInput {
  const picked = usLines(lines);
  if (!picked.length) throw new Error(`PO ${poNumber} has no open lines for the US warehouse, so there's nothing to send to ShipHero.`);
  const bySku = new Map<string, ShipheroLine>();
  for (const l of picked) {
    const sku = String(l.sku ?? "").trim();
    if (!sku) throw new Error(`A line on PO ${poNumber} has no SKU.`);
    const qty = Math.round(num(l.usQty));
    const weight = opts.weightBySku?.get(sku) ?? null;
    const prev = bySku.get(sku);
    // ShipHero overrides a repeated SKU with the last line, so lines of the same SKU are added together.
    const quantity = (prev?.quantity ?? 0) + qty;
    bySku.set(sku, {
      sku,
      quantity,
      price: money(num(l.unitCost)),
      product_name: String(l.productName ?? "") || sku,
      expected_weight_in_lbs: weight ? (Math.round(weight * quantity * 1000) / 1000).toString() : "0",
      fulfillment_status: "pending",
      quantity_received: 0,
      ...(opts.vendorId ? { vendor_id: opts.vendorId } : {}),
    });
  }
  const items = [...bySku.values()];
  const subtotal = items.reduce((s, i) => s + i.quantity * Number(i.price), 0);
  const created = picked.map((l) => String(l.dateCreated ?? "")).find((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return {
    po_number: poNumber,
    ...(created ? { po_date: `${created}T00:00:00` } : {}),
    warehouse_id: opts.warehouseId,
    ...(opts.vendorId ? { vendor_id: opts.vendorId } : {}),
    subtotal: money(subtotal),
    shipping_price: "0.00",
    total_price: money(subtotal),
    fulfillment_status: "pending",
    po_note: "Sent from Avant HQ",
    line_items: items,
  };
}

export interface Warehouse {
  id: string;
  identifier: string;
}

/** The account's warehouses (read only). */
export async function shipheroWarehouses(gql: Graphql = shipheroGraphql): Promise<Warehouse[]> {
  const d = await gql<{ account: { data: { warehouses: { id: string; identifier: string | null }[] } } }>(
    `query Warehouses { account { request_id data { warehouses { id identifier } } } }`,
  );
  return d.account.data.warehouses.map((w) => ({ id: w.id, identifier: w.identifier ?? w.id }));
}

/** Picks the warehouse: the setting (name or ID) if given, else the account's only warehouse. */
export function pickWarehouse(all: Warehouse[], wanted: string): Warehouse {
  const w = wanted.trim().toLowerCase();
  if (w) {
    const hit = all.find((x) => x.id.toLowerCase() === w || x.identifier.toLowerCase() === w);
    if (!hit) throw new Error(`ShipHero has no warehouse called "${wanted}". It has: ${all.map((x) => x.identifier).join(", ") || "none"}. Fix it in Settings → POs.`);
    return hit;
  }
  if (all.length === 1) return all[0];
  throw new Error(`ShipHero has ${all.length} warehouses (${all.map((x) => x.identifier).join(", ")}). Name the US one in Settings → POs → ShipHero warehouse.`);
}

/** The ShipHero vendor with this name, if there is one (read only; the app never creates vendors there). */
export async function findShipheroVendor(name: string, gql: Graphql = shipheroGraphql): Promise<string | undefined> {
  const n = name.trim().toLowerCase();
  if (!n) return undefined;
  const d = await gql<{ vendors: { data: { edges: { node: { id: string; name: string | null } }[] } } }>(
    `query Vendors { vendors { request_id data(first: 500) { edges { node { id name } } } } }`,
  );
  return d.vendors.data.edges.find((e) => (e.node.name ?? "").trim().toLowerCase() === n)?.node.id;
}

/** Creates the PO in ShipHero. The only write the app makes there. */
export async function createShipheroPo(input: ShipheroPoInput, gql: Graphql = shipheroGraphql): Promise<{ id: string; poNumber: string }> {
  const d = await gql<{ purchase_order_create: { purchase_order: { id: string; po_number: string } | null } }>(
    `mutation CreatePO($data: CreatePurchaseOrderInput!) { purchase_order_create(data: $data) { request_id purchase_order { id po_number } } }`,
    { data: input },
  );
  const po = d.purchase_order_create.purchase_order;
  if (!po) throw new Error("ShipHero didn't return the new PO.");
  return { id: po.id, poNumber: po.po_number };
}

/** Everything in one go: warehouse, vendor match, build, create. */
export async function sendPoToShiphero(
  poNumber: string,
  lines: Values[],
  opts: { warehouseSetting: string; weightBySku: Map<string, number | null> },
  gql: Graphql = shipheroGraphql,
): Promise<{ id: string; poNumber: string; lines: number; units: number; vendorMatched: boolean; warehouse: string }> {
  const warehouse = pickWarehouse(await shipheroWarehouses(gql), opts.warehouseSetting);
  const vendorName = [...new Set(usLines(lines).map((l) => String(l.vendor ?? "").trim()).filter(Boolean))];
  const vendorId = vendorName.length === 1 ? await findShipheroVendor(vendorName[0], gql).catch(() => undefined) : undefined;
  const input = buildShipheroPo(poNumber, lines, { warehouseId: warehouse.id, vendorId, weightBySku: opts.weightBySku });
  const made = await createShipheroPo(input, gql);
  return { ...made, lines: input.line_items.length, units: input.line_items.reduce((s, i) => s + i.quantity, 0), vendorMatched: !!vendorId, warehouse: warehouse.identifier };
}

export interface ShipheroPoStatus {
  id: string;
  poNumber: string;
  status: string;
  tracking: string;
  lines: { sku: string; quantity: number; received: number; rejected: number }[];
}

/** Reads a PO back from ShipHero (read only): status, tracking and units received per SKU. */
export async function fetchShipheroPo(id: string, gql: Graphql = shipheroGraphql): Promise<ShipheroPoStatus> {
  const d = await gql<{
    purchase_order: {
      data: {
        id: string;
        po_number: string;
        fulfillment_status: string | null;
        tracking_number: string | null;
        line_items: { edges: { node: { sku: string; quantity: number | null; quantity_received: number | null; quantity_rejected: number | null } }[] };
      } | null;
    };
  }>(
    `query PurchaseOrder($id: String!) { purchase_order(id: $id) { request_id data { id po_number fulfillment_status tracking_number line_items(first: 100) { edges { node { sku quantity quantity_received quantity_rejected } } } } } }`,
    { id },
  );
  const po = d.purchase_order.data;
  if (!po) throw new Error(`ShipHero has no PO with id ${id}.`);
  return {
    id: po.id,
    poNumber: po.po_number,
    status: po.fulfillment_status ?? "",
    tracking: po.tracking_number ?? "",
    lines: po.line_items.edges.map((e) => ({ sku: e.node.sku, quantity: e.node.quantity ?? 0, received: e.node.quantity_received ?? 0, rejected: e.node.quantity_rejected ?? 0 })),
  };
}

/**
 * The app's US received counts after a ShipHero read: ShipHero's received units per SKU are spread over
 * the PO's lines of that SKU in order, each up to its US quantity. Counts only go up (a count typed in
 * the app that's already higher is kept). A line whose units are all in becomes Received.
 */
export function receiveFromShiphero(lines: { rowKey: string; values: Values }[], sh: ShipheroPoStatus, today: string): { rowKey: string; changes: Record<string, CellValue> }[] {
  const got = new Map<string, number>();
  for (const l of sh.lines) got.set(l.sku, (got.get(l.sku) ?? 0) + l.received);
  const out: { rowKey: string; changes: Record<string, CellValue> }[] = [];
  for (const { rowKey, values: v } of lines) {
    if (num(v.usQty) <= 0 || v.status === "Canceled" || v.status === "Closed") continue;
    const sku = String(v.sku ?? "");
    const left = got.get(sku) ?? 0;
    const want = Math.min(num(v.usQty), left);
    got.set(sku, left - want);
    const before = num(v.usReceived);
    if (want <= before) continue;
    const changes: Record<string, CellValue> = { usReceived: want, receivedDate: today };
    const outstanding = num(v.usQty) - want + Math.max(0, num(v.nlQty) - num(v.nlReceived)) + Math.max(0, num(v.officeQty) - num(v.officeReceived));
    if (outstanding <= 0 && v.status !== "Received") changes.status = "Received";
    out.push({ rowKey, changes });
  }
  return out;
}
