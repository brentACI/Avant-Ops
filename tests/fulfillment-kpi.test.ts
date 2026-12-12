import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { readCsv, readXlsx, excelDate } from "@/lib/xlsx";
import { readDetailFile, orderRefOf } from "@/lib/fulfillment-detail";
import { ratios, warehouseKpis, type KpiCharge, type KpiInvoiceLine, type KpiOrder } from "@/lib/fulfillment-kpi";
import { demoFulfillment } from "@/lib/demo-fulfillment";

/** A one-sheet xlsx with x:-prefixed tags and shared strings, like the 3PL exports. */
function xlsx(rows: (string | number)[][]): Buffer {
  const strings: string[] = [];
  const si = (s: string) => (strings.includes(s) ? strings.indexOf(s) : strings.push(s) - 1);
  const col = (i: number) => String.fromCharCode(65 + i);
  const body = rows
    .map((r, ri) => `<x:row r="${ri + 1}">${r.map((v, ci) => (typeof v === "number" ? `<x:c r="${col(ci)}${ri + 1}"><x:v>${v}</x:v></x:c>` : `<x:c r="${col(ci)}${ri + 1}" t="s"><x:v>${si(v)}</x:v></x:c>`)).join("")}</x:row>`)
    .join("");
  return Buffer.from(
    zipSync({
      "xl/worksheets/sheet1.xml": strToU8(`<?xml version="1.0"?><x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>${body}</x:sheetData></x:worksheet>`),
      "xl/sharedStrings.xml": strToU8(`<?xml version="1.0"?><x:sst xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${strings.map((s) => `<x:si><x:t>${s}</x:t></x:si>`).join("")}</x:sst>`),
    }),
  );
}

describe("billing files", () => {
  it("reads xlsx with prefixed tags, csv with quotes, and the date formats", () => {
    expect(readXlsx(xlsx([["A", "B"], [1, "x"]]))).toEqual([["A", "B"], [1, "x"]]);
    expect(readCsv('a,b\n"1,5",x')).toEqual([["a", "b"], ["1,5", "x"]]);
    expect(excelDate(46337)).toBe("2026-11-11");
    expect(excelDate("20261113")).toBe("2026-11-13");
    expect(excelDate("13-Nov-2026")).toBe("2026-11-13");
    expect(orderRefOf("Avant:#19366-31086")).toBe("#19366");
    expect(orderRefOf("Shop PO 64")).toBe("");
  });

  it("tells the NL files apart by their headers", () => {
    const ship = readDetailFile("2026-11 - Shipments - Avant Climbing - DPD B.V.xlsx", xlsx([["Shipment number", "Shipment date", "Shipment reference", "Country", "Product", "P - Total price"], ["0123", 46337, "Avant:#19366-31086", "DE", "Classic", 7.41]]));
    expect(ship).toMatchObject({ kind: "nl-shipments", total: 7.41, charges: [{ category: "Postage", orderRef: "#19366", country: "DE", currency: "EUR" }] });
    const out = readDetailFile("Preview output.xlsx", xlsx([["Datum", "Ordernummer", "Landcode", "V - Totaal bedrag"], [46337, "#19366", "DE", 2.95], [46337, "Shop PO 64", "", 8], [46338, "", "", 3.3]]));
    expect(out?.charges.map((c) => c.category)).toEqual(["Pick & pack", "Inbound", "Storage"]);
    const ddp = readDetailFile("DDP cost.xlsx", xlsx([["Air Waybill Number", "Shipper Reference 1", "Recipient Address Country/Territory", "Invoice Date", "Air Waybill Charge Label", "Air Waybill Charge Amount", "Air Waybill Charge Label 2", "Air Waybill Charge Amount 2", "Air Waybill Total Amount"], ["8800", "#19011", "GB", 46337, "VAT", 20, "Disbursement fee", 11, 33]]));
    expect(ddp?.charges.map((c) => [c.category, c.amount])).toEqual([["DDP duties", 20], ["DDP broker", 13]]); // the unlabelled 2.00 goes to broker
    expect(readDetailFile("random.xlsx", xlsx([["Name"], ["x"]]))).toBeNull();
  });
});

const order = (name: string, month: string, o: Partial<KpiOrder> = {}): KpiOrder => ({ name, createdAt: `2026-${month}-10T12:00:00Z`, subtotal: 100, shipping: 10, duties: 0, country: "DE", warehouse: "NL", shipped: true, ...o });
const charge = (orderRef: string, category: KpiCharge["category"], amount: number, date = "2026-12-05", inv = "I1"): KpiCharge => ({ warehouse: "NL", invoiceNumber: inv, date, category, orderRef, amount, currency: "EUR" });
const opt = { year: 2026, eurUsd: 1, timeZone: { NL: "Europe/Amsterdam", US: "America/Los_Angeles" } };

