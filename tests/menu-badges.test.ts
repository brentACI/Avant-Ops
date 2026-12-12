import { describe, expect, it } from "vitest";
import { brokenConnections, dueChecklists, failedJobs, paymentsDue, poActions, reportToFinalize, ticketsNeedingYou } from "@/lib/menu-badges";
import type { PoEvent } from "@/lib/po-timeline";
import type { Ticket } from "@/lib/cs/types";
import type { CellValue } from "@/schema/types";

type V = Record<string, CellValue>[];

const ev = (poNumber: string, step: PoEvent["step"], date: string): PoEvent => ({ id: `${poNumber}${step}`, poNumber, step, date, amount: null, currency: "USD", fees: null, tracking: "", note: "", by: "", createdAt: date });

describe("menu badges", () => {
  it("counts only tickets waiting on us", () => {
    const ts = [
      { id: "a", status: "open", actions: [{ id: "1", kind: "reply", label: "Reply", state: "pending" }] },
      { id: "b", status: "open", actions: [{ id: "1", kind: "reply", label: "Reply", state: "done" }] },
      { id: "c", status: "open" },
      { id: "d", status: "done" },
    ] as unknown as Ticket[];
    expect(ticketsNeedingYou(ts)).toBe(2);
  });

  it("PO actions: unconfirmed, ready to close; not merely late", () => {
    const lines: V = [
      { poNumber: "80", status: "Ordered" },
      { poNumber: "81", status: "Received" },
      { poNumber: "82", status: "Ordered", expectedArrival: "2026-01-01" },
      { poNumber: "83", status: "Closed" },
    ];
    const events = [ev("80", "Sent", "2026-12-01"), ev("82", "Sent", "2026-12-01"), ev("82", "Confirmed", "2026-12-02"), ev("82", "Ready", "2026-12-05"), ev("82", "Shipped", "2026-12-06")];
    expect(poActions(lines, events, "2026-12-11")).toEqual(["80", "81"]);
    expect(paymentsDue(lines, events)).toEqual(["82"]);
  });

  it("one per due monthly checklist", () => {
    const notes: V = [
      { repeats: "Monthly", body: "- [ ] a\n- [ ] b\n- [ ] c" },
      { repeats: "Monthly", body: "- [x] a — ✓ brent 2026-12-02" },
      { repeats: "Monthly", body: "- [x] a — ✓ brent 2026-11-02" },
      { body: "- [ ] one-off" },
      { repeats: "Monthly", body: "- [ ] archived", archivedAt: "2026-12-01" },
    ];
    expect(dueChecklists(notes, "2026-12-11")).toHaveLength(2);
  });

  it("report, jobs and connections", () => {
    expect(reportToFinalize([{ month: "2026-11", status: "Draft" }], "2026-12-11")).toBe(1);
    expect(reportToFinalize([{ month: "2026-11", status: "Final" }], "2026-12-11")).toBe(0);
    const runs: V = [
      { job: "backup", startedAt: "2026-12-10T10:00:00Z", status: "Failed" },
      { job: "sync", startedAt: "2026-12-10T10:00:00Z", status: "Failed" },
      { job: "sync", startedAt: "2026-12-11T10:00:00Z", status: "OK" },
      { job: "old", startedAt: "2026-11-01T10:00:00Z", status: "Failed" },
      { job: "connection-check", startedAt: "2026-12-11T11:00:00Z", status: "OK", summary: "5 of 7 connections OK. Failing: shiphero, quickbooks." },
    ];
    expect(failedJobs(runs, new Date("2026-12-11T12:00:00Z"))).toEqual(["backup"]);
    expect(brokenConnections(runs)).toEqual(["shiphero", "quickbooks"]);
  });
});

describe("dev checklist auto ticks and case barcodes", () => {
  it("ticks matching steps from data, leaves the rest", async () => {
    const { applyAutoTicks } = await import("@/lib/checklist-auto");
    const body = "- [ ] Development - Create UPCs\n- [ ] Design - Design Packaging\n- [ ] Marketing - Create Product Page\n- [x] Development - Order First Production — ✓ brent 2026-12-01";
    const out = applyAutoTicks(body, { upcs: true, specs: false, quoted: false, ordered: true, inShopify: false, pageLive: false }, "2026-12-11");
    expect(out.split("\n")).toEqual([
      "- [x] Development - Create UPCs — ✓ auto 2026-12-11",
      "- [ ] Design - Design Packaging",
      "- [ ] Marketing - Create Product Page",
      "- [x] Development - Order First Production — ✓ brent 2026-12-01",
    ]);
  });
  it("case barcode = C-<SKU>-<case qty>", async () => {
    const { caseBarcodeFor } = await import("@/lib/po");
    expect(caseBarcodeFor("1028-RED", 25)).toBe("C-1028-RED-25");
    expect(caseBarcodeFor("1001", null)).toBe("");
  });
});
