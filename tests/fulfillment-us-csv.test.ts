import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { fulfillmentCharges } from "@/schema/db";
import type { MailFile } from "@/lib/fulfillment";
import { importUsBills } from "@/lib/fulfillment";
import { describeUnknown, importUsFulfillmentCsvs, mapColumns, money, readUsFulfillmentFile, usDate, usOrderRef } from "@/lib/fulfillment-us-csv";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const file = (name: string, text: string): MailFile => ({ name, type: "text/csv", data: Buffer.from(text) });
const mailOf = (files: Record<string, MailFile[]>, meta: Record<string, { from: string; subject: string }> = {}) => ({
  search: async () => Object.keys(files).map((id) => `t-${id}`),
  thread: async (t: string) => [{ id: t.slice(2), ...(meta[t.slice(2)] ?? { from: "billing@otwshipping.com", subject: "Fulfillment data" }) }],
  files: async (id: string) => files[id] ?? [],
});

describe("OTW emailed fulfillment CSVs", () => {
  it("reads money, US dates and order numbers in their usual spellings", () => {
    expect([money("$1,234.50"), money("(3.20)"), money("-3.20"), money("3,20"), money("1.234,50"), money(""), money("n/a"), money(7)]).toEqual([1234.5, -3.2, -3.2, 3.2, 1234.5, null, null, 7]);
    expect([usDate("12/1/2026"), usDate("12/01/26"), usDate("25/11/2026"), usDate("2026-11-30T10:00"), usDate(46000), usDate("Dec 1, 2026"), usDate("soon")]).toEqual(["2026-12-01", "2026-12-01", "2026-11-25", "2026-11-30", "2025-12-09", "2026-12-01", ""]);
    expect([usOrderRef("#19362"), usOrderRef("19362"), usOrderRef("AV19362"), usOrderRef("Avant-19362"), usOrderRef("PO 64"), usOrderRef(""), usOrderRef("123456789")]).toEqual(["#19362", "#19362", "#19362", "#19362", "", "", ""]);
  });

  it("maps columns by name, not position", () => {
    const c = mapColumns(["Ship Date", "Order #", "Fee Type", "Qty", "Rate", "Total Charge", "Order Total", "Country"]);
    expect(c).toMatchObject({ date: 0, order: 1, description: 2, quantity: 3, unitPrice: 4, amount: 5, country: 7 });
  });

  it("reads an unknown layout: title rows, a total row, price × quantity", () => {
    const csv = ["OTW Shipping - Fulfillment report", "Period: Nov 2026", "", "Invoice #,Date,Order Number,Charge Type,Qty,Unit Price,Country", "INV-881,11/30/2026,19401,Pick fee,2,1.50,US", "INV-881,11/30/2026,19401,USPS Ground Advantage,1,$7.85,US", "INV-881,11/30/2026,,Storage - bins,1,40.00,", ",,,Total,,,"].join("\n");
    const r = readUsFulfillmentFile("otw-nov.csv", Buffer.from(csv));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.billNumber).toBe("INV-881");
    expect(r.charges.map((c) => [c.date, c.category, c.orderRef, c.amount])).toEqual([
      ["2026-11-30", "Pick & pack", "#19401", 3],
      ["2026-11-30", "Postage", "#19401", 7.85],
      ["2026-11-30", "Storage", "", 40],
    ]);
  });

  it("flags a file it can't map instead of dropping it", () => {
    const r = readUsFulfillmentFile("inventory.csv", Buffer.from("SKU,On hand,Location\nAV-1,4,A1\n"));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.header).toEqual(["SKU", "On hand", "Location"]);
  });

  it("imports each file once, skips charges already in from Bill.com, and lists unknown files", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    // Last week's Bill.com bill already holds the postage for #19401.
    const bill = ["Bill # (bill),Date (charge),Category (charge),Fee (charge),Description (charge),Order # (shipment),Country (shipment),Total (charge)", "77001,2026-11-30,order,Postage,USPS,#19401,US,7.85"].join("\n");
    await importUsBills({ db, mail: mailOf({ b1: [file("otw1ut_bill_77001_x.csv", bill)] }), query: "q" });
    const csv = ["Order,Date,Description,Amount", "#19401,2026-11-30,Shipping label,7.85", "#19402,2026-11-30,Shipping label,9.10", "#19402,2026-11-30,Pick and pack,3.00"].join("\n");
    const mail = mailOf({ m1: [file("fulfillment_20261130.csv", csv), file("stock.csv", "SKU,On hand\nAV-1,4\n")], m2: [file("ignored.csv", "a,b\n1,2\n")] });
    const out = await importUsFulfillmentCsvs({ db, mail, query: "q", ignore: "ignored.csv" });
    expect(out.summary).toBe("Imported 1 OTW fulfillment file (2 charges): 20261130 (fulfillment_20261130.csv). 1 charge was already in from a Bill.com bill, skipped.");
    expect(out.unknown.map((u) => [u.file, u.from, u.header])).toEqual([["stock.csv", "billing@otwshipping.com", ["SKU", "On hand"]]]);
    expect(describeUnknown(out.unknown)).toContain("stock.csv from billing@otwshipping.com");
    const rows = (await db.readTable(fulfillmentCharges)).filter((r) => r.values.invoiceNumber === "20261130").map((r) => [r.values.category, r.values.orderRef, r.values.amount, r.values.sourceFile]);
    expect(rows).toEqual([["Postage", "#19402", 9.1, "OTW CSV: fulfillment_20261130.csv"], ["Pick & pack", "#19402", 3, "OTW CSV: fulfillment_20261130.csv"]]);
    const again = await importUsFulfillmentCsvs({ db, mail, query: "q", ignore: "ignored.csv, stock.csv" });
    expect(again).toEqual({ summary: "No new OTW fulfillment CSVs.", unknown: [] });
  });

  it("reads a forwarded Bill.com bill CSV with the existing reader, once", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    const bill = ["Bill # (bill),Date (charge),Category (charge),Fee (charge),Description (charge),Order # (shipment),Country (shipment),Total (charge)", "77002,2026-12-07,storage,Storage,,,,42.00"].join("\n");
    const mail = mailOf({ m1: [file("bill.csv", bill)] });
    expect((await importUsFulfillmentCsvs({ db, mail, query: "q" })).summary).toBe("Imported 1 OTW fulfillment file (1 charges): 77002 (bill.csv).");
    expect(await importUsBills({ db, mail, query: "q" })).toBe("No new US warehouse bills.");
  });
});
