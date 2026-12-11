import { describe, expect, it } from "vitest";
import { jwtExpiry, shipheroToken, type ShipHeroDeps } from "@/lib/shiphero";
import { qbAccessToken, qbConnect, qbStatus, type QbDeps } from "@/lib/quickbooks";

const jwt = (exp: number) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: Math.floor(exp / 1000) })).toString("base64url")}.sig`;
const NOW = Date.parse("2026-12-11T12:00:00Z");

function shDeps(access: string | null, refresh: string | null, reply: { ok: boolean; status: number; body: unknown }) {
  const saved: string[] = [];
  const calls: string[] = [];
  const deps: ShipHeroDeps = {
    get: async (id) => (id === "shipheroAccess" ? access : refresh),
    save: async (v) => void saved.push(v),
    fetch: async (url) => {
      calls.push(url);
      return { ok: reply.ok, status: reply.status, json: async () => reply.body };
    },
    now: () => NOW,
  };
  return { deps, saved, calls };
}

describe("ShipHero tokens", () => {
  it("reads the expiry from the access token", () => {
    expect(jwtExpiry(jwt(NOW + 1000))).toBe(Math.floor((NOW + 1000) / 1000) * 1000);
    expect(jwtExpiry("not-a-jwt")).toBeNull();
  });

  it("uses a token with plenty of time left without calling ShipHero", async () => {
    const t = jwt(NOW + 20 * 86_400_000);
    const { deps, calls } = shDeps(t, "r", { ok: true, status: 200, body: {} });
    expect(await shipheroToken(deps)).toMatchObject({ token: t, renewed: false });
    expect(calls).toEqual([]);
  });

  it("renews an expiring token with the refresh token and saves it", async () => {
    const fresh = jwt(NOW + 28 * 86_400_000);
    const { deps, saved, calls } = shDeps(jwt(NOW + 3600_000), "refresh-123", { ok: true, status: 200, body: { access_token: fresh } });
    expect(await shipheroToken(deps)).toMatchObject({ token: fresh, renewed: true });
    expect(saved).toEqual([fresh]);
    expect(calls).toEqual(["https://public-api.shiphero.com/auth/refresh"]);
  });

  it("explains a refused refresh", async () => {
    const { deps, saved } = shDeps(jwt(NOW - 1000), "bad", { ok: false, status: 401, body: { message: "Invalid refresh token" } });
    await expect(shipheroToken(deps)).rejects.toThrow(/Invalid refresh token/);
    expect(saved).toEqual([]);
  });
});

describe("QuickBooks", () => {
  function qbDeps(store: Record<string, string>, body: unknown, ok = true) {
    const saved: Record<string, string> = {};
    const deps: QbDeps = {
      get: async (id) => store[id] ?? null,
      save: async (id, v) => void (saved[id] = store[id] = v),
      fetch: async () => ({ ok, status: ok ? 200 : 400, json: async () => body }),
    };
    return { deps, saved };
  }

  it("knows its setup state", async () => {
    expect(await qbStatus(qbDeps({}, {}).deps)).toBe("no-keys");
    expect(await qbStatus(qbDeps({ quickbooksClientId: "a", quickbooksClientSecret: "b" }, {}).deps)).toBe("not-connected");
    expect(await qbStatus(qbDeps({ quickbooksClientId: "a", quickbooksClientSecret: "b", quickbooksRefresh: "r", quickbooksRealm: "123" }, {}).deps)).toBe("connected");
  });

  it("saves the refresh token and company on connect, and a rotated refresh token later", async () => {
    const keys = { quickbooksClientId: "a", quickbooksClientSecret: "b" };
    const c = qbDeps(keys, { access_token: "at", refresh_token: "r1" });
    await qbConnect("code", "4620816365", "https://hq.example/api/quickbooks/callback", c.deps);
    expect(c.saved).toEqual({ quickbooksRefresh: "r1", quickbooksRealm: "4620816365" });
    const r = qbDeps({ ...keys, quickbooksRefresh: "r1", quickbooksRealm: "4620816365" }, { access_token: "at2", refresh_token: "r2" });
    expect(await qbAccessToken(r.deps)).toEqual({ token: "at2", realm: "4620816365" });
    expect(r.saved).toEqual({ quickbooksRefresh: "r2" });
  });

  it("refuses a callback without a company id", async () => {
    await expect(qbConnect("code", "", "x", qbDeps({ quickbooksClientId: "a", quickbooksClientSecret: "b" }, {}).deps)).rejects.toThrow(/company/);
  });
});
