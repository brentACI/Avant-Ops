import { beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { shipmentTracking } from "@/schema/db";
import { Track17Client, parsePush, parseTrackInfo, signatureMatches, summaryLine, tokenMatches, trackingNumbersIn, webhookToken, type Track17Fetch } from "@/lib/track17";
import { applyPush, follow, openPoNumbers, refreshActive, ticketTrackingNumbers, trackingForClaude, trackingSync, trackingViews, webhookUrl } from "@/lib/tracking";
import { addPoEvent, toEvent } from "@/lib/po-timeline";
import { aboutShipping, numbersToTrack, orderTracking, type FoundOrder } from "@/lib/cs/triage";
import { runChecks, type CheckDeps } from "@/lib/connections";

beforeAll(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const INFO = {
  latest_status: { status: "InTransit", sub_status: "InTransit_Other" },
  latest_event: { time_iso: "2026-12-10T08:15:00-07:00", description: "Departed USPS Regional Facility", location: "DENVER CO DISTRIBUTION CENTER" },
  time_metrics: { estimated_delivery_date: { source: "17TRACK", from: "2026-12-12T00:00:00-07:00", to: "2026-12-13T00:00:00-07:00" } },
  milestone: [{ key_stage: "PickedUp", time_iso: "2026-12-09T10:00:00-07:00" }],
  tracking: {
    providers: [
      {
        provider: { key: 21051, name: "USPS" },
        events: [
          { time_iso: "2026-12-09T10:00:00-07:00", description: "Accepted at USPS Origin Facility", location: "SALT LAKE CITY, UT 84101" },
          { time_iso: "2026-12-10T08:15:00-07:00", description: "Departed USPS Regional Facility", location: "DENVER CO DISTRIBUTION CENTER" },
        ],
      },
    ],
  },
};
const DELIVERED = { ...INFO, latest_status: { status: "Delivered", sub_status: "Delivered_Other" }, milestone: [{ key_stage: "Delivered", time_iso: "2026-12-11T14:02:00-07:00" }] };

/** A tiny 17TRACK: remembers registered numbers and counts quota. */
function fake17(opts: { refuse?: string[]; state?: Record<string, unknown> } = {}) {
  const registered = new Set<string>();
  const calls: string[] = [];
  let quotaUsed = 0;
  const http: Track17Fetch = async (url, init) => {
    const path = url.split("/").pop()!;
    calls.push(path);
    expect(init.headers["17token"]).toBe("KEY1234567890ABCDEF");
    const body = JSON.parse(init.body) as { number: string }[];
    const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ code: 0, data }) });
    if (path === "register") {
      const accepted: unknown[] = [];
      const rejected: unknown[] = [];
      for (const { number } of body) {
        if (opts.refuse?.includes(number)) rejected.push({ number, error: { code: -18019903, message: "Carrier not detected." } });
        else if (registered.has(number)) rejected.push({ number, error: { code: -18019901, message: "Already registered." } });
        else {
          registered.add(number);
          quotaUsed++;
          accepted.push({ number, carrier: 21051 });
        }
      }
      return ok({ accepted, rejected });
    }
    if (path === "gettrackinfo")
      return ok({
        accepted: body.filter((b) => registered.has(b.number)).map((b) => ({ number: b.number, carrier: 21051, track_info: opts.state?.[b.number] ?? INFO })),
        rejected: body.filter((b) => !registered.has(b.number)).map((b) => ({ number: b.number, error: { code: -18019902, message: "Not registered." } })),
      });
    if (path === "getquota") return ok({ quota_total: 200, quota_used: quotaUsed, quota_remain: 200 - quotaUsed });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const client = new Track17Client("KEY1234567890ABCDEF", http, async () => undefined);
  return { client, calls, registered, quota: () => quotaUsed, opts };
}

