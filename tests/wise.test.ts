import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { bills as billsTable } from "@/schema/db";
import { WiseClient, billStatusFromWise, idempotencyUuid, wiseReference, type WiseFetch } from "@/lib/wise";
import { backfillNlBills, billsToDraft, cancelBillDraft, draftBill, nlBill, poBill, readBills, refreshFromWise } from "@/lib/bills";
import { nextPoPayment, paymentPlan } from "@/lib/payment-terms";
import { readPoEvents } from "@/lib/po-timeline";
import { parseUblInvoice } from "@/lib/fulfillment";

beforeAll(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

/** A tiny Wise: two recipients, quotes at a fixed rate, transfers deduped by customerTransactionId. */
function fakeWise() {
  const calls: string[] = [];
  const transfers = new Map<string, { status: string; key: string }>();
  const call: WiseFetch = async (method, path, body) => {
    calls.push(`${method} ${path.split("?")[0]}`);
    if (path === "/v2/profiles") return [{ id: 1, type: "PERSONAL", fullName: "B" }, { id: 2, type: "BUSINESS", businessName: "Avant" }];
    if (path.startsWith("/v1/accounts")) return [
      { id: 701, accountHolderName: "3PL Service Netherlands B.V.", currency: "EUR", details: { iban: "NL00 TEST 0000 1234" } },
      { id: 702, accountHolderName: "Lin Factory", currency: "CNY", details: { accountNumber: "5550" } },
    ];
    if (path.includes("/quotes")) {
      const b = body as { targetAmount?: number; sourceAmount?: number };
      return { id: "q1", rate: 0.9, sourceCurrency: "USD", paymentOptions: [{ payIn: "BALANCE", sourceAmount: b.sourceAmount ?? (b.targetAmount ?? 0) / 0.9, targetAmount: b.targetAmount ?? 0, fee: { total: 1.5 } }] };
    }
    if (path === "/v1/transfers") {
      const key = (body as { customerTransactionId: string }).customerTransactionId;
      const id = [...transfers].find(([, t]) => t.key === key)?.[0] ?? String(9000 + transfers.size);
      if (!transfers.has(id)) transfers.set(id, { status: "incoming_payment_waiting", key });
      return { id, status: transfers.get(id)!.status, sourceValue: 100, sourceCurrency: "USD" };
    }
    const m = path.match(/^\/v1\/transfers\/(\d+)(\/cancel)?$/);
    if (m) {
      const t = transfers.get(m[1])!;
      if (m[2]) t.status = "cancelled";
      return { id: m[1], status: t.status };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { client: new WiseClient(call), calls, transfers };
}

describe("Wise client", () => {
  it("never funds a transfer: the payments endpoint isn't in the code", () => {
    const src = readFileSync("src/lib/wise.ts", "utf8") + readFileSync("src/lib/bills.ts", "utf8");
    expect(src).not.toMatch(/\/payments/);
  });

  it("picks the business profile, hides account numbers, and keeps references short", async () => {
    const { client } = fakeWise();
    expect(await client.profileId()).toBe("2");
    expect(await client.profileId(" 7 ")).toBe("7");
    const r = await client.recipients("2");
    expect(r[0]).toEqual({ id: "701", name: "3PL Service Netherlands B.V.", currency: "EUR", summary: "…1234" });
    expect(wiseReference("Inv #20260197 (3PL NL) extra")).toBe("Inv 20260197 3PL N");
    expect(idempotencyUuid("a")).toBe(idempotencyUuid("a"));
    expect(idempotencyUuid("a")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(billStatusFromWise("outgoing_payment_sent")).toBe("Paid");
    expect(billStatusFromWise("cancelled")).toBe("To pay");
    expect(billStatusFromWise("incoming_payment_waiting")).toBe("Wise draft");
  });
});

describe("bills", () => {
  const now = new Date("2026-12-12T15:00:00Z");

  it("drafts a 3PL invoice in Wise, syncs it to Paid, and a cancelled draft goes back to To pay", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([billsTable]);
    await db.appendRows(billsTable, [nlBill({ number: "20260197", date: "2026-12-01", currency: "EUR", payable: 320.5, lineTotal: 264.88 }, "3PL Service Netherlands B.V.", now)]);
    const wise = fakeWise();
    let [bill] = await readBills(db);
    expect(bill.amount).toBe(320.5);
    expect(billsToDraft([bill])).toHaveLength(1);

    const r = await draftBill(db, wise.client, bill, { sourceCurrency: "USD", recipientId: "701", by: "Brent", email: "x@test", now });
    expect(r.ok).toBe(true);
    [bill] = await readBills(db);
    expect(bill.status).toBe("Wise draft");
    expect(bill.wiseTransfer).toBe("9000");
    expect(wise.calls).not.toContain("POST /payments");

    // a second draft attempt is refused (already drafted)
    expect((await draftBill(db, wise.client, bill, { sourceCurrency: "USD", recipientId: "701", by: "Brent", email: "x@test" })).ok).toBe(false);

    // cancel → back to To pay
    expect((await cancelBillDraft(db, wise.client, bill, "x@test")).ok).toBe(true);
    [bill] = await readBills(db);
    expect(bill.status).toBe("To pay");
    expect(bill.wiseTransfer).toBe("");
  });

  it("won't pay a EUR bill to a CNY recipient", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([billsTable]);
    await db.appendRows(billsTable, [nlBill({ number: "1", date: "2026-12-01", currency: "EUR", payable: 10, lineTotal: 10 }, "3PL", now)]);
    const [bill] = await readBills(db);
    const r = await draftBill(db, fakeWise().client, bill, { sourceCurrency: "USD", recipientId: "702", by: "B", email: "x" });
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/takes CNY/);
  });

  it("a paid PO deposit adds Deposit paid to the PO timeline", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([billsTable]);
    await db.appendRows(billsTable, [poBill({ poNumber: "90", vendor: "Lin Factory", kind: "PO deposit", amount: 500, currency: "USD", recipientId: "702", by: "Brent" }, now)]);
    const wise = fakeWise();
    let [bill] = await readBills(db);
    expect((await draftBill(db, wise.client, bill, { sourceCurrency: "USD", recipientId: "702", by: "Brent", email: "x" })).ok).toBe(true);
    expect(await refreshFromWise(db, wise.client, "x", now)).toMatch(/Checked 1 Wise draft\./);
    wise.transfers.get("9000")!.status = "outgoing_payment_sent";
    expect(await refreshFromWise(db, wise.client, "x", now)).toMatch(/Paid: PO 90 deposit/);
    [bill] = await readBills(db);
    expect(bill.status).toBe("Paid");
    const ev = await readPoEvents(db);
    expect(ev.map((e) => [e.poNumber, e.step, e.amount])).toEqual([["90", "Deposit paid", 500]]);
  });

  it("backfills bills for recent 3PL invoices once", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([billsTable]);
    expect(await backfillNlBills(db, "3PL", now)).toBe(0);
  });
});

