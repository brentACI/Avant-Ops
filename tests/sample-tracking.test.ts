import { describe, expect, it } from "vitest";
import { matchPastSamples, trackingText } from "@/lib/sales-shopify";

describe("trackingText", () => {
  it("prefers a link, else carrier + number", () => {
    expect(trackingText([{ number: "1", url: null, company: "Other" }, { number: "2", url: "https://x", company: "USPS" }])).toBe("https://x");
    expect(trackingText([{ number: "396029171639", url: null, company: "FedEx" }])).toBe("FedEx 396029171639");
    expect(trackingText([{ number: "396029171639", url: null, company: "Other" }])).toBe("396029171639");
    expect(trackingText([])).toBeNull();
  });
});

describe("matchPastSamples", () => {
  const o = (name: string, shipTo: string, createdAt = "2026-11-18T00:00:00Z") => ({ id: `gid://${name}`, name, createdAt, shipTo });
  it("matches a shop name in the ship-to name or company", () => {
    const m = matchPastSamples(
      [o("#19775", "Gear Heads Attn: Climbing Buyer"), o("#19774", "Attn: Climbing Buyer Miguel's Climbing Shop"), o("#19484", "Matt Stetson Gripped")],
      [{ id: "gh", name: "Gear Heads" }, { id: "mig", name: "Miguel's Climbing Shop" }, { id: "x", name: "Nope Outfitters" }],
    );
    expect(m.get("gh")?.name).toBe("#19775");
    expect(m.get("mig")?.name).toBe("#19774");
    expect(m.has("x")).toBe(false);
  });
  it("skips orders that match more than one shop, and keeps the newest per shop", () => {
    const m = matchPastSamples(
      [o("#1", "Rock Shop Rock Shop West", "2026-01-01T00:00:00Z"), o("#2", "Rock Shop", "2026-02-01T00:00:00Z"), o("#3", "Rock Shop", "2025-01-01T00:00:00Z")],
      [{ id: "a", name: "Rock Shop" }, { id: "b", name: "Rock Shop West" }],
    );
    expect(m.get("a")?.name).toBe("#2");
    expect(m.has("b")).toBe(false);
  });
});

import { DB_TABLES } from "@/schema/db";
describe("schema", () => {
  it("columns added after a tab existed are marked addedLater (so the app adds the header itself)", () => {
    const shopsTable = DB_TABLES.find((t) => t.name === "Shops" || t.tab === "Shops");
    expect(shopsTable?.columns.find((c) => c.key === "sampleTracking")?.addedLater).toBe(true);
  });
});