describe("17TRACK parsing", () => {
  it("reads track_info into status, last scan, ETA and events", () => {
    const t = parseTrackInfo("9400111202555842761234", 21051, INFO);
    expect(t).toMatchObject({ carrier: "USPS", carrierCode: 21051, status: "InTransit", lastEvent: "Departed USPS Regional Facility", lastLocation: "DENVER CO DISTRIBUTION CENTER", etaTo: "2026-12-13T00:00:00-07:00", deliveredAt: "" });
    expect(t.events.map((e) => e.description)).toEqual(["Departed USPS Regional Facility", "Accepted at USPS Origin Facility"]);
    expect(summaryLine(t)).toBe("In transit (USPS) · Departed USPS Regional Facility, DENVER CO DISTRIBUTION CENTER · last update 2026-12-10 · expected 2026-12-12 to 2026-12-13");
    const d = parseTrackInfo("X", 1, DELIVERED);
    expect(d.deliveredAt).toBe("2026-12-11T14:02:00-07:00");
    expect(summaryLine(d)).toMatch(/^Delivered \(USPS\).*delivered 2026-12-11$/);
  });

  it("copes with an empty or odd track_info", () => {
    expect(parseTrackInfo("N", null, null)).toMatchObject({ status: "NotFound", events: [], carrierCode: null });
    expect(parseTrackInfo("N", "x", { tracking: { providers: "nope" } }).events).toEqual([]);
  });

  it("finds tracking numbers in free text and carrier links", () => {
    expect(trackingNumbersIn("DHL 1234567890, 1Z999AA10123456784; order #12345")).toEqual(["1234567890", "1Z999AA10123456784"]);
    expect(trackingNumbersIn("https://tools.usps.com/go/TrackConfirmAction?tLabels=9400111202555842761234")).toEqual(["9400111202555842761234"]);
    expect(trackingNumbersIn("paid · fulfilled · Delivered, OTW, USPS 9400 1112 0255")).toEqual([]); // spaced digits aren't one token
    expect(trackingNumbersIn("")).toEqual([]);
    expect(ticketTrackingNumbers({ order: { status: "fulfilled, USPS 9400111202555842761234" } })).toEqual(["9400111202555842761234"]);
    expect(ticketTrackingNumbers({ order: { status: "USPS 9400111202555842761234", tracking: [{ number: "lx123456789nl" }] } })).toEqual(["LX123456789NL"]);
  });

  it("checks the webhook secret and 17TRACK's signature", () => {
    const key = "KEY1234567890ABCDEF";
    expect(tokenMatches(key, webhookToken(key))).toBe(true);
    expect(tokenMatches(key, webhookToken("OTHERKEY12345678"))).toBe(false);
    expect(tokenMatches(key, null)).toBe(false);
    expect(webhookUrl(key)).toMatch(/^https:\/\/.+\/api\/tracking\/17track\?k=[0-9a-f]{32}$/);
    const raw = JSON.stringify({ event: "TRACKING_UPDATED", data: { number: "A1" } });
    const sign = createHash("sha256").update(`${raw}/${key}`).digest("hex");
    expect(signatureMatches(raw, key, sign)).toBe(true);
    expect(signatureMatches(raw + " ", key, sign)).toBe(false);
    expect(signatureMatches(raw, key, undefined)).toBe(false);
    expect(parsePush({ event: "TRACKING_UPDATED", data: { number: "ab123456789", carrier: 21051, track_info: INFO } })).toMatchObject({ number: "AB123456789", carrierCode: 21051 });
    expect(parsePush({ hello: 1 })).toBeNull();
  });
});

describe("following numbers", () => {
  it("registers each number once, keeps refusals, and reads the status", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    const f = fake17({ refuse: ["BAD12345678"] });
    const views = await follow(db, f.client, [
      { number: "9400111202555842761234", kind: "Customer order", ref: "#20001" },
      { number: "bad12345678", kind: "Customer order", ref: "#20001" },
    ]);
    expect(views["9400111202555842761234"]).toMatchObject({ words: "In transit", carrier: "USPS", isProblem: false, kind: "Customer order", ref: "#20001" });
    expect(views["BAD12345678"]).toMatchObject({ words: "Not tracked", isProblem: true });
    expect(f.quota()).toBe(1);
    // Asking again uses no quota: no new register call, just a fresh read.
    f.calls.length = 0;
    await follow(db, f.client, [{ number: "9400111202555842761234", kind: "Customer order", ref: "#20001" }]);
    expect(f.calls).toEqual(["gettrackinfo"]);
    expect((await db.readTable(shipmentTracking)).length).toBe(2);
  });

  it("applies pushes only to numbers HQ follows, and re-reads unsigned ones", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    const f = fake17();
    await follow(db, f.client, [{ number: "LX123456789NL", kind: "PO", ref: "1042" }]);
    expect(await applyPush(db, f.client, { event: "TRACKING_UPDATED", number: "UNKNOWN99999", carrierCode: null, trackInfo: DELIVERED }, true, parseTrackInfo)).toBe("unknown");
    // Unsigned push claiming "Delivered": HQ asks 17TRACK itself, which still says in transit.
    f.calls.length = 0;
    expect(await applyPush(db, f.client, { event: "TRACKING_UPDATED", number: "LX123456789NL", carrierCode: 1, trackInfo: DELIVERED }, false, parseTrackInfo)).toBe("updated");
    expect(f.calls).toEqual(["gettrackinfo"]);
    expect((await trackingViews(db, ["LX123456789NL"]))["LX123456789NL"].words).toBe("In transit");
    // Signed push: used as is.
    await applyPush(db, f.client, { event: "TRACKING_UPDATED", number: "LX123456789NL", carrierCode: 1, trackInfo: DELIVERED }, true, parseTrackInfo);
    const v = (await trackingViews(db, ["lx123456789nl"]))["LX123456789NL"];
    expect(v).toMatchObject({ words: "Delivered", delivered: true });
    expect(trackingForClaude([v])).toContain("Delivered");
  });

  it("re-reads only stale numbers that aren't delivered", async () => {
    const db = new SheetsDb(new MemorySheet({}));
    const f = fake17({ state: { DONE12345678: DELIVERED } });
    const t0 = new Date("2026-12-10T00:00:00Z");
    await follow(db, f.client, [{ number: "MOVE12345678", kind: "PO", ref: "1" }, { number: "DONE12345678", kind: "PO", ref: "1" }], t0);
    expect(await refreshActive(db, f.client, new Date("2026-12-10T02:00:00Z"))).toBe(0);
    expect(await refreshActive(db, f.client, new Date("2026-12-10T09:00:00Z"))).toBe(1);
  });

  it("follows tracking on open POs that shipped recently, from the morning step", async () => {
    const ev = (o: object) => toEvent({ id: "x", step: "Shipped", date: "2026-12-05", by: "B", ...o } as never);
    const items = openPoNumbers(
      [ev({ poNumber: "1", tracking: "DHL 1234567890" }), ev({ poNumber: "2", tracking: "1111111111" }), ev({ poNumber: "3", tracking: "2222222222", date: "2026-06-01" }), ev({ poNumber: "4", tracking: "3333333333" }), ev({ poNumber: "4", step: "Received" })],
      new Set(["1", "3", "4"]),
      "2026-12-11",
    );
    expect(items).toEqual([{ number: "1234567890", kind: "PO", ref: "1" }]);

    const db = new SheetsDb(new MemorySheet({}));
    await db.ensureTables([(await import("@/schema/db")).poLines]);
    await db.appendRows((await import("@/schema/db")).poLines, [{ lineId: "L1", poNumber: "1", sku: "1004", status: "Ordered", dateCreated: "2026-12-01" }]);
    await addPoEvent(db, { poNumber: "1", step: "Shipped", date: "2026-12-05", amount: null, currency: "", fees: null, tracking: "DHL 1234567890", note: "", by: "B" });
    const f = fake17();
    expect(await trackingSync(db, null, "2026-12-11")).toMatch(/isn't connected/);
    expect(await trackingSync(db, f.client, "2026-12-11")).toMatch(/started following 1 PO shipment/);
    expect(await trackingSync(db, f.client, "2026-12-11")).not.toMatch(/started following/);
    expect(f.quota()).toBe(1);
  });
});

