import { expect, it } from "vitest";
import { diffForm, todayIso } from "@/lib/forms";
import { poLines, PO_EDITABLE_FIELDS } from "@/schema/db";

function form(entries: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

it("returns only the fields that changed, with their original values", () => {
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form({
    f_usQty: "600", o_usQty: "500",
    f_nlQty: "200", o_nlQty: "200",
    f_unitCost: "4.20", o_unitCost: "4.2",
    f_notes: "  ", o_notes: "",
  }));
  expect(diff).toEqual({ changes: { usQty: 600 }, expected: { usQty: 500 }, errors: [] });
});

it("reports bad numbers instead of saving, and ignores fields that aren't editable per line", () => {
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form({
    f_usQty: "five hundred", o_usQty: "500",
    f_status: "Shipped", o_status: "Ordered",
    f_leadTimeDays: "10", o_leadTimeDays: "45",
  }));
  expect(diff.changes).toEqual({});
  expect(diff.errors).toHaveLength(1);
});

it("allows clearing an optional field", () => {
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form({ f_notes: "", o_notes: "Old note" }));
  expect(diff.changes).toEqual({ notes: null });
});

it("formats today's date in Pacific time", () => {
  expect(todayIso("America/Los_Angeles", new Date("2026-12-11T04:00:00Z"))).toBe("2026-12-10");
});