describe("fulfillment KPIs", () => {
  it("matches charges to orders, estimates the missing ones, and counts coverage", () => {
    const orders = [order("#100", "11"), order("#101", "11"), order("#102", "11"), order("#103", "11", { shipped: false })];
    const charges = [charge("#100", "Pick & pack", 3), charge("#100", "Postage", 7), charge("#101", "Pick & pack", 3), charge("#101", "Postage", 9), charge("", "Storage", 20)];
    const k = warehouseKpis("NL", orders, charges, [], opt);
    const nov = k.months.find((m) => m.key === "2026-11")!;
    expect(nov).toMatchObject({ orders: 3, withData: 2, missing: 1, unshipped: 1, direct: 22, estimated: 11 }); // #102 gets the average 3 + 8
    expect(k.missingOrders).toEqual([{ name: "#102", month: "2026-11", lacks: "postage, pick & pack" }]);
    expect(k.months.find((m) => m.key === "2026-12")!.overhead).toBe(20);
    const r = ratios(k.year);
    expect(r.coverage).toBeCloseTo(2 / 3);
    expect(k.year.total).toBe(53);
    expect(r.deficitPct).toBeCloseTo((30 - 53) / 300);
  });

  it("leaves out last year's orders and stock import duties; unknown orders are overhead", () => {
    const orders = [order("#200", "01")];
    const charges = [charge("#150", "Postage", 12, "2026-01-08"), charge("#999", "Postage", 5), charge("#200", "Pick & pack", 3), charge("#200", "Postage", 7)];
    const lines: KpiInvoiceLine[] = [{ warehouse: "NL", invoiceNumber: "I9", invoiceDate: "2026-03-05", description: "Import Duty", amount: 300, currency: "EUR" }];
    const k = warehouseKpis("NL", orders, charges, lines, opt);
    expect(k.priorYear).toEqual({ count: 1, amount: 12 });
    expect(k.unmatched).toEqual({ count: 1, amount: 5 });
    expect(k.stockImportDuties).toBe(300);
    expect(k.year.total).toBe(15);
  });

  it("an invoice without detail files is overhead for the month it covers, with no estimates there", () => {
    const orders = [order("#300", "02"), order("#301", "02")];
    const lines: KpiInvoiceLine[] = [
      { warehouse: "NL", invoiceNumber: "I2", invoiceDate: "2026-03-05", description: "Outbound 02-2026", amount: 6, currency: "EUR" },
      { warehouse: "NL", invoiceNumber: "I2", invoiceDate: "2026-03-05", description: "Invoice specification parcels DPD", amount: 16, currency: "EUR" },
    ];
    const k = warehouseKpis("NL", orders, [], lines, opt);
    const feb = k.months.find((m) => m.key === "2026-02")!;
    expect(feb).toMatchObject({ invoiceTotalsOnly: true, estimated: 0, missing: 0, withData: 0 });
    // "Outbound 02-2026" is February; the DPD line has no period, so it counts in the month the invoice covers.
    expect(feb.overhead).toBe(22);
  });

  it("full cost data counts only the parts billed per order (NL: postage per order, pick & pack as totals)", () => {
    const orders = [order("#500", "04"), order("#501", "04"), order("#502", "04")];
    const charges = [charge("#500", "Postage", 12), charge("#501", "Postage", 14)];
    const lines: KpiInvoiceLine[] = [{ warehouse: "NL", invoiceNumber: "I9", invoiceDate: "2026-05-03", description: "Outbound 04-2026", amount: 9, currency: "EUR" }];
    const k = warehouseKpis("NL", orders, charges, lines, opt);
    expect(k.perOrder).toEqual(["postage"]);
    expect(k.year).toMatchObject({ withData: 2, missing: 1, invoiceTotalsOnly: false });
    expect(k.missingOrders.map((m) => m.lacks)).toEqual(["postage"]);
  });

  it("a DDP order with no duties billed yet gets the year's average", () => {
    const orders = [order("#400", "05", { country: "GB" }), order("#401", "06", { country: "GB" })];
    const charges = ["#400", "#401"].flatMap((n) => [charge(n, "Pick & pack", 3), charge(n, "Postage", 15)]).concat([charge("#400", "DDP duties", 20)]);
    const k = warehouseKpis("NL", orders, charges, [], opt);
    expect(k.lanes[0]).toMatchObject({ key: "Non-EU (DDP)", ddpMissing: 1, estimated: 20, withData: 2 });
    expect(k.missingOrders).toEqual([]);
  });

  it("demo data adds up: invoices match their detail and coverage is high", () => {
    const d = demoFulfillment("2026-12-11");
    const toCharge = (c: Record<string, string | number>): KpiCharge => ({ warehouse: String(c.warehouse), invoiceNumber: String(c.invoiceNumber), date: String(c.chargeDate), category: c.category as KpiCharge["category"], orderRef: String(c.orderRef), amount: Number(c.amount), currency: String(c.currency) });
    const lines = d.lines.map((l) => ({ warehouse: "NL", invoiceNumber: String(l.invoiceNumber), invoiceDate: String(l.invoiceDate), description: String(l.description), amount: Number(l.amount), currency: "EUR" }));
    const us = warehouseKpis("US", d.orders, d.charges.map(toCharge), lines, opt);
    const nl = warehouseKpis("NL", d.orders, d.charges.map(toCharge), lines, opt);
    expect(ratios(us.year).coverage).toBeGreaterThan(0.9);
    expect(us.unmatched.count).toBe(1);
    expect(us.priorYear.count).toBeGreaterThan(0);
    expect(nl.year.invoiceTotalsOnly).toBe(true);
    expect(nl.stockImportDuties).toBeGreaterThan(0);
  });
});