describe("desk tracking", () => {
  const order = (name: string, createdAt: string, numbers: string[], shipped = createdAt) =>
    ({ name, createdAt, cancelledAt: null, fulfillments: [{ status: "SUCCESS", createdAt: shipped, trackingInfo: numbers.map((n) => ({ company: "USPS", number: n, url: null })) }] }) as unknown as FoundOrder;

  it("picks recent shipments on the orders the email names, else the newest two", () => {
    const now = new Date("2026-12-11T00:00:00Z");
    const orders = [order("#20001", "2026-12-01", ["A11111111"]), order("#19000", "2026-08-01", ["B22222222"]), order("#20005", "2026-12-08", ["C33333333", "D44444444"]), order("#20006", "2026-12-09", [])];
    expect(numbersToTrack(orders, ["20001"], now)).toEqual([{ number: "A11111111", ref: "#20001" }]);
    expect(numbersToTrack(orders, [], now).map((x) => x.number)).toEqual(["C33333333", "D44444444"]);
    expect(numbersToTrack([order("#1", "2026-08-01", ["OLD1234567"])], ["1"], now)).toEqual([]);
    expect(orderTracking(order("#2", "2026-12-01", ["x 1"]))[0].number).toBe("X1");
  });

  it("spends quota only on emails about shipping", () => {
    expect(aboutShipping("Hi, where is my order? It hasn't arrived")).toBe(true);
    expect(aboutShipping("My package says delivered but I don't have it")).toBe(true);
    expect(aboutShipping("Can I get a discount on the LRS?")).toBe(false);
    expect(aboutShipping("Thanks, all good!")).toBe(false);
  });
});

describe("17TRACK connection card", () => {
  const base = { db: new SheetsDb(new MemorySheet({})), shopify: () => ({}) as never, shopifyKeySet: async () => false, claudeKeySet: async () => false, claudePing: async () => undefined, gmail: async () => undefined, canStoreSecrets: async () => true, mailFrom: undefined, deskMailbox: undefined } as CheckDeps;
  const card = async (track17: CheckDeps["track17"]) => (await runChecks({ ...base, track17 })).find((r) => r.id === "track17");

  it("is off without a key, green with quota, yellow when nearly out", async () => {
    expect((await card({ configured: async () => false, quota: async () => ({ total: 0, used: 0, remain: 0 }) }))?.state).toBe("off");
    const ok = await card({ configured: async () => true, quota: async () => ({ total: 200, used: 12, remain: 188 }) });
    expect(ok?.state).toBe("ok");
    expect(ok?.detail).toMatch(/188 of 200/);
    expect((await card({ configured: async () => true, quota: async () => ({ total: 200, used: 190, remain: 10 }) }))?.state).toBe("warn");
    expect((await card({ configured: async () => true, quota: async () => Promise.reject(new Error("17TRACK refused the API key (HTTP 401).")) }))?.state).toBe("fail");
  });
});
