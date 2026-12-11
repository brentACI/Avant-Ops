import { describe, expect, it } from "vitest";
import { compareValues, parseSort, sortBy, sortHref } from "@/lib/sort";

describe("sort", () => {
  it("orders SKUs naturally and numbers numerically, blanks last both ways", () => {
    const skus = ["1010-B", "1002", "", "1004-SP1", "1004-SP10", "1004-SP2"];
    expect(sortBy(skus, (s) => s, "asc")).toEqual(["1002", "1004-SP1", "1004-SP2", "1004-SP10", "1010-B", ""]);
    const nums = [3, null, 10, 2];
    expect(sortBy(nums, (n) => n, "asc")).toEqual([2, 3, 10, null]);
    expect(sortBy(nums, (n) => n, "desc")).toEqual([10, 3, 2, null]);
    expect(compareValues(Infinity, 5, "asc")).toBe(1);
  });

  it("reads params with a fallback and ignores unknown columns", () => {
    expect(parseSort({ sort: "cogs", dir: "desc" }, ["sku", "cogs"] as const, "sku")).toEqual({ key: "cogs", dir: "desc" });
    expect(parseSort({ sort: "evil" }, ["sku", "cogs"] as const, "sku")).toEqual({ key: "sku", dir: "asc" });
    expect(parseSort({}, ["sku"] as const, null).key).toBeNull();
  });

  it("builds header links that keep filters and flip the active column", () => {
    const params = { status: "Active", q: "chalk", sort: "sku", dir: "asc" };
    expect(sortHref("/products", params, "sku", { key: "sku", dir: "asc" })).toBe("/products?status=Active&q=chalk&sort=sku&dir=desc");
    expect(sortHref("/products", params, "cogs", { key: "sku", dir: "asc" }, "desc")).toBe("/products?status=Active&q=chalk&sort=cogs&dir=desc");
  });
});
