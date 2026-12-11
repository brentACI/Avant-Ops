import { describe, expect, it } from "vitest";
import { deskTiles, marketingTiles, wholesaleTiles } from "@/lib/role-kpis";
import type { Ticket } from "@/lib/cs/types";

const now = new Date("2026-12-11T20:00:00Z");
const t = (p: Partial<Ticket>): Ticket => ({ id: Math.random().toString(36), status: "open", ...p });

describe("desk tiles", () => {
  it("counts open, ready, flagged, oldest and closed", () => {
    const tiles = deskTiles(
      [
        t({ priority: "high", receivedAt: "2026-12-08T10:00:00Z", actions: [{ type: "gmail_reply", label: "Send", state: "pending" } as never] }),
        t({ flags: ["needs Brent"], receivedAt: "2026-12-11T10:00:00Z" }),
        t({ status: "done", closedAt: "2026-12-10T10:00:00Z" }),
        t({ status: "done", closedAt: "2026-11-01T10:00:00Z" }),
      ],
      now,
    );
    const by = Object.fromEntries(tiles.map((x) => [x.label, x.value]));
    expect(by["Open tickets"]).toBe("2");
    expect(by["Ready to approve"]).toBeUndefined();
    expect(by["Waiting on Brent"]).toBe("1");
    expect(by["Oldest open ticket"]).toBe("3 days");
    expect(by["Closed, last 7 days"]).toBe("1");
  });
});

describe("marketing tiles", () => {
  it("shows the week to submit and the rolling targets", () => {
    const rows = [{ weekStart: "2026-11-23", submittedAt: "2026-11-30", retailSales: 10000, firstTimeCustomers: 100, adSpend: 500, roas: 5 }];
    const tiles = marketingTiles(rows, 900, "2026-12-11", () => true);
    expect(tiles[0].value).toBe("1 to submit");
    expect(tiles[0].tone).toBe("alert");
    expect(tiles[1].value).toBe("5.0");
    expect(tiles[1].tone).toBe("good");
  });
});

describe("wholesale tiles", () => {
  it("counts follow-ups, active spend, leads and samples", () => {
    const tiles = wholesaleTiles(
      [
        { name: "A", status: "Active Account", totalSpent: 1200 },
        { name: "B", status: "Cold Email Sent", followUp: "2026-12-01" },
        { name: "C", status: "Interested - Warm", sampleSent: "2026-12-05" },
        { name: "D", status: "Not Contacted" },
      ],
      "2026-12-11",
    );
    const by = Object.fromEntries(tiles.map((x) => [x.label, x]));
    expect(by["Follow-ups due"].value).toBe("1");
    expect(by["Active accounts"].note).toContain("$1,200");
    expect(by["Leads being worked"].value).toBe("2");
    expect(by["Sample boxes on the way"].value).toBe("1");
  });
});
