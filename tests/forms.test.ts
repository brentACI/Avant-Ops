import { expect, it } from "vitest";
import { diffForm, todayIso } from "@/lib/forms";
import { poLines, PO_EDITABLE_FIELDS } from "@/schema/tables";

function form(entries: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

it("returns only the fields that changed, with their original values", () => {
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form({
    f_status: "Closed", o_status: "Ordered",
    f_usQty: "500", o_usQty: "500",
    f_unitCost: "4.20", o_unitCost: "4.2",
    f_notes: "  ", o_notes: "",
  }));
  expect(diff).toEqual({ changes: { status: "Closed" }, expected: { status: "Ordered" }, errors: [] });
});

it("reports bad numbers and invalid statuses instead of saving", () => {
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form({
    f_usQty: "five hundred", o_usQty: "500",
    f_status: "Shipped", o_status: "Ordered",
  }));
  expect(diff.changes).toEqual({});
  expect(diff.errors).toHaveLength(2);
});

it("allows clearing an optional field", () => {
  const diff = diffForm(poLines, PO_EDITABLE_FIELDS, form({ f_notes: "", o_notes: "Old note" }));
  expect(diff.changes).toEqual({ notes: null });
});

it("formats today's date in Pacific time", () => {
  expect(todayIso("America/Los_Angeles", new Date("2026-12-11T04:00:00Z"))).toBe("2026-12-10");
});
