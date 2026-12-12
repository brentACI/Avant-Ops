import { describe, it, expect } from "vitest";
import { matchVendor, openPosFor, parsePoReply } from "@/lib/po-suggest";
import type { CellValue } from "@/schema/types";

const vendors: Record<string, CellValue>[] = [
  { name: "Acme Webbing", email: "sales@acmewebbing.com, ops@acmewebbing.com" },
  { name: "Lin Factory", email: "lin.factory@163.com" },
];

describe("vendor replies lane", () => {
  it("matches a vendor by exact address or by its own domain, never by a shared domain", () => {
    expect(matchVendor("Amy <amy@acmewebbing.com>", vendors)).toBe("Acme Webbing");
    expect(matchVendor("lin.factory@163.com", vendors)).toBe("Lin Factory");
    expect(matchVendor("someone.else@163.com", vendors)).toBeNull();
    expect(matchVendor("x@other.com", vendors)).toBeNull();
  });

  it("lists only the vendor's open POs", () => {
    const lines: Record<string, CellValue>[] = [
      { poNumber: "90", vendor: "Acme Webbing", status: "Ordered", sku: "1016", usQty: 100, nlQty: 50 },
      { poNumber: "88", vendor: "Acme Webbing", status: "Closed", sku: "1016", usQty: 10 },
      { poNumber: "91", vendor: "Lin Factory", status: "Ordered", sku: "1004", usQty: 5 },
    ];
    const open = openPosFor("Acme Webbing", lines, []);
    expect(open.map((p) => p.poNumber)).toEqual(["90"]);
    expect(open[0].lines).toBe("1016 × 150");
  });

  it("keeps valid updates for a listed PO and drops the rest", () => {
    const open = [{ poNumber: "90", status: "Ordered", lines: "", reached: "" }, { poNumber: "92", status: "Ordered", lines: "", reached: "" }];
    const r = parsePoReply(
      {
        poNumber: "PO90",
        updates: [
          { step: "Confirmed", date: "2026-12-10" },
          { step: "Shipped", tracking: "BL123", date: "bad" },
          { step: "Deposit paid" }, // no amount: dropped
          { step: "Received" }, // not from email: dropped
          { step: "Note", note: "Ready around Jan 10 — maybe sooner" },
        ],
      },
      open,
      "2026-12-11",
    );
    expect(r.poNumber).toBe("90");
    expect(r.updates.map((u) => u.step)).toEqual(["Confirmed", "Shipped", "Note"]);
    expect(r.updates[1]).toMatchObject({ date: "2026-12-11", tracking: "BL123" });
    expect(r.updates[2].note).not.toContain("—");
    expect(parsePoReply({ poNumber: "77", updates: [{ step: "Confirmed" }] }, open, "2026-12-11").updates).toEqual([]);
  });
});
