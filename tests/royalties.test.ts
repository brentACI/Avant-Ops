import { beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { MemoryMailer } from "@/lib/mail";
import { bills, licenseDeals, products, vendors } from "@/schema/db";
import { readBills } from "@/lib/bills";
import { saveRecord } from "@/lib/records";
import { lastMonthKey, monthlyRoyalties, royaltyStatementPdf, sendRoyaltyStatements } from "@/lib/royalties";
import type { ShopifyClient } from "@/lib/shopify";

beforeAll(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const money = (a: number) => ({ shopMoney: { amount: String(a) } });
const shopify: ShopifyClient = {
  graphql: async <T,>() =>
    ({
      orders: {
        pageInfo: { hasNextPage: false, endCursor: null },
        nodes: [{ name: "#1", createdAt: "2026-11-10T10:00:00Z", cancelledAt: null, lineItems: { nodes: [{ sku: "1026-BLK", quantity: 4, originalTotalSet: money(100), discountedTotalSet: money(90) }] }, refunds: [] }],
      },
    }) as T,
};

async function setup() {
  const db = new SheetsDb(new MemorySheet({}));
  await db.ensureTables([licenseDeals, products, vendors, bills]);
  await db.appendRows(vendors, [{ name: "Jason Inventor", email: "jason@example.com", wiseRecipient: "702" }]);
  await db.appendRows(products, [{ sku: "1026-BLK", name: "Clip Brush", status: "Active", cogs: 5 }]);
  await db.appendRows(licenseDeals, [{ id: "LIC-1", licensor: "Jason Inventor", sku: "1026", ratePct: 10 }]);
  return db;
}

describe("monthly royalties", () => {
  it("knows last month", () => {
    expect(lastMonthKey("2026-12-12")).toBe("2026-11");
    expect(lastMonthKey("2027-01-03")).toBe("2026-12");
  });

  it("adds last month's bill once, with the reconciliation", async () => {
    const db = await setup();
    expect(await monthlyRoyalties(db, shopify, "2026-12-01")).toMatch(/Jason Inventor \$7\.00/);
    expect(await monthlyRoyalties(db, shopify, "2026-12-02")).toMatch(/already/);
    const [b] = await readBills(db);
    expect(b).toMatchObject({ id: "ROY-LIC-1-2026-11", kind: "Royalty", amount: 7, status: "To pay", wiseRecipient: "702" });
    expect(b.detail).toContain("Royalty: 10% x $70.00 = $7.00");
  });

  it("emails the statement once after it's paid, with a 2-page PDF", async () => {
    const db = await setup();
    await monthlyRoyalties(db, shopify, "2026-12-01");
    const mailer = new MemoryMailer();
    expect(await sendRoyaltyStatements(db, mailer, {})).toBe(""); // not paid yet
    let [b] = await readBills(db);
    await saveRecord(db, "x", bills, b.record!, { status: "Paid", paidAt: "2026-12-05T10:00:00Z", wiseTransfer: "9000" });
    expect(await sendRoyaltyStatements(db, null, {})).toMatch(/po@ mailbox/);
    expect(await sendRoyaltyStatements(db, mailer, { "company.name": "Avant Climbing" })).toMatch(/emailed: Jason Inventor/);
    expect(await sendRoyaltyStatements(db, mailer, {})).toBe("");
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0].to).toEqual(["jason@example.com"]);
    expect(mailer.sent[0].html).toContain("$7.00");
    [b] = await readBills(db);
    expect(b.notifiedAt).not.toBe("");
    const pdf = await PDFDocument.load(await royaltyStatementPdf(b, "Avant Climbing"));
    expect(pdf.getPageCount()).toBe(2);
  });
});
