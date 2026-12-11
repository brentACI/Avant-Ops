import { describe, expect, it } from "vitest";
import { normalizeDate, planImport } from "@/lib/migrate";
import type { SheetRecord } from "@/schema/types";

const rec = (rowNumber: number, values: SheetRecord["values"]): SheetRecord => ({ rowNumber, values });

function legacyLine(row: number, v: SheetRecord["values"]) {
  return rec(row, {
    poNumber: "83", sku: "1028-RED", status: "Ordered", dateCreated: "11/25/2026", lastUpdated: null,
    vendor: "Acme", productName: "Hold", productBarcode: 812345, caseQty: 50, caseIdBarcode: null,
    usQty: 100, nlQty: 0, officeQty: 0, unitCost: 2, lineSubtotal: 200, shippingCost: 90, totalLandedCost: 230,
    orderQty: 100, leadTimeDays: 30, expectedArrival: "12/25/2026", shippingMethod: "Sea", notes: null, ...v,
  });
}

const empty = { products: [], vendors: [], cogsHistory: [] };

describe("normalizeDate", () => {
  it("reads the formats the old sheets show", () => {
    expect(normalizeDate("12/10/2026")).toBe("2026-12-10");
    expect(normalizeDate("2026-12-10")).toBe("2026-12-10");
    expect(normalizeDate("2/30/2026")).toBeNull();
    expect(normalizeDate("soon")).toBeNull();
  });
});

describe("planImport", () => {
  it("carries landed cost over exactly and gives each line a permanent id", () => {
    const plan = planImport({ ...empty, poLines: [legacyLine(6, {}), legacyLine(7, { sku: "1016", totalLandedCost: 260 })] }, "2026-12-11");
    expect(plan.errors).toEqual([]);
    expect(plan.poLines.map((l) => [l.lineId, l.shippingCost, l.dateCreated, l.unitBarcode])).toEqual([
      ["83-1028-RED", 30, "2026-11-25", "812345"],
      ["83-1016", 60, "2026-11-25", "812345"],
    ]);
    expect(plan.totals.find((t) => t.label === "Landed cost (USD)")).toMatchObject({ legacy: 490, imported: 490, matches: true });
    expect(plan.warnings).toEqual([]);
  });

  it("suffixes duplicate lines and says so", () => {
    const plan = planImport({ ...empty, poLines: [legacyLine(6, {}), legacyLine(7, {})] }, "2026-12-11");
    expect(plan.poLines.map((l) => l.lineId)).toEqual(["83-1028-RED", "83-1028-RED-2"]);
    expect(plan.warnings[0]).toMatch(/more than once/);
  });

  it("blocks on unknown statuses and maps known aliases", () => {
    const plan = planImport({ ...empty, poLines: [legacyLine(6, { status: "Lost" }), legacyLine(7, { sku: "2", status: "cancelled" })] }, "2026-12-11");
    expect(plan.errors[0]).toMatch(/status "Lost"/);
    expect(plan.poLines[0].status).toBe("Canceled");
  });

  it("flags subtotal mismatches and sheet errors in numbers", () => {
    const plan = planImport({ ...empty, poLines: [legacyLine(6, { lineSubtotal: 150, unitCost: "#DIV/0!" })] }, "2026-12-11");
    expect(plan.warnings.join("\n")).toMatch(/unitCost was "#DIV\/0!"/);
    expect(plan.errors.join("\n")).toMatch(/Subtotal/);
  });

  it("cleans products: duplicates, missing names, bad numbers, statuses", () => {
    const plan = planImport(
      {
        ...empty,
        poLines: [],
        products: [
          rec(3, { sku: "1016", name: "", status: "archived", cogs: "#DIV/0!", unitBarcode: 123 }),
          rec(4, { sku: "1016", name: "Dup", status: "Active" }),
        ],
      },
      "2026-12-11",
    );
    expect(plan.products).toHaveLength(1);
    expect(plan.products[0]).toMatchObject({ sku: "1016", name: "1016", status: "Discontinued", cogs: null, unitBarcode: "123" });
    expect(plan.warnings).toHaveLength(3);
  });
});
