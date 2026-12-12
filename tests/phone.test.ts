import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES, phoneDevices } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { phoneReturnUrl, phoneSessionsOn, phoneSignInUrl, readPhoneState, readSession, redeemPhoneCode, sessionToken, shouldRenew, tokenFrom, PhoneAuthError } from "@/lib/phone/auth";
import { signToken } from "@/lib/mcp/tokens";
import { addDevice, activeDeviceEmail, forgetDevice, readDevices, setPushToken, signOutDevice } from "@/lib/phone/devices";
import { composeDigest, isDue, parsePrefs, salesLine, sendDigests, slotOf, DEFAULT_PREFS } from "@/lib/phone/digest";
import { apnsPayload, apnsPing, normalizeP8, providerToken, type PushMessage } from "@/lib/phone/apns";
import type { NavData } from "@/lib/nav-data";
import type { DailyReport } from "@/lib/reports";
import type { AppUser } from "@/lib/user";

const KEY = "test-signing-key-that-is-long-enough-for-hmac-000000";
const verifier = "v".repeat(50);
const challenge = createHash("sha256").update(verifier).digest("base64url");

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
  forgetDevice();
});

describe("phone sign-in", () => {
  it("only runs on the connector service, and can be switched off", () => {
    expect(phoneSessionsOn({ MCP_ONLY: "1" } as unknown as NodeJS.ProcessEnv)).toBe(true);
    expect(phoneSessionsOn({ MCP_ONLY: "1", PHONE_APP: "off" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(phoneSessionsOn({} as unknown as NodeJS.ProcessEnv)).toBe(false);
  });

  it("sends the person to Google with a signed state, Avant accounts only", () => {
    const url = new URL(phoneSignInUrl(challenge, KEY, "client-id", "https://hq.example"));
    expect(url.host).toBe("accounts.google.com");
    expect(url.searchParams.get("hd")).toBe("avantclimbing.com");
    expect(url.searchParams.get("redirect_uri")).toBe("https://hq.example/oauth/google");
    expect(readPhoneState(url.searchParams.get("state"), KEY)).toEqual({ cc: challenge });
    expect(() => phoneSignInUrl("short", KEY, "c", "https://x")).toThrow(PhoneAuthError);
  });

  it("keeps Claude's sign-in and the phone's apart", () => {
    const claudeState = signToken("state", { c: "x", r: "https://claude.ai/cb", cc: challenge, s: "" }, KEY, 600);
    expect(readPhoneState(claudeState, KEY)).toBeNull();
  });

  it("trades the one-time code for the email only with the app's secret", () => {
    const back = new URL(phoneReturnUrl("pat@avantclimbing.com", challenge, KEY));
    expect(back.protocol).toBe("avanthq:");
    const code = back.searchParams.get("code");
    expect(redeemPhoneCode(code, verifier, KEY)).toBe("pat@avantclimbing.com");
    expect(() => redeemPhoneCode(code, "w".repeat(50), KEY)).toThrow(/check failed/);
    expect(() => redeemPhoneCode("nope", verifier, KEY)).toThrow(/expired/);
  });

  it("reads the session from the Bearer header or the web view's cookie", () => {
    const t = sessionToken("pat@avantclimbing.com", "PH-1", KEY);
    expect(readSession(t, KEY)).toMatchObject({ e: "pat@avantclimbing.com", d: "PH-1" });
    expect(readSession(t, "another-key-that-is-also-long-enough-000000000")).toBeNull();
    expect(tokenFrom(new Headers({ authorization: `Bearer ${t}` }))).toBe(t);
    expect(tokenFrom(new Headers({ cookie: `a=1; hq_app=${encodeURIComponent(t)}; b=2` }))).toBe(t);
    expect(tokenFrom(new Headers())).toBeNull();
    const old = readSession(sessionToken("a@avantclimbing.com", "PH-2", KEY, Date.now() - 40 * 86400_000), KEY)!;
    expect(shouldRenew(old)).toBe(true);
    expect(shouldRenew(readSession(t, KEY)!)).toBe(false);
  });
});

describe("phone devices", () => {
  it("adds, stores a push address, and signs out", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    const id = await addDevice(db, "Pat@avantclimbing.com", { name: "Pat's iPhone", model: "iPhone16,2", appVersion: "1.0 (3)" });
    expect(await activeDeviceEmail(db, id)).toBe("pat@avantclimbing.com");
    await setPushToken(db, id, "ab".repeat(32), "production");
    expect((await readDevices(db))[0].values.pushToken).toBe("ab".repeat(32));
    await expect(setPushToken(db, id, "not hex", "production")).rejects.toThrow();
    expect(await signOutDevice(db, id, "pat@avantclimbing.com")).toBe(true);
    expect(await activeDeviceEmail(db, id)).toBeNull();
    expect((await readDevices(db))[0].values.pushToken).toBeFalsy();
  });
});

const nav = (items: NavData["items"], total: number): NavData => ({ items, total });
const tickets = nav([{ href: "/customerservice", label: "Customer service", count: 3, subs: [], own: { count: 3, title: "3 customer service ticket(s) waiting on you" } }], 3);
const report = { date: "2026-12-11", retail: { yesterday: 1234.5, yesterdayOrders: 12, week: 0, weekOrders: 0 }, wholesale: { yesterday: 560, yesterdayOrders: 2, week: 0, weekOrders: 0 } } as DailyReport;

describe("digest", () => {
  it("cleans up saved settings", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{"hours":[16,7,7,99,"x"],"days":"weekdays","on":false}')).toMatchObject({ hours: [7, 16], days: "weekdays", on: false });
    expect(parsePrefs("{broken")).toEqual(DEFAULT_PREFS);
  });

  it("knows the hour in the business time zone", () => {
    const s = slotOf(new Date("2026-12-12T15:05:00Z"), "America/Los_Angeles"); // 7:05 AM PST, a Saturday
    expect(s).toMatchObject({ date: "2026-12-12", hour: 7, weekday: 6, key: "2026-12-12 07" });
    const p = parsePrefs({ hours: [7] });
    expect(isDue(p, s, "")).toBe(true);
    expect(isDue(p, s, "2026-12-12 07")).toBe(false);
    expect(isDue({ ...p, days: "weekdays" }, s, "")).toBe(false);
    expect(isDue({ ...p, hours: [8] }, s, "")).toBe(false);
  });

  it("writes one short notification", () => {
    const m = composeDigest(tickets, { sales: salesLine(report, "2026-12-12"), skipEmpty: false })!;
    expect(m.title).toBe("3 to do today");
    expect(m.body).toBe("Yesterday: $1,235 retail (12 orders), $560 wholesale (2)\nCustomer service 3");
    expect(m.badge).toBe(3);
    expect(m.path).toBe("/today");
    expect(composeDigest(nav([], 0), { skipEmpty: true })).toBeNull();
    expect(composeDigest(nav([], 0), { skipEmpty: false })!.title).toBe("All clear");
  });

  it("sends each due phone once per slot, and forgets dead addresses", async () => {
    const db = new SheetsDb(new FakeSheet({}));
    await db.ensureTables(DB_TABLES);
    const a = await addDevice(db, "pat@avantclimbing.com", { name: "A" });
    const b = await addDevice(db, "pat@avantclimbing.com", { name: "B" });
    await setPushToken(db, a, "aa".repeat(32), "production");
    await setPushToken(db, b, "bb".repeat(32), "sandbox");
    const sent: { env: string; token: string; m: PushMessage }[] = [];
    const user = { email: "pat@avantclimbing.com", can: () => true } as unknown as AppUser;
    const deps = {
      db,
      now: new Date("2026-12-12T15:05:00Z"),
      timeZone: "America/Los_Angeles",
      sender: async (env: "production" | "sandbox", token: string, m: PushMessage) => {
        sent.push({ env, token, m });
        return token.startsWith("bb") ? { ok: false as const, status: 410, reason: "Unregistered", gone: true } : { ok: true as const };
      },
      userFor: async () => user,
      navFor: async () => tickets,
      prefsFor: async () => parsePrefs({ hours: [7] }),
      latestReport: async () => report,
    };
    const out = await sendDigests(deps);
    expect(sent).toHaveLength(2);
    expect(sent[0].m.body).toContain("Yesterday");
    expect(out).toContain("1 sent");
    expect(out).toContain("Unregistered");
    const rows = (await db.readTable(phoneDevices)).map((r) => r.values);
    expect(rows.find((v) => v.id === b)?.pushToken).toBeFalsy();
    expect(rows.find((v) => v.id === a)?.lastDigest).toBe("2026-12-12 07");
    sent.length = 0;
    await sendDigests(deps);
    expect(sent).toHaveLength(0); // same hour: not again
  });
});

describe("Apple push", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

  it("rebuilds a key pasted into a password box", () => {
    const flat = pem.replace(/\n/g, " ");
    expect(normalizeP8(flat)).toBe(pem);
    expect(() => normalizeP8("hello")).toThrow();
  });

  it("signs the provider token with ES256", () => {
    const jwt = providerToken({ key: pem, keyId: "ABC123DEFG", teamId: "TEAM123456" }, 1_800_000_000_000);
    const [h, c, s] = jwt.split(".");
    expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "ES256", kid: "ABC123DEFG" });
    expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({ iss: "TEAM123456", iat: 1_800_000_000 });
    expect(verify("sha256", Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
  });

  it("builds the payload the app reads", () => {
    expect(apnsPayload({ title: "3 to do today", body: "x", badge: 3, path: "/today" })).toEqual({
      aps: { alert: { title: "3 to do today", body: "x" }, badge: 3, sound: "default", "thread-id": "digest" },
      path: "/today",
    });
  });

  it("reads Apple's answer to the connection check", async () => {
    const cfg = { key: pem, keyId: "ABC123DEFG", teamId: "TEAM123456", topic: "com.avantclimbing.hq" };
    expect((await apnsPing(cfg, async () => ({ ok: false, status: 400, reason: "BadDeviceToken", gone: true }))).ok).toBe(true);
    expect((await apnsPing(cfg, async () => ({ ok: false, status: 403, reason: "InvalidProviderToken", gone: false }))).ok).toBe(false);
  });
});

