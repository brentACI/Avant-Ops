import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, jobRuns } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { alertOnChange, failingFromSummary, runChecks, summarize, type CheckDeps } from "@/lib/connections";
import { getSecret, setSecret, secretInfo, clearSecretCache } from "@/lib/secrets";
import type { Mail } from "@/lib/mail";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
  delete process.env.SHOPIFY_ACCESS_TOKEN;
  clearSecretCache();
});

async function deps(over: Partial<CheckDeps> = {}): Promise<CheckDeps> {
  const db = new SheetsDb(new FakeSheet({}));
  await db.ensureTables(DB_TABLES);
  const scopes = ["write_products", "write_inventory", "read_locations", "write_orders", "read_all_orders", "read_customers", "write_draft_orders", "write_order_edits"];
  return {
    db,
    shopify: () => ({ graphql: async <T,>() => ({ shop: { name: "Avant" }, currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) } }) as T }),
    shopifyKeySet: async () => true,
    claudeKeySet: async () => true,
    claudePing: async () => undefined,
    gmail: async () => ["Support", "Orders@", "INBOX"],
    canStoreSecrets: async () => true,
    mailFrom: "brent@avantclimbing.com",
    deskMailbox: "brent@avantclimbing.com",
    now: new Date("2026-12-11T12:00:00Z"),
    ...over,
  };
}

describe("connection checks", () => {
  it("shows everything green when it all works (write scopes cover reads)", async () => {
    const d = await deps();
    await d.db.appendRows(jobRuns, [{ startedAt: "2026-12-11T09:00:00Z", job: "morning", trigger: "schedule", status: "OK", seconds: 3, summary: "ok" }]);
    const r = await runChecks({
      ...d,
      database: async () => 21,
      shiphero: { configured: async () => true, ping: async () => ({ account: "admin@avantclimbing.com", renewed: false, expiresAt: null }) },
      quickbooks: { status: async () => "connected", ping: async () => "Avant" },
    });
    expect(r.map((x) => [x.id, x.state])).toEqual([
      ["sheets", "ok"],
      ["keys", "ok"],
      ["shopify", "ok"],
      ["claude", "ok"],
      ["gmail-send", "ok"],
      ["gmail-desk", "ok"],
      ["database", "ok"],
      ["shiphero", "ok"],
      ["quickbooks", "ok"],
      ["jobs", "ok"],
    ]);
  });

  it("names missing Shopify scopes, missing keys, a broken key and a failed job", async () => {
    const d = await deps({
      shopify: () => ({ graphql: async <T,>() => ({ shop: { name: "Avant" }, currentAppInstallation: { accessScopes: [{ handle: "read_products" }] } }) as T }),
      claudeKeySet: async () => false,
      gmail: async (_m, scope) => {
        if (scope === "modify") throw new Error("unauthorized_client");
      },
      canStoreSecrets: async () => false,
    });
    await d.db.appendRows(jobRuns, [{ startedAt: "2026-12-11T09:00:00Z", job: "daily-report", trigger: "schedule", status: "Failed", seconds: 3, summary: "Shopify refused the token" }]);
    const r = Object.fromEntries((await runChecks(d)).map((x) => [x.id, x]));
    expect(r.shopify.state).toBe("warn");
    expect(r.shopify.detail).toMatch(/missing: read_inventory/);
    expect(r.claude.state).toBe("off");
    expect(r["gmail-desk"]).toMatchObject({ state: "fail" });
    expect(r["gmail-desk"].fix).toMatch(/gmail.modify/);
    expect(r.keys.state).toBe("warn");
    expect(r.jobs).toMatchObject({ state: "fail" });
    expect(r.jobs.detail).toMatch(/daily-report/);
  });

  it("flags a job that stopped running", async () => {
    const d = await deps();
    await d.db.appendRows(jobRuns, [{ startedAt: "2026-12-09T09:00:00Z", job: "morning", trigger: "schedule", status: "OK", seconds: 3, summary: "ok" }]);
    const jobs = (await runChecks(d)).find((x) => x.id === "jobs")!;
    expect(jobs.state).toBe("warn");
  });
});

describe("alerts", () => {
  const rs = (fail: string[]) => ["sheets", "shopify", "claude"].map((id) => ({ id, name: id.toUpperCase(), state: fail.includes(id) ? ("fail" as const) : ("ok" as const), detail: "" }));
  const mailer = () => {
    const sent: Mail[] = [];
    return { sent, send: async (m: Mail) => void sent.push(m) };
  };

  it("emails once when something breaks, not while it stays down or when it recovers", async () => {
    const m = mailer();
    expect(await alertOnChange(rs(["shopify"]), [], m, ["admin@avantclimbing.com"])).toBe("sent");
    expect(m.sent[0]).toMatchObject({ to: ["admin@avantclimbing.com"], subject: "Avant HQ: SHOPIFY stopped working" });
    expect(await alertOnChange(rs(["shopify"]), ["shopify"], m, ["admin@avantclimbing.com"])).toBe("none");
    expect(await alertOnChange(rs([]), ["shopify"], m, ["admin@avantclimbing.com"])).toBe("none");
    expect(await alertOnChange(rs(["shopify"]), [], m, ["admin@avantclimbing.com"])).toBe("sent");
    expect(m.sent).toHaveLength(2);
  });

  it("remembers what was failing through the job summary", () => {
    const s = summarize(rs(["shopify", "claude"]));
    expect(s).toBe("1 of 3 connections OK. Failing: shopify, claude.");
    expect(failingFromSummary(s)).toEqual(["shopify", "claude"]);
    expect(failingFromSummary(summarize(rs([])))).toEqual([]);
  });
});

describe("keys (outside production: in memory, env as fallback)", () => {
  it("stores and reads a key without exposing it elsewhere", async () => {
    expect(await getSecret("shopify")).toBeNull();
    expect((await secretInfo("shopify")).set).toBe(false);
    await setSecret("shopify", "shpat_abcdefghijklmnop1234");
    expect(await getSecret("shopify")).toBe("shpat_abcdefghijklmnop1234");
    expect((await secretInfo("shopify")).set).toBe(true);
  });
});

describe("job failure alerts", () => {
  it("emails once when a job starts failing, not on every failed run", async () => {
    const { runJob } = await import("@/lib/jobs");
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    const sent: Mail[] = [];
    const mailer = { send: async (m: Mail) => void sent.push(m) };
    const broken = () => ({ graphql: async () => { throw new Error("Shopify down"); } });
    const deps = { db, shopify: broken, mailer: null, alertMailer: mailer };
    await runJob("sync-inventory", deps, "test");
    await runJob("sync-inventory", deps, "test");
    await runJob("sync-inventory", deps, "test");
    expect(sent.map((m) => m.subject)).toEqual(['Avant HQ: job "sync-inventory" failed']);
    expect(sent[0].to).toEqual(["admin@avantclimbing.com"]);
  });
});
