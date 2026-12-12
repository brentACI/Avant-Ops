import { describe, expect, it } from "vitest";
import { cogsMap, dealCovers, dealPaidSummary, dealPayments, dealSkus, periodRange, royaltyBill, royaltyLinesFrom, royaltyQuery, royaltyReport, statementCsv, type LicenseDeal } from "@/lib/licensing";

const money = (a: number) => ({ shopMoney: { amount: String(a) } });
const deal: LicenseDeal = { id: "LIC-1", licensor: "Jason Inventor", sku: "1026", ratePct: 10, startDate: "", endDate: "", note: "" };

describe("licensing", () => {
  it("matches a family or one SKU", () => {
    expect(dealCovers(deal, "1026-BLK")).toBe(true);
    expect(dealCovers(deal, "10260")).toBe(false);
    expect(dealCovers({ sku: "1026-BLK" }, "1026-RED")).toBe(false);
    expect(dealSkus(deal, ["1026-BLK", "1026-RED", "1004"])).toEqual(["1026-BLK", "1026-RED"]);
    expect(royaltyQuery("2026-10-01", "2026-12-31", ["1026-BLK"])).toBe("created_at:>=2026-10-01 created_at:<=2026-12-31 AND (sku:'1026-BLK')");
  });

  it("net sales = collected (price − discounts − refunds) − COGS, so wholesale and retail each count at their price", () => {
    const orders = [
      // retail, 10% code
      { name: "#1", createdAt: "2026-11-02T10:00:00Z", cancelledAt: null, lineItems: { nodes: [{ sku: "1026-BLK", quantity: 2, originalTotalSet: money(50), discountedTotalSet: money(45) }, { sku: "1004", quantity: 1, originalTotalSet: money(30), discountedTotalSet: money(30) }] }, refunds: [] },
      // wholesale, half price, one unit refunded
      { name: "#2", createdAt: "2026-11-05T10:00:00Z", cancelledAt: null, lineItems: { nodes: [{ sku: "1026-RED", quantity: 10, originalTotalSet: money(125), discountedTotalSet: money(125) }] }, refunds: [{ refundLineItems: { nodes: [{ quantity: 1, subtotalSet: money(12.5), lineItem: { sku: "1026-RED" } }] } }] },
      // cancelled: ignored
      { name: "#3", createdAt: "2026-11-06T10:00:00Z", cancelledAt: "2026-11-06T11:00:00Z", lineItems: { nodes: [{ sku: "1026-BLK", quantity: 5, originalTotalSet: money(125), discountedTotalSet: money(125) }] }, refunds: [] },
    ];
    const lines = royaltyLinesFrom(orders, new Set(["1026-BLK", "1026-RED"]));
    expect(lines).toHaveLength(2);
    const cogs = cogsMap([{ sku: "1026-BLK", cogs: 5 }, { sku: "1026-RED", unitCost: 4.75 }]);
    const [r] = royaltyReport([deal], lines, cogs);
    const blk = r.skus.find((x) => x.sku === "1026-BLK")!;
    expect(blk).toMatchObject({ units: 2, gross: 50, discounts: 5, collected: 45, cogs: 10, net: 35 });
    const red = r.skus.find((x) => x.sku === "1026-RED")!;
    expect(red).toMatchObject({ units: 9, refunds: 12.5, collected: 112.5, cogs: 42.75, net: 69.75 });
    expect(r.net).toBe(104.75);
    expect(r.royalty).toBe(10.48);
    expect(r.orders).toBe(2);

    const bill = royaltyBill(r, { key: "2026-11", label: "November 2026", to: "2026-11-30" }, "702", "Brent", new Date("2026-12-12T00:00:00Z"));
    expect(bill).toMatchObject({ id: "ROY-LIC-1-2026-11", kind: "Royalty", payee: "Jason Inventor", amount: 10.48, status: "To pay", wiseRecipient: "702" });
    expect(statementCsv(r, { label: "November 2026", from: "2026-11-01", to: "2026-11-30" })).toContain("Royalty,10%,,,,,,,10.48");
  });

  it("respects deal dates and never pays on a loss", () => {
    const lines = [{ orderName: "#1", createdAt: "2026-01-05T00:00:00Z", sku: "1026-BLK", quantity: 1, gross: 10, discounts: 0, refunds: 0, refundedQty: 0 }];
    expect(royaltyReport([{ ...deal, startDate: "2026-02-01" }], lines, new Map())[0].units).toBe(0);
    const [loss] = royaltyReport([deal], lines, new Map([["1026-BLK", 20]]));
    expect(loss.net).toBe(-10);
    expect(loss.royalty).toBe(0);
  });

  it("reads periods", () => {
    expect(periodRange("2026-11", "2026-12-12")).toMatchObject({ from: "2026-11-01", to: "2026-11-30", label: "November 2026" });
    expect(periodRange("2026-Q4", "2026-12-12")).toMatchObject({ from: "2026-10-01", to: "2026-12-31" });
    expect(periodRange(undefined, "2026-12-12").key).toBe("2026-Q3");
    expect(periodRange(undefined, "2027-02-01").key).toBe("2026-Q4");
    expect(periodRange("2026-02", "2026-12-12").to).toBe("2026-02-28");
  });
});

describe("deal files", () => {
  it("allows licensing/<deal>/<file> paths only", async () => {
    const { validPath } = await import("@/lib/files");
    expect(validPath("licensing/LIC-1/Signed-contract.pdf")).toBe(true);
    expect(validPath("licensing/../secret.pdf")).toBe(false);
  });
  it("lists a deal's payments and sums what was paid", () => {
    const b = (id: string, amount: number, status: string, paidAt = "") => ({ id, kind: "Royalty" as const, amount, status, paidAt, invoiceNumber: "", invoiceDate: id.slice(-7), currency: "USD", detail: "" });
    const all = [b("ROY-LIC-1-2026-10", 50, "Paid", "2026-11-03T10:00:00Z"), b("ROY-LIC-1-2026-11", 40, "Wise draft"), b("ROY-LIC-1-2026-09", 30, "Paid", "2026-10-02"), b("ROY-LIC-2-2026-10", 99, "Paid", "2026-11-03"), b("NL-1", 5, "Paid")];
    const p = dealPayments("LIC-1", all as never);
    expect(p.map((x) => x.period)).toEqual(["2026-11", "2026-10", "2026-09"]);
    expect(dealPaidSummary(p, "2026-12-12")).toEqual({ total: 80, lastMonth: 50, owed: 40 });
  });
});
