import { beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { SheetsDb } from "@/lib/sheets";
import { DB_TABLES } from "@/schema/db";
import { FakeSheet } from "./fake-sheet";
import { demoShopify } from "@/lib/demo-shopify";
import { demoAsk, demoTickets } from "@/lib/cs/demo";
import { MemoryDesk } from "@/lib/cs/gmail";
import { addTickets, readTickets } from "@/lib/cs/store";
import type { DeskDeps } from "@/lib/cs/run";
import { pkceOk, signToken, verifyToken } from "@/lib/mcp/tokens";
import { bearerEmail, exchange, finishAuthorize, readState, redirectAllowed, registerClient, startAuthorize } from "@/lib/mcp/oauth";
import { handleMcp } from "@/lib/mcp/server";
import type { ToolContext } from "@/lib/mcp/tools";
import type { Permission } from "@/lib/access";

const KEY = "k".repeat(48);
const CLAUDE = "https://claude.ai/api/mcp/auth_callback";

beforeEach(() => {
  process.env.AVANT_OPS_DB_SHEET_ID = "db";
});

describe("connector tokens", () => {
  it("rejects tampered, wrong-type and expired tokens", () => {
    const t = signToken("access", { e: "a@avantclimbing.com" }, KEY, 60, 1_000_000);
    expect(verifyToken(t, "access", KEY, 1_000_000)?.e).toBe("a@avantclimbing.com");
    expect(verifyToken(t, "refresh", KEY, 1_000_000)).toBeNull();
    expect(verifyToken(t, "access", "x".repeat(48), 1_000_000)).toBeNull();
    expect(verifyToken(t, "access", KEY, 1_000_000 + 61_000)).toBeNull();
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), e: "evil@x.com" })).toString("base64url");
    expect(verifyToken(`${forged}.${sig}`, "access", KEY, 1_000_000)).toBeNull();
  });
});

