import { describe, expect, it } from "vitest";
import { isSubvendorOf, joinVendors, splitVendors } from "@/lib/subvendors";

describe("subvendors", () => {
  it("splits on commas, semicolons and new lines, trimming and de-duplicating", () => {
    expect(splitVendors(" A Co. ;B Ltd\nA Co., ")).toEqual(["A Co.", "B Ltd"]);
    expect(splitVendors(null)).toEqual([]);
  });
  it("joins with comma-space", () => {
    expect(joinVendors(["A", "B", "A"])).toBe("A, B");
  });
  it("ignores the primary vendor", () => {
    expect(isSubvendorOf({ primaryVendor: "A", subvendors: "A, B" }, "A")).toBe(false);
    expect(isSubvendorOf({ primaryVendor: "A", subvendors: "A, B" }, "B")).toBe(true);
  });
});

describe("vendor names with commas", () => {
  it("keeps quoted names and company suffixes together", () => {
    expect(splitVendors('"Yiwu Shuoke Crafts Co., Ltd.", Acme')).toEqual(["Yiwu Shuoke Crafts Co., Ltd.", "Acme"]);
    expect(splitVendors("Yiwu Shuoke Crafts Co., Ltd., Acme")).toEqual(["Yiwu Shuoke Crafts Co., Ltd.", "Acme"]);
    expect(joinVendors(["Yiwu Shuoke Crafts Co., Ltd.", "Acme"])).toBe('"Yiwu Shuoke Crafts Co., Ltd.", Acme');
    expect(splitVendors(joinVendors(["X, Inc.", "Y"]))).toEqual(["X, Inc.", "Y"]);
  });
});
