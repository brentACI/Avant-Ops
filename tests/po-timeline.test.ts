import { beforeAll, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { poLines } from "@/schema/db";
import { addPoEvent, eventsFor, lateSteps, milestoneDates, paidOn, readPoEvents, toEvent } from "@/lib/po-timeline";
import { poEmailHtml, poEmailSubject, vendorEmails } from "@/lib/po-email";
import { receiveFromShiphero, type ShipheroPoStatus } from "@/lib/shiphero-po";
import { syncShipheroPos } from "@/lib/jobs/shiphero-sync";

beforeAll(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const ev = (o: Partial<ReturnType<typeof toEvent>>) => toEvent({ id: "x", poNumber: "90", step: "Note", date: "2026-12-01", by: "Brent", ...o } as never);

describe("PO timeline", () => {
  it("marks milestones, payments and late steps", () => {
    const events = [
      ev({ step: "Sent", date: "2026-12-01" }),
      ev({ step: "Deposit paid", date: "2026-12-02", amount: 300, currency: "USD", fees: 4.5 }),
      ev({ step: "Balance paid", date: "2026-12-20", amount: 5000, currency: "CNY" }),
    ];
    expect(milestoneDates(events)).toEqual({ Sent: "2026-12-01", "Deposit paid": "2026-12-02", "Balance paid": "2026-12-20" });
    expect(paidOn(events)).toEqual({ paidUsd: 300, fees: 4.5, other: [{ amount: 5000, currency: "CNY" }] });
    expect(lateSteps(events, "2026-12-03")).toEqual([]);
    expect(lateSteps(events, "2026-12-04")[0]).toMatch(/No confirmation/);
    expect(lateSteps([ev({ step: "Ready", date: "2026-12-05" })], "2026-12-06")[0]).toMatch(/no shipment/);
  });

  it("saves events in their own tab and reads them back per PO", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await addPoEvent(db, { poNumber: "90", step: "Confirmed", date: "2026-12-03", amount: null, currency: "", fees: null, tracking: "", note: "Vendor OK", by: "Brent" });
    await addPoEvent(db, { poNumber: "91", step: "Sent", date: "2026-12-01", amount: null, currency: "", fees: null, tracking: "", note: "", by: "Brent" });
    const all = await readPoEvents(db);
    expect(eventsFor(all, "90").map((e) => [e.step, e.note])).toEqual([["Confirmed", "Vendor OK"]]);
  });
});

describe("PO email", () => {
  const lines = [{ poNumber: "90", sku: "1004", productName: "LRS <Harness>", usQty: 100, nlQty: 50, unitCost: 9.4, caseQty: 25, dateCreated: "2026-12-01", leadTimeDays: 45 }];
  it("lists the lines, ship-to and the reply checklist, escaped", () => {
    const html = poEmailHtml({ poNumber: "90", lines, vendor: { contactName: "Lily Wang", paymentTerms: "30/70" }, settings: { "warehouse.us": "OTW, Reno", "warehouse.nl": "3PL NL, Assen", "company.name": "Avant" }, senderName: "Brent Barghahn" });
    expect(html).toContain("Hi Lily,");
    expect(html).toContain("LRS &lt;Harness&gt;");
    expect(html).toContain("The date the goods will be ready");
    expect(html).toContain("Ship to (US warehouse)");
    expect(html).toContain("Ship to (EU warehouse (NL))");
    expect(html).toContain("$1,410.00");
    expect(poEmailSubject("90", "Avant")).toBe("Purchase order PO90 from Avant");
  });
  it("reads one or more vendor emails", () => {
    expect(vendorEmails({ email: "a@x.com; b@y.cn, nope" })).toEqual(["a@x.com", "b@y.cn"]);
  });
});

describe("ShipHero sync (read only)", () => {
  const sh: ShipheroPoStatus = { id: "P1", poNumber: "90", status: "pending", tracking: "1Z1", lines: [{ sku: "1004", quantity: 150, received: 120, rejected: 0 }] };
  it("spreads received units over the PO's lines of that SKU, only upward", () => {
    const lines = [
      { rowKey: "a", values: { sku: "1004", usQty: 100, status: "Ordered", usReceived: null } },
      { rowKey: "b", values: { sku: "1004", usQty: 50, status: "Ordered", usReceived: 30 } },
      { rowKey: "c", values: { sku: "1016", usQty: 10, status: "Ordered", usReceived: null } },
    ];
    expect(receiveFromShiphero(lines, sh, "2026-12-11")).toEqual([{ rowKey: "a", changes: { usReceived: 100, receivedDate: "2026-12-11", status: "Received" } }]);
  });

  it("updates the PO lines and timeline, and only reads from ShipHero", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([poLines]);
    await db.appendRows(poLines, [{ lineId: "L1", poNumber: "90", sku: "1004", status: "Ordered", usQty: 100, dateCreated: "2026-12-01", shipheroPo: "P1" }]);
    const queries: string[] = [];
    const gql = async <T,>(q: string) => {
      queries.push(q);
      return { purchase_order: { data: { id: "P1", po_number: "90", fulfillment_status: "closed", tracking_number: "1Z1", line_items: { edges: [{ node: { sku: "1004", quantity: 100, quantity_received: 100, quantity_rejected: 0 } }] } } } } as T;
    };
    const summary = await syncShipheroPos(db, gql, { by: "test", today: "2026-12-11" });
    expect(summary).toContain("PO 90: 100 units received (all in)");
    const [line] = await db.readTable(poLines);
    expect(line.values).toMatchObject({ usReceived: 100, status: "Received" });
    const steps = (await readPoEvents(db)).map((e) => e.step).sort();
    expect(steps).toEqual(["Received", "Shipped"]);
    expect(queries.every((q) => !q.trim().startsWith("mutation"))).toBe(true);
    // A second run finds nothing new.
    expect(await syncShipheroPos(db, gql, { by: "test", today: "2026-12-11" })).toMatch(/No open POs|Nothing new/);
  });
});
