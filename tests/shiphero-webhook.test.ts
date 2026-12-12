import { beforeAll, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { SheetsDb } from "@/lib/sheets";
import { MemorySheet } from "@/lib/memory-sheet";
import { poLines } from "@/schema/db";
import { syncShipheroPos } from "@/lib/jobs/shiphero-sync";
import { readPoEvents } from "@/lib/po-timeline";
import { handlePoWebhook, idForms, KeyedQueue, matchHqPo, parsePoUpdate, RecentIds, registerPoWebhook, verifySignature, type HandleDeps } from "@/lib/shiphero-webhook";

beforeAll(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

const SECRET = "shh-test-secret";
const sign = (raw: string, secret = SECRET) => createHmac("sha256", secret).update(raw).digest("base64");
const GID = Buffer.from("PurchaseOrder:4242").toString("base64");
const payload = (o: Record<string, unknown> = {}) =>
  JSON.stringify({ test: "0", purchase_order: { id: 4242, po_id: 4242, po_uuid: GID, po_number: "90", webhook_type: "PO Update", line_items: [{ sku: "1004", quantity: 100, quantity_received: 999 }], ...o } });

async function setup() {
  const db = new SheetsDb(new MemorySheet({}));
  await db.ensureTables([poLines]);
  await db.appendRows(poLines, [{ lineId: "L1", poNumber: "90", sku: "1004", status: "Ordered", usQty: 100, dateCreated: "2026-12-01", shipheroPo: GID }]);
  const queries: string[] = [];
  // ShipHero's API says 60 received; the payload's 999 must never be used.
  const gql = async <T,>(q: string) => {
    queries.push(q);
    return { purchase_order: { data: { id: GID, po_number: "90", fulfillment_status: "pending", tracking_number: "", line_items: { edges: [{ node: { sku: "1004", quantity: 100, quantity_received: 60, quantity_rejected: 0 } }] } } } } as T;
  };
  const logs: string[] = [];
  const deps: HandleDeps = {
    db,
    secret: async () => SECRET,
    sync: (po) => syncShipheroPos(db, gql, { by: "ShipHero (instant)", today: "2026-12-12", poNumber: po }),
    log: async (status, summary) => void logs.push(`${status}: ${summary}`),
    recent: new RecentIds(),
    queue: new KeyedQueue(),
  };
  return { db, deps, queries, logs };
}

const h = (o: Record<string, string>) => new Headers(o);

describe("ShipHero webhook (instant receipts)", () => {
  it("checks the signature in constant time against the raw body", () => {
    const raw = payload();
    expect(verifySignature(raw, sign(raw), SECRET)).toBe(true);
    expect(verifySignature(raw, sign(raw, "other"), SECRET)).toBe(false);
    expect(verifySignature(raw + " ", sign(raw), SECRET)).toBe(false);
    expect(verifySignature(raw, null, SECRET)).toBe(false);
    expect(verifySignature(raw, sign(raw), null)).toBe(false);
    expect(verifySignature(raw, "not base64!!", SECRET)).toBe(false);
  });

  it("matches a PO by any of ShipHero's ids, else by PO number, and skips closed POs", () => {
    expect(idForms(GID)).toContain("4242");
    expect(idForms("4242")).toContain(GID);
    const u = parsePoUpdate(JSON.parse(payload()))!;
    expect(u).toMatchObject({ poNumber: "90", type: "PO Update", test: false });
    const lines = [{ poNumber: "90", shipheroPo: GID, status: "Ordered" }];
    expect(matchHqPo(lines, { ...u, poNumber: "" })).toBe("90");
    expect(matchHqPo(lines, { ...u, ids: ["777"] })).toBe("90");
    expect(matchHqPo([{ poNumber: "90", shipheroPo: GID, status: "Closed" }], u)).toBeNull();
    expect(matchHqPo([{ poNumber: "90", shipheroPo: "", status: "Ordered" }], u)).toBeNull();
  });

  it("refuses unsigned or wrongly signed calls without touching the database", async () => {
    const { deps, queries } = await setup();
    const raw = payload();
    expect((await handlePoWebhook(raw, h({}), deps)).status).toBe(401);
    expect((await handlePoWebhook(raw, h({ "x-shiphero-hmac-sha256": sign(raw, "forged") }), deps)).status).toBe(401);
    expect(queries).toEqual([]);
  });

  it("re-reads the PO from ShipHero and applies it, ignoring the payload's numbers", async () => {
    const { db, deps, queries, logs } = await setup();
    const raw = payload();
    const r = await handlePoWebhook(raw, h({ "x-shiphero-hmac-sha256": sign(raw), "x-shiphero-message-id": "m1" }), deps);
    expect(r).toMatchObject({ status: 200, body: { code: "200", Status: "Success" } });
    const [line] = await db.readTable(poLines);
    expect(line.values).toMatchObject({ usReceived: 60, status: "Ordered" });
    expect(queries.every((q) => q.trim().startsWith("query"))).toBe(true);
    expect(logs[0]).toMatch(/^OK: Instant .*PO 90: 60 units received/);
    // The same delivery again is skipped; a new delivery with nothing new changes nothing and logs nothing.
    await handlePoWebhook(raw, h({ "x-shiphero-hmac-sha256": sign(raw), "x-shiphero-message-id": "m1" }), deps);
    expect(queries).toHaveLength(1);
    await handlePoWebhook(raw, h({ "x-shiphero-hmac-sha256": sign(raw), "x-shiphero-message-id": "m2" }), deps);
    expect(queries).toHaveLength(2);
    expect(logs).toHaveLength(1);
    expect((await readPoEvents(db)).filter((e) => e.poNumber === "90")).toHaveLength(1);
  });

  it("answers test deliveries and unknown POs with success, doing nothing", async () => {
    const { deps, queries } = await setup();
    const t = JSON.stringify({ test: true, purchase_order: { po_number: "90", po_uuid: GID, webhook_type: "PO Update" } });
    expect((await handlePoWebhook(t, h({ "x-shiphero-hmac-sha256": sign(t) }), deps)).status).toBe(200);
    const other = payload({ id: 1, po_id: 1, po_uuid: "x", po_number: "ShipHero-only" });
    expect((await handlePoWebhook(other, h({ "x-shiphero-hmac-sha256": sign(other) }), deps)).note).toMatch(/no open HQ PO/);
    expect(queries).toEqual([]);
  });

  it("answers 503 on a failure so ShipHero retries, and logs it", async () => {
    const { deps, logs } = await setup();
    deps.sync = async () => {
      throw new Error("ShipHero said HTTP 502");
    };
    const raw = payload();
    const r = await handlePoWebhook(raw, h({ "x-shiphero-hmac-sha256": sign(raw), "x-shiphero-message-id": "m9" }), deps);
    expect(r.status).toBe(503);
    expect(logs[0]).toMatch(/^Failed: .*PO 90: ShipHero said HTTP 502/);
    expect(deps.recent.has("m9")).toBe(false);
  });

  it("answers in time even when the update is slow", async () => {
    const { deps } = await setup();
    deps.sync = () => new Promise((r) => setTimeout(() => r("done"), 200));
    deps.answerWithinMs = 20;
    const raw = payload();
    const r = await handlePoWebhook(raw, h({ "x-shiphero-hmac-sha256": sign(raw) }), deps);
    expect(r).toMatchObject({ status: 200 });
    expect(r.note).toMatch(/still working/);
  });

  it("registers one PO Update webhook, replacing any old one, and saves the secret", async () => {
    const calls: { q: string; v?: Record<string, unknown> }[] = [];
    const gql = async <T,>(q: string, v?: Record<string, unknown>) => {
      calls.push({ q, v });
      if (q.includes("query Webhooks")) return { webhooks: { data: { edges: [{ node: { id: "w1", name: "PO Update", url: "https://old/x", shop_name: "api" } }, { node: { id: "w2", name: "Shipment Update", url: "https://x", shop_name: "api" } }] } } } as T;
      if (q.includes("webhook_delete")) return { webhook_delete: { request_id: "r" } } as T;
      return { webhook_create: { webhook: { id: "w3", shared_signature_secret: "new-secret" } } } as T;
    };
    let saved = "";
    await registerPoWebhook(gql, "https://hq.example/api/shiphero/webhook", async (s) => void (saved = s));
    expect(saved).toBe("new-secret");
    const muts = calls.filter((c) => c.q.trim().startsWith("mutation"));
    expect(muts.map((c) => c.q.match(/\{\s*(\w+)\(/)?.[1])).toEqual(["webhook_delete", "webhook_create"]);
    expect(muts[1].v).toEqual({ data: { name: "PO Update", url: "https://hq.example/api/shiphero/webhook", shop_name: "api" } });
    await expect(registerPoWebhook(gql, "http://insecure/api/shiphero/webhook", async () => undefined)).rejects.toThrow(/https/);
  });
});
