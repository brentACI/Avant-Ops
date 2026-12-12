import { describe, expect, it } from "vitest";
import { draftLaunchGroups } from "@/lib/product-notes";
import type { CellValue } from "@/schema/types";

describe("draftLaunchGroups", () => {
  it("pairs drafts by launch group and shares the saved checklist", () => {
    const rows: Record<string, CellValue>[] = [
      { sku: "1026-RED", name: "Clip Red", status: "Draft", launchGroup: "1026 colors", launchChecklist: "- [x] A — ✓ Brent 2026-12-11\n- [ ] B" },
      { sku: "1026-BLK", name: "Clip Black", status: "Draft", launchGroup: "1026 Colors" },
      { sku: "1031", name: "Solo", status: "Draft" },
      { sku: "1001", name: "Live", status: "Active", launchGroup: "1026 colors" },
    ];
    const g = draftLaunchGroups(rows, "- [ ] A\n- [ ] B");
    expect(g.map((x) => x.products.map((p) => p.sku))).toEqual([["1026-BLK", "1026-RED"], ["1031"]]);
    expect(g[0].body).toContain("[x] A");
    expect(g[1].body).toBe("- [ ] A\n- [ ] B");
    expect(g[1].group).toBe("");
  });
});
