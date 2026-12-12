import { describe, expect, it } from "vitest";
import { draftLaunchGroups } from "@/lib/product-notes";
import type { CellValue } from "@/schema/types";

describe("draftLaunchGroups", () => {
  it("pairs drafts by launch group and shares the saved checklist", () => {
    const rows: Record<string, CellValue>[] = [
      { sku: "1026-RED", name: "Clip Red", status: "Draft", launchGroup: "1026 colors", launchChecklist: "- [x] A — ✓ Brent 2026-12-11\n- [ ] B" },
      { sku: "1026-BLK", name: "Clip Black", status: "Draft", launchGroup: "1026 Colors" },
      { sku: "1031", name: "Solo", status: "Concept" },
      { sku: "1001", name: "Live", status: "Active", launchGroup: "1026 colors" },
    ];
    const g = draftLaunchGroups(rows, "- [ ] A\n- [ ] B");
    expect(g.map((x) => x.products.map((p) => p.sku))).toEqual([["1026-BLK", "1026-RED"], ["1031"]]);
    expect(g[0].body).toContain("[x] A");
    expect(g[0].body.split("\n")).toHaveLength(2);
    expect(g[1].body).toBe("- [ ] A\n- [ ] B");
    expect(g[1].group).toBe("");
    expect(g.map((x) => x.stage)).toEqual(["Draft", "Concept"]);
  });
});

describe("mergeTicks", () => {
  it("follows the current steps and keeps ticks whose wording matches", async () => {
    const { mergeTicks } = await import("@/lib/checklist");
    const saved = "- [x] Old step — ✓ brent 2026-12-01\n- [x] Keep me — ✓ brent 2026-12-02\n- [ ] Untouched";
    expect(mergeTicks(saved, "- [ ] New first\n- [ ] keep me\n- [ ] Untouched")).toBe("- [ ] New first\n- [x] Keep me — ✓ brent 2026-12-02\n- [ ] Untouched");
    expect(mergeTicks(saved, "")).toBe(saved);
  });
});
