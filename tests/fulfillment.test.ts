import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { fulfillmentInvoiceLines } from "@/schema/db";
import { checkClaudeInvoice, importNlInvoices, importUsBills, parseUblInvoice, type MailFile } from "@/lib/fulfillment";
import { classifyLine } from "@/lib/fulfillment-detail";
import { fulfillmentCharges } from "@/schema/db";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const line = (id: number, name: string, amount: string, qty = "1.00") => `
  <cac:InvoiceLine>
    <cbc:ID>${id}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="ZZ">${qty}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="EUR">${amount}</cbc:LineExtensionAmount>
    <cac:OrderLineReference><cbc:LineID>${id}</cbc:LineID><cac:OrderReference><cbc:ID>0</cbc:ID><cbc:SalesOrderID>50205</cbc:SalesOrderID></cac:OrderReference></cac:OrderLineReference>
    <cac:Item><cbc:Name>${name}</cbc:Name><cac:SellersItemIdentification><cbc:ID>2050</cbc:ID></cac:SellersItemIdentification></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${amount}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`;

const ubl = (n: string, date: string, lines: string) => `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:ID>${n}</cbc:ID>
  <cbc:IssueDate>${date}</cbc:IssueDate>
  <cbc:DocumentCurrencyCode listAgencyID="6">EUR</cbc:DocumentCurrencyCode>
  <cac:AdditionalDocumentReference><cbc:ID>${n}</cbc:ID><cac:Attachment><cbc:EmbeddedDocumentBinaryObject mimeCode="application/pdf"><cbc:ID>999</cbc:ID>JVBERi0x</cbc:EmbeddedDocumentBinaryObject></cac:Attachment></cac:AdditionalDocumentReference>
  ${lines}
</Invoice>`;

describe("3PL NL invoices", () => {
  it("parses a UBL invoice like 3PL NL's (ignores the embedded PDF)", () => {
    const inv = parseUblInvoice(ubl("20260197", "2026-08-19", line(1, "Import duties - Waywill 8467242361", "263.74") + line(2, "Advance commission payment ", "25.00")));
    expect(inv).toMatchObject({ number: "20260197", date: "2026-08-19", currency: "EUR" });
    expect(inv.lines).toEqual([
      { lineNo: 1, description: "Import duties - Waywill 8467242361", quantity: 1, unitPrice: 263.74, amount: 263.74, orderRef: "50205" },
      { lineNo: 2, description: "Advance commission payment", quantity: 1, unitPrice: 25, amount: 25, orderRef: "50205" },
    ]);
  });

  it("puts invoice lines in buckets (stock import duties apart from fulfillment)", () => {
    expect(classifyLine("Import duties - Waywill 8467242361")).toBe("Stock import duties");
    expect(classifyLine("Import Duty")).toBe("Stock import duties");
    expect(classifyLine("Advance payment commission")).toBe("Stock import duties");
    expect(classifyLine("Outbound 11-2026")).toBe("Pick & pack");
    expect(classifyLine("Invoice specification parcels DPD")).toBe("Postage");
    expect(classifyLine("Storage 11-2026")).toBe("Storage");
    expect(classifyLine("Inbound")).toBe("Inbound");
    expect(classifyLine("Something new")).toBe("Other");
  });

  it("checks what Claude read from a PDF", () => {
    expect(checkClaudeInvoice({ number: "", lines: [] })).toBeNull();
    expect(checkClaudeInvoice({ number: "260244", date: "2026-12-08", currency: "eur", lines: [{ description: "Pick fee", amount: "12.5" }] })).toEqual({
      number: "260244",
      date: "2026-12-08",
      currency: "EUR",
      lines: [{ lineNo: 1, description: "Pick fee", quantity: null, unitPrice: null, amount: 12.5, orderRef: "" }],
      payable: null,
      dueDate: null,
    });
  });

  it("imports each invoice once: XML when attached, else the PDF via Claude", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    const files: Record<string, MailFile[]> = {
      m1: [{ name: "3PL Service Netherlands B.V. Factuur 20260197.xml", type: "text/xml", data: Buffer.from(ubl("20260197", "2026-08-19", line(1, "Import duties", "263.74"))) }, { name: "3PL Service Netherlands B.V. Factuur 20260197.pdf", type: "application/pdf", data: Buffer.from("pdf") }],
      m2: [{ name: "Invoice - 260244.pdf", type: "application/pdf", data: Buffer.from("pdf") }],
    };
    const mail = { search: async () => ["t1", "t2"], thread: async (t: string) => [{ id: t === "t1" ? "m1" : "m2" }], files: async (id: string) => files[id] ?? [] };
    let pdfReads = 0;
    const readPdf = async () => {
      pdfReads++;
      return { number: "260244", date: "2026-12-08", currency: "EUR", lines: [{ lineNo: 1, description: "Fulfillment November", amount: 812.4 }] };
    };
    const s1 = await importNlInvoices({ db, mail, readPdf, query: "q" });
    expect(s1).toContain("Imported 2 3PL NL invoices (2 lines): 20260197, 260244.");
    expect(pdfReads).toBe(1);
    const rows = (await db.readTable(fulfillmentInvoiceLines)).map((r) => [r.values.invoiceNumber, r.values.category, r.values.source]);
    expect(rows).toEqual([["20260197", "Stock import duties", "xml"], ["260244", "Pick & pack", "pdf (Claude)"]]);
    expect(await importNlInvoices({ db, mail, readPdf, query: "q" })).toBe("No new 3PL NL invoices.");
    expect(pdfReads).toBe(1);
  });

  it("imports each US bill CSV once, per-order charges with the order number", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    const csv = [
      "Bill # (bill),Date (charge),Category (charge),Fee (charge),Description (charge),Order # (shipment),Country (shipment),Total (charge)",
      "77001,2026-11-30,order,Postage,USPS Priority,#19401,US,9.85",
      "77001,2026-11-30,order,Pick fee,,#19401,US,3.50",
      '77001,2026-11-30,storage,Storage,"Bins, shelves",,,42.00',
    ].join("\n");
    const files: Record<string, MailFile[]> = { m1: [{ name: "otw1ut_bill_for_avantclimbinginnovations_77001_x.csv", type: "text/csv", data: Buffer.from(csv) }] };
    const mail = { search: async () => ["t1"], thread: async () => [{ id: "m1" }], files: async (id: string) => files[id] ?? [] };
    expect(await importUsBills({ db, mail, query: "q" })).toBe("Imported 1 US warehouse bill (3 charges): 77001.");
    const rows = (await db.readTable(fulfillmentCharges)).map((r) => [r.values.category, r.values.orderRef ?? "", r.values.amount]);
    expect(rows).toEqual([["Postage", "#19401", 9.85], ["Pick & pack", "#19401", 3.5], ["Storage", "", 42]]);
    expect(await importUsBills({ db, mail, query: "q" })).toBe("No new US warehouse bills.");
  });
});
