import { describe, expect, it } from "vitest";
import { isFinanceChecklist, posToPay } from "@/lib/finance";

describe("posToPay", () => {
  it("groups ordered lines by PO and sums landed cost", () => {
    const pos = posToPay([
      { poNumber: "83", status: "Ordered", vendor: "V", dateCreated: "2026-11-01", usQty: 100, unitCost: 2, shippingCost: 50, leadTimeDays: 60 },
      { poNumber: "83", status: "Ordered", vendor: "V", dateCreated: "2026-11-01", nlQty: 10, unitCost: 5 },
      { poNumber: "84", status: "Received", vendor: "W", dateCreated: "2026-10-01", usQty: 5, unitCost: 1 },
      { poNumber: "85", status: "Draft", vendor: "W", dateCreated: "2026-12-01", usQty: 5, unitCost: 1 },
    ]);
    expect(pos).toHaveLength(1);
    expect(pos[0]).toMatchObject({ poNumber: "83", lines: 2, goods: 250, shipping: 50, landed: 300, expected: "2026-12-31" });
  });
});

describe("isFinanceChecklist", () => {
  it("takes monthly notes assigned to Finance or with a finance title", () => {
    expect(isFinanceChecklist({ repeats: "Monthly", title: "Monthly finances", assignedRole: "Admin" })).toBe(true);
    expect(isFinanceChecklist({ repeats: "Monthly", title: "Close the books", assignedRole: "Finance" })).toBe(true);
    expect(isFinanceChecklist({ repeats: "Monthly", title: "Restock gym" })).toBe(false);
    expect(isFinanceChecklist({ title: "Monthly finances" })).toBe(false);
  });
});
