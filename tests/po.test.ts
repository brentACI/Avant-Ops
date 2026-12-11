import { describe, expect, it } from "vitest";
import { addDays, lineTotals, sumTotals, supplierLines } from "@/lib/po";
import { changeLogRows } from "@/lib/changelog";
import { poLines } from "@/schema/db";

describe("PO math", () => {
  it("computes qty, subtotal, landed and arrival from inputs", () => {
    const t = lineTotals({ usQty: 100, nlQty: 50, officeQty: null, unitCost: 1.15, shippingCost: 20.5, dateCreated: "2026-11-25", leadTimeDays: 10 });
    expect(t).toEqual({ orderQty: 150, subtotal: 172.5, landed: 193, expectedArrival: "2026-12-05" });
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
  it("drops address lines that only repeat the name, email or phone", () => {
    const r = supplierLines({
      name: "Dongguan Gowell Arts & Crafts Co., Ltd.",
      contactName: "Jason Lai - Alibaba",
      email: "jason@dghubin.com",
      phone: "86 137 1196 0014",
      addressEnglish: "Dongguan Gowell Arts & Crafts Co., Ltd.\nATTN: Jason Lai, Room 501 Waiyun BLDG\nNo. 17-19 Guantai Rd, Nancheng District\nDongguan City, Guangdong Province 523011, China\n+86 13711960014 | jason@dghubin.com",
    });
    expect(r.lines).toEqual([
      "Attn: Jason Lai - Alibaba",
      "jason@dghubin.com | 86 137 1196 0014",
      "ATTN: Jason Lai, Room 501 Waiyun BLDG",
      "No. 17-19 Guantai Rd, Nancheng District",
      "Dongguan City, Guangdong Province 523011, China",
    ]);
  });
});
