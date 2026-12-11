import { describe, expect, it } from "vitest";
import { bodyParts, checklistItems, forRoles, periodOf, progress, setItem, checklistFromSteps } from "@/lib/checklist";

const body = "Close the month.\n\n- [x] Expenses — ✓ brent 2026-12-02\n- [ ] Payout entry\n- [x] VAT report — ✓ brent 2026-11-04\nThanks";

describe("note checklists", () => {
  it("reads items, and a monthly list only counts this month's ticks", () => {
    expect(progress(body, null)).toEqual({ done: 2, total: 3 });
    expect(progress(body, periodOf("Monthly", "2026-12-11"))).toEqual({ done: 1, total: 3 });
    expect(checklistItems(body, "2026-12")[0]).toMatchObject({ line: 2, text: "Expenses", done: true, by: "brent", at: "2026-12-02" });
    expect(periodOf("", "2026-12-11")).toBeNull();
  });

  it("splits the body into text and item runs", () => {
    expect(bodyParts(body, null).map((p) => p.kind)).toEqual(["text", "items", "text"]);
  });

  it("ticks and unticks a line only if it still reads the same", () => {
    const ticked = setItem(body, 3, "Payout entry", true, "mantas@avantclimbing.com", "2026-12-11")!;
    expect(ticked.split("\n")[3]).toBe("- [x] Payout entry — ✓ mantas 2026-12-11");
    expect(setItem(ticked, 3, "Payout entry", false, "x", "2026-12-11")!.split("\n")[3]).toBe("- [ ] Payout entry");
    expect(setItem(body, 3, "Something else", true, "x", "2026-12-11")).toBeNull();
    expect(setItem(body, 0, "Close the month.", true, "x", "2026-12-11")).toBeNull();
  });

  it("matches notes to roles; no role means everyone", () => {
    expect(forRoles(null, ["Purchasing & product"])).toBe(true);
    expect(forRoles("Purchasing", ["Purchasing & product"])).toBe(true);
    expect(forRoles("Admin", ["Purchasing & product"])).toBe(false);
  });
});

describe("checklistFromSteps", () => {
  it("turns plain lines into unticked items and keeps existing items", () => {
    expect(checklistFromSteps("Turn product Active\n\n- Check collections\n- [x] Done already — ✓ brent 2026-12-01\n")).toBe(
      "- [ ] Turn product Active\n- [ ] Check collections\n- [x] Done already — ✓ brent 2026-12-01",
    );
  });
});
