import { describe, expect, it } from "vitest";
import { countryCode, findGaps, hsMatch, pushPlan, variantInfoMap } from "@/lib/shopify-gaps";

describe("gaps vs Shopify", () => {
  const shop = variantInfoMap([
    { sku: "1001", price: "24.50", barcodes: { nodes: [{ value: "198168000011" }] }, inventoryItem: { harmonizedSystemCode: "950699", countryCodeOfOrigin: "CN", measurement: { weight: { unit: "OUNCES", value: 8 } } } },
    { id: "gid://v/4", product: { id: "gid://p/4" }, sku: "1004", price: "59.95", barcode: "", inventoryItem: { harmonizedSystemCode: "", countryCodeOfOrigin: "VN", measurement: { weight: { unit: "POUNDS", value: 0 } } } },
  ]);

  it("reads Shopify variants (barcodes or barcode, weight in lbs)", () => {
    expect(shop.get("1001")).toEqual({ sku: "1001", price: 24.5, barcode: "198168000011", hsCode: "950699", origin: "CN", weightLbs: 0.5, variants: [] });
    expect(shop.get("1004")?.weightLbs).toBeNull();
  });

  it("maps country names to codes", () => {
    expect(countryCode("Vietnam")).toBe("VN");
    expect(countryCode("China")).toBe("CN");
    expect(countryCode("cn")).toBe("CN");
    expect(countryCode("Narnia")).toBe("");
  });

  it("treats a longer HS code as matching its 6-digit start", () => {
    expect(hsMatch("9506.99.0000", "950699")).toBe(true);
    expect(hsMatch("950691", "950699")).toBe(false);
  });

  it("lists each gap by section; matching fields stay out", () => {
    const { sections, notInShopify } = findGaps(
      [
        { sku: "1001", name: "Cam", status: "Active", retailPrice: 24.5, unitBarcode: "198168000011", hsCode: "9506990000", countryOfOrigin: "China", weightLbs: 0.5, lengthIn: 1, widthIn: 1, heightIn: 1 },
        { sku: "1004", name: "Harness", status: "Active", retailPrice: 64.95, unitBarcode: "198168000042", hsCode: "", countryOfOrigin: "Vietnam", weightLbs: 1.2 },
        { sku: "1099", name: "New", status: "Active" },
        { sku: "1050", name: "Old", status: "Discontinued" },
      ],
      shop,
    );
    expect(notInShopify).toEqual(["1099"]);
    expect(sections["Retail price"].map((g) => g.sku)).toEqual(["1004"]);
    expect(sections["Barcode"].map((g) => g.shopify)).toEqual([""]);
    expect(sections["Tariff code & origin"].map((g) => `${g.sku} ${g.field}`)).toEqual(["1004 HS code"]);
    expect(sections["Weight & dimensions"].map((g) => `${g.sku} ${g.field}`)).toEqual(["1004 Weight (lbs)", "1004 Dimensions (in)"]);
  });

  it("pushes only rows the app has a value for, one call per Shopify product", () => {
    const { sections } = findGaps(
      [{ sku: "1004", name: "Harness", status: "Active", retailPrice: 64.95, unitBarcode: "198168000042", hsCode: "9506.99.0000", countryOfOrigin: "Vietnam", weightLbs: 1.2 }],
      shop,
    );
    expect(sections["Weight & dimensions"].find((g) => g.field === "Dimensions (in)")?.push).toBeUndefined();
    const plan = pushPlan([...sections["Retail price"], ...sections["Tariff code & origin"], ...sections["Weight & dimensions"]], shop);
    expect([...plan.keys()]).toEqual(["gid://p/4"]);
    expect(plan.get("gid://p/4")).toEqual([
      { id: "gid://v/4", price: "64.95", inventoryItem: { harmonizedSystemCode: "9506990000", measurement: { weight: { unit: "POUNDS", value: 1.2 } } } },
    ]);
  });
});