describe("payment terms", () => {
  it("reads the pick list and older free text", () => {
    expect(paymentPlan("100% upfront")).toEqual({ deposit: 1, balance: 0, known: true });
    expect(paymentPlan("50% deposit, 50% at shipping")).toEqual({ deposit: 0.5, balance: 0.5, known: true });
    expect(paymentPlan("100% at shipping")).toEqual({ deposit: 0, balance: 1, known: true });
    expect(paymentPlan("30% T/T deposit, balance before shipping").deposit).toBe(0.3);
    expect(paymentPlan("").known).toBe(false);
  });

  it("plans the next PO payment", () => {
    const terms = "50% deposit, 50% at shipping";
    expect(nextPoPayment({ goods: 1000, paidUsd: 0, draftedUsd: 0, depositDone: false }, terms)).toMatchObject({ kind: "PO deposit", amount: 500 });
    expect(nextPoPayment({ goods: 1000, paidUsd: 500, draftedUsd: 0, depositDone: true }, terms)).toMatchObject({ kind: "PO balance", amount: 500 });
    expect(nextPoPayment({ goods: 1000, paidUsd: 1000, draftedUsd: 0, depositDone: true }, terms)).toBeNull();
    expect(nextPoPayment({ goods: 800, paidUsd: 0, draftedUsd: 0, depositDone: false }, "100% upfront")).toMatchObject({ kind: "PO deposit", amount: 800 });
  });
});

describe("3PL invoice totals", () => {
  it("reads the payable amount and due date from UBL", () => {
    const xml = `<Invoice xmlns:cbc="c" xmlns:cac="a"><cbc:ID>20260197</cbc:ID><cbc:IssueDate>2026-12-01</cbc:IssueDate><cbc:DueDate>2026-12-15</cbc:DueDate><cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
<cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="EUR">320.50</cbc:PayableAmount></cac:LegalMonetaryTotal>
<cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:LineExtensionAmount>264.88</cbc:LineExtensionAmount><cac:Item><cbc:Name>Storage</cbc:Name></cac:Item></cac:InvoiceLine></Invoice>`;
    const inv = parseUblInvoice(xml);
    expect(inv.payable).toBe(320.5);
    expect(inv.dueDate).toBe("2026-12-15");
  });
});