describe("phone API", () => {
  it("answers only to the app's Bearer header, never to the web view's cookie alone", async () => {
    const { withPhone } = await import("@/lib/phone/api");
    const req = new Request("https://hq.example/api/phone/hello", { headers: { cookie: "hq_app=abc" } });
    const r = await withPhone(req, async () => new Response("ran"));
    expect(r.status).toBe(401);
  });
});

describe("connector service gate (proxy.ts)", () => {
  it("lets only signed phone sessions through to HQ's pages", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const { clearSecretCache } = await import("@/lib/secrets");
    const good = () => `hq_app=${sessionToken("pat@avantclimbing.com", "PH-1", KEY)}`;
    process.env.MCP_ONLY = "1";
    process.env.MCP_SIGNING_KEY = KEY;
    clearSecretCache();
    try {
      const page = (headers: Record<string, string> = {}) => proxy(new NextRequest("https://hq.example/po", { headers }));
      expect((await page()).status).toBe(404);
      const app = await page({ "user-agent": "Mozilla/5.0 Mobile/15E148 AvantHQ-iOS/1.0.1" });
      expect(app.status).toBe(302);
      expect(app.headers.get("location")).toContain("/phone/signed-out");
      expect((await page({ cookie: good() })).headers.get("x-middleware-next")).toBe("1");
      expect((await page({ cookie: "hq_app=forged.token" })).status).toBe(404);
      const signin = await proxy(new NextRequest("https://hq.example/phone/signin?challenge=x"));
      expect(signin.headers.get("x-middleware-next")).toBe("1");
      process.env.PHONE_APP = "off";
      expect((await page({ cookie: good() })).status).toBe(404);
    } finally {
      delete process.env.MCP_ONLY;
      delete process.env.MCP_SIGNING_KEY;
      delete process.env.PHONE_APP;
      clearSecretCache();
    }
  });
});
