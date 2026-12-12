import { describe, expect, it } from "vitest";
import { addDays, leadTimeFixes, poShared, receiveAllChanges, expectedLabel, lineTotals, outstanding, receiveState, sumTotals, supplierLines } from "@/lib/po";
import { changeLogRows } from "@/lib/changelog";
import { poLines } from "@/schema/db";

describe("PO math", () => {
  it("counts only units still to come, and nothing once Received or Closed", async () => {
    const { openPoBySku } = await import("@/lib/inventory");
    const { orderedIncoming } = await import("@/lib/reports");
    const line = { sku: "1004", status: "Ordered", usQty: 400, nlQty: 200, usReceived: 150, nlReceived: 200 };
    expect(outstanding(line)).toEqual({ us: 250, nl: 0, office: 0, total: 250 });
    expect(receiveState(line)).toBe("partial");
    expect(receiveState({ ...line, usReceived: 400 })).toBe("full");
    expect(receiveState({ usQty: 10 })).toBe("none");
    // Over-delivery never makes incoming negative.
    expect(outstanding({ usQty: 10, usReceived: 12 }).total).toBe(0);
    const lines = [line, { ...line, status: "Closed" }, { ...line, status: "Received" }];
    expect(openPoBySku(lines).get("1004")).toEqual({ us: 250, nl: 0 });
    expect(orderedIncoming(lines).get("1004")).toEqual({ us: 250, nl: 0 });
  });

  it("uses a manual expected arrival without touching the lead time", () => {
    const t = lineTotals({ dateCreated: "2026-11-01", leadTimeDays: 45, expectedOverride: "2026-12-23" });
    expect(t).toMatchObject({ expectedArrival: "2026-12-23", calculatedArrival: "2026-12-16", overridden: true, effectiveLeadDays: 52 });
    expect(expectedLabel(t)).toBe("2026-12-23 (override, 52-day lead time)");
    expect(expectedLabel(lineTotals({ dateCreated: "2026-11-01", leadTimeDays: 45 }))).toBe("2026-12-16 (45-day lead time)");
  });

  it("computes qty, subtotal, landed and arrival from inputs", () => {
    const t = lineTotals({ usQty: 100, nlQty: 50, officeQty: null, unitCost: 1.15, shippingCost: 20.5, dateCreated: "2026-11-25", leadTimeDays: 10 });
    expect(t).toMatchObject({ orderQty: 150, subtotal: 172.5, landed: 193, expectedArrival: "2026-12-05" });
  });

  it("leaves arrival empty without a lead time", () => {
    expect(lineTotals({ dateCreated: "2026-11-25" }).expectedArrival).toBeNull();
  });

  it("adds days across months and rejects bad dates", () => {
    expect(addDays("2026-12-25", 10)).toBe("2027-01-04");
    expect(addDays("12/25/2026", 1)).toBeNull();
  });

  it("sums lines to the cent", () => {
    expect(sumTotals([{ usQty: 3, unitCost: 0.1 }, { usQty: 3, unitCost: 0.2 }]).subtotal).toBe(0.9);
  });
});

describe("change log", () => {
  it("writes one row per changed field with header names", () => {
    const rows = changeLogRows("a@avantclimbing.com", poLines, "83-1", { usQty: null, status: "Draft" }, { usQty: 5, status: "Ordered" }, new Date("2026-12-11T00:00:00Z"));
    expect(rows).toEqual([
      { timestamp: "2026-12-11T00:00:00.000Z", user: "a@avantclimbing.com", table: "PO Lines", recordId: "83-1", field: "US Warehouse Qty", oldValue: "", newValue: "5" },
      { timestamp: "2026-12-11T00:00:00.000Z", user: "a@avantclimbing.com", table: "PO Lines", recordId: "83-1", field: "Status", oldValue: "Draft", newValue: "Ordered" },
    ]);
  });
});

