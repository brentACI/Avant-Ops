import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { fulfillmentInvoiceLines } from "@/schema/db";
import { checkClaudeInvoice, classify, importNlInvoices, monthlyNl, parseUblInvoice, type MailFile } from "@/lib/fulfillment";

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

  it("puts lines in categories", () => {
    expect(classify("Import duties - Waywill 8467242361")).toBe("Customs");
    expect(classify("Import Duty")).toBe("Customs");
    expect(classify("Advance payment commission")).toBe("Broker");
    expect(classify("Pick fee per order")).toBe("Fulfillment");
    expect(classify("PostNL parcel EU zone 2")).toBe("Fulfillment");
    expect(classify("Something new")).toBe("Other");
  });

  it("checks what Claude read from a PDF", () => {
    expect(checkClaudeInvoice({ number: "", lines: [] })).toBeNull();
    expect(checkClaudeInvoice({ number: "260244", date: "2026-12-08", currency: "eur", lines: [{ description: "Pick fee", amount: "12.5" }] })).toEqual({
      number: "260244",
      date: "2026-12-08",
      currency: "EUR",
      lines: [{ lineNo: 1, description: "Pick fee", quantity: null, unitPrice: null, amount: 12.5, orderRef: "" }],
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
    expect(rows).toEqual([["20260197", "Customs", "xml"], ["260244", "Fulfillment", "pdf (Claude)"]]);
    expect(await importNlInvoices({ db, mail, readPdf, query: "q" })).toBe("No new 3PL NL invoices.");
    expect(pdfReads).toBe(1);
  });

  it("rolls up months: orders collected vs invoiced", () => {
    const rows = monthlyNl(
      [{ name: "#1", createdAt: "2026-03-31T23:30:00Z", subtotal: 100, shipping: 10, duties: 20, country: "DE" }],
      [{ invoiceDate: "2026-04-05", amount: 50, currency: "EUR", category: "Fulfillment" }, { invoiceDate: "2026-04-05", amount: 20, currency: "EUR", category: "Customs" }, { invoiceDate: "2026-04-05", amount: 5, currency: "EUR", category: "Broker" }],
      1.1,
    );
    // 23:30 UTC on Mar 31 is April 1 in Amsterdam.
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ month: "2026-04", orders: 1, collectedShipping: 10, invoicedFulfillmentEur: 50, invoicedUsd: 82.5 });
    expect(rows[0].shippingRatio).toBeCloseTo(10 / 55);
    expect(rows[0].dutiesRatio).toBeCloseTo(20 / 27.5);
  });
});
