import { describe, expect, it } from "vitest";
import { planUndo } from "@/lib/undo";
import { products } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";

describe("undo last save", () => {
  it("restores old values only where the field still holds what the save wrote", () => {
    const rows = [{ rowNumber: 2, values: { sku: "1004", cogs: 10, leadTimeDays: 90, name: "Harness" } }] as unknown as SheetRecord[];
    const log = [
      { timestamp: "t", user: "a@x", table: "Products", recordId: "1004", field: "COGS (USD)", oldValue: "9.5", newValue: "10" },
      { timestamp: "t", user: "a@x", table: "Products", recordId: "1004", field: "Lead Time (days)", oldValue: "45", newValue: "60" },
      { timestamp: "t", user: "a@x", table: "Products", recordId: "9999", field: "Name", oldValue: "x", newValue: "y" },
    ];
    const plan = planUndo(log, (t) => (t === products ? rows : []));
    expect(plan.edits.map((e) => e.changes)).toEqual([{ cogs: 9.5 }]);
    expect(plan.skipped).toEqual(["1004 Lead Time (days): changed again since", "9999: no longer there"]);
  });
});