describe("connector sign-in", () => {
  it("only accepts Claude's own redirect addresses (and this computer)", () => {
    expect(redirectAllowed(CLAUDE)).toBe(true);
    expect(redirectAllowed("https://claude.com/api/mcp/auth_callback")).toBe(true);
    expect(redirectAllowed("http://localhost:6274/oauth/callback")).toBe(true);
    expect(redirectAllowed("https://claude.ai.evil.com/cb")).toBe(false);
    expect(redirectAllowed("http://claude.ai/cb")).toBe(false);
    expect(() => registerClient({ redirect_uris: ["https://evil.example/cb"] }, KEY)).toThrow(/not allowed/);
  });

  it("runs the whole flow: register, authorize, code with PKCE, tokens, refresh", async () => {
    const { client_id } = registerClient({ redirect_uris: [CLAUDE], client_name: "Claude" }, KEY);
    const verifier = "v".repeat(50);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const q = new URLSearchParams({ client_id, redirect_uri: CLAUDE, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "xyz" });
    const google = new URL(startAuthorize(q, KEY, "gid.apps.googleusercontent.com", "https://hq-connector.test"));
    expect(google.host).toBe("accounts.google.com");
    expect(google.searchParams.get("hd")).toBe("avantclimbing.com");
    expect(google.searchParams.get("redirect_uri")).toBe("https://hq-connector.test/oauth/google");

    const st = readState(google.searchParams.get("state"), KEY);
    const back = new URL(finishAuthorize(st, "brent@avantclimbing.com", KEY, "https://hq-connector.test"));
    expect(back.origin + back.pathname).toBe(CLAUDE);
    expect(back.searchParams.get("state")).toBe("xyz");
    const code = back.searchParams.get("code")!;

    const allowed = async () => true;
    const form = (o: Record<string, string>) => new URLSearchParams(o);
    await expect(exchange(form({ grant_type: "authorization_code", code, client_id, redirect_uri: CLAUDE, code_verifier: "w".repeat(50) }), KEY, allowed)).rejects.toThrow(/PKCE/);
    const tok = await exchange(form({ grant_type: "authorization_code", code, client_id, redirect_uri: CLAUDE, code_verifier: verifier }), KEY, allowed);
    expect(bearerEmail(`Bearer ${tok.access_token}`, KEY)).toBe("brent@avantclimbing.com");
    expect(bearerEmail(`Bearer ${tok.refresh_token}`, KEY)).toBeNull();

    const again = await exchange(form({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id }), KEY, allowed);
    expect(again.access_token).toBeTruthy();
    await expect(exchange(form({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id }), KEY, async () => false)).rejects.toThrow(/no longer/);
    const other = registerClient({ redirect_uris: [CLAUDE] , client_name: "Other" }, KEY).client_id;
    await expect(exchange(form({ grant_type: "refresh_token", refresh_token: tok.refresh_token, client_id: other }), KEY, allowed)).rejects.toThrow(/Sign in again/);
  });

  it("refuses an unregistered redirect and plain codes without PKCE", () => {
    const { client_id } = registerClient({ redirect_uris: [CLAUDE] }, KEY);
    const base = { client_id, response_type: "code", code_challenge: "c".repeat(43), code_challenge_method: "S256" };
    expect(() => startAuthorize(new URLSearchParams({ ...base, redirect_uri: "https://claude.com/other" }), KEY, "g", "https://x")).toThrow(/isn't registered/);
    expect(() => startAuthorize(new URLSearchParams({ ...base, code_challenge_method: "plain" }), KEY, "g", "https://x")).toThrow(/PKCE/);
    expect(pkceOk("short", "x")).toBe(false);
  });
});

async function ctx(perms: Permission[]): Promise<ToolContext & { db: SheetsDb; mail: MemoryDesk }> {
  const db = new SheetsDb(new FakeSheet({}));
  await db.ensureTables(DB_TABLES);
  await addTickets(db, demoTickets());
  const shop = demoShopify();
  const mail = new MemoryDesk();
  const deps: DeskDeps = { db, shopify: () => shop, mail: () => mail };
  return { db, mail, user: { email: "brent@avantclimbing.com", can: (p) => perms.includes(p) }, deps, ask: demoAsk, checkInbox: async () => ({ ok: true, summary: "0 new" }) };
}
const call = (c: ToolContext, name: string, args: Record<string, unknown> = {}) =>
  handleMcp({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, c) as Promise<{ result: { content: { text: string }[]; isError: boolean } }>;

describe("connector tools", () => {
  it("initializes, and a View-only role sees only the reading tools", async () => {
    const c = await ctx(["cs.view"]);
    const init = (await handleMcp({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } }, c)) as { result: { protocolVersion: string } };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(await handleMcp({ jsonrpc: "2.0", method: "notifications/initialized" }, c)).toBeNull();
    const list = (await handleMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, c)) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual(["list_tickets", "get_ticket"]);
    const r = await call(c, "edit_draft", { id: "x", body: "hi" });
    expect(r.result.isError).toBe(true);
  });

  it("lists and reads tickets, edits the draft and closes, signed as the person", async () => {
    const c = await ctx(["cs.view", "cs.edit"]);
    const list = await call(c, "list_tickets");
    expect(list.result.content[0].text).toMatch(/open ticket/);
    const first = (await readTickets(c.db)).find((t) => t.status === "open" && t.draft?.body)!;
    const got = await call(c, "get_ticket", { id: first.id });
    expect(got.result.content[0].text).toContain(`Ticket ${first.id}`);
    expect(got.result.content[0].text).toContain("Actions (run by number)");

    await call(c, "edit_draft", { id: first.id, body: "Hi there, new text." });
    let t = (await readTickets(c.db)).find((x) => x.id === first.id)!;
    expect(t.draft?.body).toBe("Hi there, new text.");
    expect(t.draft?.subject).toBe(first.draft?.subject);
    expect(t.updatedBy).toBe("brent@avantclimbing.com");

    await call(c, "set_ticket_status", { id: first.id, status: "done" });
    t = (await readTickets(c.db)).find((x) => x.id === first.id)!;
    expect(t.status).toBe("done");

    const bad = (await handleMcp({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "skip_action", arguments: { id: first.id, index: -1 } } }, c)) as { result?: { isError: boolean } };
    expect(bad.result?.isError).toBe(true);
  });
});
