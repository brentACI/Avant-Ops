import { describe, expect, it } from "vitest";
import { compareCosts } from "@/lib/cogs-sync";
import { findGaps } from "@/lib/shopify-gaps";
import { PRODUCT_STATUSES } from "@/schema/db";

describe("Internal product status (warehouse-only SKUs like inserts)", () => {
  const insert = { sku: "INSERT-WHSL-INVT-1", name: "Wholesale invite insert", status: "Internal" };
  it("is a status", () => expect(PRODUCT_STATUSES).toContain("Internal"));
  it("never shows as a COGS or Shopify gap", () => {
    const costs = compareCosts([insert], new Map([["INSERT-WHSL-INVT-1", [{ cost: 0.2, inventoryItemId: "i1" }]]]) as never);
    expect(costs.mismatches).toEqual([]);
    expect(costs.missingInShopify).toEqual([]);
    const gaps = findGaps([insert], new Map());
    expect(gaps.notInShopify).toEqual([]);
    expect(Object.values(gaps.sections).flat()).toEqual([]);
  });
});
