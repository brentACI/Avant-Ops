import { describe, expect, it } from "vitest";
import { hasLookups, lookupProblems } from "@/lib/lookups";

const lists = { vendors: ["Northwind Webbing Co.", "Apex Metals"], skus: ["1016", "1024"] };

describe("lookup fields", () => {
  it("only accepts vendors and SKUs that exist", () => {
    expect(lookupProblems("products", { primaryVendor: "Northwind Webbing Co." }, lists)).toEqual([]);
    expect(lookupProblems("products", { primaryVendor: null, subvendors: "" }, lists)).toEqual([]);
    expect(lookupProblems("products", { primaryVendor: "Northwnd" }, lists, "1016: ")[0]).toMatch(/^1016: Primary Vendor "Northwnd" isn't in the Vendors list/);
    expect(lookupProblems("products", { subvendors: "Apex Metals, Typo Inc" }, lists)[0]).toMatch(/Subvendors "Typo Inc"/);
    expect(lookupProblems("issues", { sku: "9999" }, lists)[0]).toMatch(/SKU "9999" isn't in the Products list/);
    expect(lookupProblems("vendors", { name: "anything" }, lists)).toEqual([]);
    expect(hasLookups("products", ["unitCost"])).toBe(false);
    expect(hasLookups("products", ["unitCost", "primaryVendor"])).toBe(true);
  });
});