describe("supplierLines", () => {
  it("keeps name, Attn, email and address: no phone, no parentheses, no repeated ATTN", () => {
    const r = supplierLines({
      name: "Dongguan Gowell Arts & Crafts Co., Ltd.",
      contactName: "Jason Lai - Alibaba",
      email: "jason@dghubin.com",
      phone: "86 137 1196 0014",
      addressEnglish: "Dongguan Gowell Arts & Crafts Co., Ltd.\nATTN: Jason Lai, Room 501 Waiyun BLDG\nNo. 17-19 Guantai Rd, Nancheng District\nDongguan City, Guangdong Province 523011, China\n(Alibaba Reg: Room 501, No. 120 Guantai Road,\nGuancheng Street, Dongguan, Guangdong, CN)\n+86 13711960014 | jason@dghubin.com",
    });
    expect(r.lines).toEqual([
      "Attn: Jason Lai - Alibaba",
      "jason@dghubin.com",
      "Room 501 Waiyun BLDG",
      "No. 17-19 Guantai Rd, Nancheng District",
      "Dongguan City, Guangdong Province 523011, China",
    ]);
  });
});

describe("PO-level fields", () => {
  it("planned lines follow their product's lead time; ordered (frozen) and closed lines keep theirs", () => {
    const lines = [
      { values: { sku: "1001", status: "Quote Requested", leadTimeDays: 45 } },
      { values: { sku: "1001", status: "Ordered", leadTimeDays: 45 } },
      { values: { sku: "1001", status: "Closed", leadTimeDays: 45 } },
      { values: { sku: "1004", status: "Draft", leadTimeDays: 120 } },
      { values: { sku: "9999", status: "Draft", leadTimeDays: 5 } },
    ];
    const fixes = leadTimeFixes(lines, [{ sku: "1001", leadTimeDays: 60 }, { sku: "1004", leadTimeDays: 120 }]);
    expect(fixes).toEqual([{ line: lines[0], lead: 60 }]);
  });

  it("finds the value a PO's lines share, and flags old mixed data", () => {
    expect(poShared([{ shippingMethod: "Sea" }, { shippingMethod: "Sea" }], "shippingMethod")).toEqual({ value: "Sea", mixed: false });
    expect(poShared([{ shippingMethod: "Sea" }, { shippingMethod: null }], "shippingMethod")).toEqual({ value: "Sea", mixed: true });
    expect(poShared([{ shippingMethod: "Sea" }, { shippingMethod: "Air" }], "shippingMethod")).toEqual({ value: "", mixed: true });
  });

  it("receive all fills every ordered count", () => {
    expect(receiveAllChanges({ usQty: 400, nlQty: 200, usReceived: 150 })).toEqual({ usReceived: 400, nlReceived: 200 });
    expect(receiveAllChanges({ usQty: 400, usReceived: 400 })).toEqual({});
  });
});

describe("splitShipping", () => {
  it("splits one PO shipping cost by subtotal, cents adding up exactly", async () => {
    const { splitShipping } = await import("@/lib/po");
    const shares = splitShipping(100, [
      { usQty: 100, unitCost: 1 },
      { usQty: 100, unitCost: 2 },
    ]);
    expect(shares).toEqual([33.33, 66.67]);
    expect(splitShipping(10, [{ usQty: 0 }, { usQty: 0 }])).toEqual([5, 5]);
    expect(splitShipping(0, [{ usQty: 1, unitCost: 1 }])).toEqual([0]);
  });
});

describe("freeze on order", () => {
  it("freezes order date, expected arrival, lead time and cost once, and measures actual lead", async () => {
    const { freezeOnOrder, actualLead, lineTotals, leadTimeFixes } = await import("@/lib/po");
    const v = { status: "Draft", dateCreated: "2026-11-01", leadTimeDays: 45, unitCost: 2.5, usQty: 10 };
    const f = freezeOnOrder(v, "2026-11-10");
    expect(f).toEqual({ orderedDate: "2026-11-10", expectedAtOrder: "2026-12-25", leadTimeAtOrder: 45, unitCostAtOrder: 2.5 });
    const ordered = { ...v, ...f, status: "Ordered" };
    expect(freezeOnOrder(ordered, "2026-12-01")).toEqual({});
    // A later product lead time change no longer reaches the ordered line...
    expect(leadTimeFixes([{ values: { ...ordered, sku: "1001" } }], [{ sku: "1001", leadTimeDays: 90 }])).toEqual([]);
    expect(lineTotals({ ...ordered, leadTimeDays: 90 }).expectedArrival).toBe("2026-12-25");
    expect(actualLead({ ...ordered, firstReceivedDate: "2026-12-30" })).toEqual({ days: 50, lateBy: 5 });
  });
});
