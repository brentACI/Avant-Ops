import { describe, expect, it } from "vitest";
import { fetchShipheroProducts, shipheroProductsCsv } from "@/lib/shiphero-export";
import { parseWarehouseCsv } from "@/lib/product-import";

describe("ShipHero product export", () => {
  it("pages through products with queries only, and writes a CSV the import reads", async () => {
    const calls: string[] = [];
    const pages = [
      { products: { data: { pageInfo: { hasNextPage: true, endCursor: "c1" }, edges: [{ node: { sku: "1016", name: "Rip Strip", tariff_code: "6307909890", country_of_manufacture: "CN", dimensions: { weight: "0.27", height: "1", width: "2.5", length: "10" } } }] } } },
      { products: { data: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [{ node: { sku: "1001", name: "Cam", dimensions: { weight: "0", height: "0", width: "0", length: "0" } } }, { node: { sku: "1016", name: "dupe" } }] } } },
    ];
    const run = async <T,>(q: string): Promise<T> => {
      calls.push(q);
      return pages[calls.length - 1] as T;
    };
    const nodes = await fetchShipheroProducts(run);
    expect(calls.every((q) => q.trim().startsWith("query"))).toBe(true);
    const { csv, count } = shipheroProductsCsv(nodes);
    expect(count).toBe(2);
    const rows = parseWarehouseCsv(csv);
    expect(rows).toEqual([
      { sku: "1001", values: {} },
      { sku: "1016", values: { weightLbs: 0.27, lengthIn: 10, widthIn: 2.5, heightIn: 1, hsCode: "6307909890", countryOfOrigin: "China" } },
    ]);
  });
});
