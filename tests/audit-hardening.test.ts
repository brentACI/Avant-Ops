import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, jobRuns } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { assertAllowedShipheroWrite, mutationFields } from "@/lib/shiphero";
import { pgJobLock } from "@/lib/job-lock";
import type { Mail } from "@/lib/mail";
import type { Pool } from "pg";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

describe("ShipHero write guard (POs only, never product data)", () => {
  it("lists a mutation's top-level fields, aliases resolved", () => {
    expect(mutationFields(`query { purchase_orders { data { edges { node { id } } } } }`)).toEqual([]);
    expect(mutationFields(`mutation CreatePO($data: CreatePurchaseOrderInput!) { purchase_order_create(data: $data) { request_id purchase_order { id po_number } } }`)).toEqual(["purchase_order_create"]);
    expect(mutationFields(`mutation { a: product_update(data: { sku: "x" }) { request_id } webhook_create(data: { name: "PO Update" }) { request_id } }`)).toEqual(["product_update", "webhook_create"]);
  });
  it("lets purchase orders and webhooks through and refuses everything else", () => {
    expect(() => assertAllowedShipheroWrite(`mutation { purchase_order_create(data: {}) { request_id } }`)).not.toThrow();
    expect(() => assertAllowedShipheroWrite(`mutation { webhook_create(data: {}) { request_id } }`)).not.toThrow();
    expect(() => assertAllowedShipheroWrite(`query { product(sku: "1001") { data { sku } } }`)).not.toThrow();
    expect(() => assertAllowedShipheroWrite(`mutation { product_update(data: {}) { request_id } }`)).toThrow(/refused: product_update/);
    expect(() => assertAllowedShipheroWrite(`mutation { inventory_add(data: {}) { request_id } }`)).toThrow(/inventory_add/);
  });
});

async function freshDb() {
  const db = new SheetsDb(new FakeSheet({}));
  await db.ensureTables(DB_TABLES);
  return db;
}

describe("job runner", () => {
  it("steps aside when another run of the same job holds the lock, and releases its own", async () => {
    const { runJob } = await import("@/lib/jobs");
    const db = await freshDb();
    const held = new Set<string>();
    let released = 0;
    const lock = async (job: string) => {
      if (held.has(job)) return null;
      held.add(job);
      return async () => {
        held.delete(job);
        released++;
      };
    };
    held.add("sync-inventory");
    const skipped = await runJob("sync-inventory", { db, shopify: () => ({ graphql: async () => ({}) }) as never, mailer: null, lock }, "test");
    expect(skipped).toMatchObject({ ok: true, logged: true });
    expect(skipped.summary).toMatch(/already running/);
    expect(await db.readTable(jobRuns)).toHaveLength(0);
    held.clear();
    const broken = () => ({ graphql: async () => { throw new Error("Shopify down"); } });
    const r = await runJob("sync-inventory", { db, shopify: broken as never, mailer: null, lock }, "test");
    expect(r).toMatchObject({ ok: false, logged: true });
    expect(released).toBe(1);
    expect(held.size).toBe(0);
  });

  it("still runs when the lock itself can't be taken (database down)", async () => {
    const { runJob } = await import("@/lib/jobs");
    const db = await freshDb();
    const r = await runJob("sync-inventory", { db, shopify: (() => { throw new Error("no token"); }) as never, mailer: null, lock: async () => { throw new Error("db down"); } }, "test");
    expect(r.logged).toBe(true);
    expect(await db.readTable(jobRuns)).toHaveLength(1);
  });

  it("emails admin@ when the settings can't be read, instead of no one", async () => {
    const { runJob, alertTo } = await import("@/lib/jobs");
    const db = await freshDb();
    const broken = Object.create(db) as SheetsDb;
    broken.readTable = async () => { throw new Error("Sheets API down"); };
    broken.readTableIfExists = async () => { throw new Error("Sheets API down"); };
    expect(await alertTo(broken)).toEqual(["admin@avantclimbing.com"]);
    const sent: Mail[] = [];
    const r = await runJob("sync-inventory", { db: broken, shopify: (() => { throw new Error("no token"); }) as never, mailer: null, alertMailer: { send: async (m: Mail) => void sent.push(m) } }, "test");
    expect(r.ok).toBe(false);
    expect(sent.map((m) => m.to)).toEqual([["admin@avantclimbing.com"]]);
  });
});

describe("Postgres job lock", () => {
  function fakePool(lockFree: boolean) {
    const log: string[] = [];
    const client = {
      query: async (sql: string) => {
        log.push(sql.split("(")[0]);
        return { rows: [{ ok: lockFree }] };
      },
      release: (destroy?: boolean) => void log.push(destroy ? "destroy" : "release"),
    };
    return { log, getPool: async () => ({ connect: async () => client }) as unknown as Pool };
  }
  it("returns a release that unlocks and hands the connection back", async () => {
    const p = fakePool(true);
    const release = await pgJobLock(p.getPool)("cs-triage");
    expect(release).toBeTypeOf("function");
    await release!();
    expect(p.log).toEqual(["select pg_try_advisory_lock", "select pg_advisory_unlock", "release"]);
  });
  it("returns null (and frees the connection) when another run holds it", async () => {
    const p = fakePool(false);
    expect(await pgJobLock(p.getPool)("cs-triage")).toBeNull();
    expect(p.log).toEqual(["select pg_try_advisory_lock", "release"]);
  });
});
