import { describe, expect, it } from "vitest";
import { sourcesFor, tableText } from "@/lib/ask";
import { products } from "@/schema/db";
import type { SheetRecord } from "@/schema/types";

describe("question bar", () => {
  it("offers only tables the role can open, never admin tabs", () => {
    const cs = sourcesFor({ email: "a@x", roles: [], can: (p) => p === "cs.view" || p === "notes.view" || p === "inventory.view" });
    expect(cs.map((s) => s.id).sort()).toEqual(["cs_tickets", "inventory", "inventory_inputs", "team_notes"]);
    const admin = sourcesFor({ email: "a@x", roles: [], can: () => true }).map((s) => s.table.tab);
    for (const tab of ["Users", "Role Access", "Settings", "Change Log", "Feedback", "User Prefs"]) expect(admin).not.toContain(tab);
  });

  it("reads a table as text, filtered", () => {
    const rows = [
      { values: { sku: "1001", name: "Cam", status: "Active" } },
      { values: { sku: "1004", name: "Harness", status: "Draft" } },
    ] as unknown as SheetRecord[];
    const t = tableText(products, rows, "harness");
    expect(t.split("\n")[0]).toBe("1 matching row of 2");
    expect(t).toContain("1004\t");
    expect(t).not.toContain("1001\t");
  });
});

describe("team notes by role", () => {
  it("hides notes assigned to another role, except from admins", async () => {
    const { canSeeNote } = await import("@/lib/note-access");
    expect(canSeeNote({ roles: ["Marketing"] }, { assignedRole: "Customer service" })).toBe(false);
    expect(canSeeNote({ roles: ["Marketing"] }, { assignedRole: "" })).toBe(true);
    expect(canSeeNote({ roles: ["Purchasing & product"] }, { assignedRole: "Purchasing" })).toBe(true);
    expect(canSeeNote({ roles: ["Admin"] }, { assignedRole: "Marketing" })).toBe(true);
  });
});
