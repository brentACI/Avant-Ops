import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { buildShipheroPo, pickWarehouse, sendPoToShiphero, usLines } from "@/lib/shiphero-po";

const line = (o: Record<string, string | number | null>) => ({ poNumber: "PO90", status: "Ordered", dateCreated: "2026-12-01", vendor: "Harbor Buckle Ltd.", ...o });

describe("ShipHero PO", () => {
  const lines = [
    line({ lineId: "a", sku: "1004", productName: "LRS Chest Harness", usQty: 100, nlQty: 50, unitCost: 9.4 }),
    line({ lineId: "b", sku: "1016", productName: "Rip Strip", usQty: 0, nlQty: 200, unitCost: 3.1 }),
    line({ lineId: "c", sku: "1004", productName: "LRS Chest Harness", usQty: 25, unitCost: 9.4 }),
    line({ lineId: "d", sku: "1025", usQty: 40, unitCost: 4.2, status: "Canceled" }),
  ];

  it("sends only open US warehouse units, adding repeated SKUs together", () => {
    expect(usLines(lines).map((l) => l.lineId)).toEqual(["a", "c"]);
    const po = buildShipheroPo("PO90", lines, { warehouseId: "W1", weightBySku: new Map([["1004", 0.5]]) });
    expect(po.line_items).toEqual([
      { sku: "1004", quantity: 125, price: "9.40", product_name: "LRS Chest Harness", expected_weight_in_lbs: "62.5", fulfillment_status: "pending", quantity_received: 0 },
    ]);
    expect(po).toMatchObject({ po_number: "PO90", warehouse_id: "W1", subtotal: "1175.00", total_price: "1175.00", shipping_price: "0.00", po_date: "2026-12-01T00:00:00" });
  });

  it("refuses a PO with nothing for the US warehouse", () => {
    expect(() => buildShipheroPo("PO91", [lines[1]], { warehouseId: "W1" })).toThrow(/no open lines for the US warehouse/);
  });

  it("picks the only warehouse, or the named one", () => {
    expect(pickWarehouse([{ id: "W1", identifier: "OTW" }], "").id).toBe("W1");
    const two = [{ id: "W1", identifier: "OTW" }, { id: "W2", identifier: "Other" }];
    expect(() => pickWarehouse(two, "")).toThrow(/Name the US one/);
    expect(pickWarehouse(two, "other").id).toBe("W2");
    expect(() => pickWarehouse(two, "Nope")).toThrow(/no warehouse called/);
  });

  it("matches the vendor by name and makes exactly one write: purchase_order_create", async () => {
    const calls: string[] = [];
    const gql = async <T,>(q: string, v?: Record<string, unknown>) => {
      calls.push(q);
      if (q.includes("Warehouses")) return { account: { data: { warehouses: [{ id: "W1", identifier: "OTW" }] } } } as T;
      if (q.includes("Vendors")) return { vendors: { data: { edges: [{ node: { id: "V9", name: "harbor buckle ltd." } }] } } } as T;
      const data = v?.data as { po_number: string; vendor_id?: string };
      expect(data.vendor_id).toBe("V9");
      return { purchase_order_create: { purchase_order: { id: "PO-ID", po_number: data.po_number } } } as T;
    };
    const r = await sendPoToShiphero("PO90", lines, { warehouseSetting: "", weightBySku: new Map() }, gql);
    expect(r).toMatchObject({ id: "PO-ID", lines: 1, units: 125, vendorMatched: true, warehouse: "OTW" });
    expect(calls.filter((q) => q.trim().startsWith("mutation"))).toHaveLength(1);
  });

  // Brent, 2026-12-11: the app writes only purchase orders to ShipHero, never product data.
  it("has no ShipHero mutation other than purchase_order_create anywhere in the code", () => {
    const files: string[] = [];
    const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : /\.tsx?$/.test(f) && files.push(join(d, f))));
    walk(join(process.cwd(), "src"));
    const shipheroFiles = files.filter((f) => /shiphero/i.test(readFileSync(f, "utf8")));
    const mutations = shipheroFiles.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/\b(product|inventory|vendor|kit|warehouse_product|order)_[a-z_]+(?=\s*\()/g)].map((m) => `${f}: ${m[0]}`));
    expect(mutations.filter((m) => !m.endsWith("purchase_order_create") && /_(create|update|delete|add|remove|replace|subtract|sync)/.test(m))).toEqual([]);
    // Every ShipHero mutation in the code: creating POs, and registering the PO Update webhook (instant receipts).
    const all = shipheroFiles.flatMap((f) => [...readFileSync(f, "utf8").matchAll(/`mutation\s+\w+[^{]*\{\s*(\w+)\(/g)].map((m) => m[1]));
    expect([...new Set(all)].sort()).toEqual(["purchase_order_create", "webhook_create", "webhook_delete"]);
  });
});
