/**
 * QuickBooks Online (Finance → P&L, roadmap 24). The app READS reports, company info, accounts and
 * transactions. Its one write (Finance → Transactions, Brent 2026-12-12) is the category (account) on
 * an expense or deposit someone approved in HQ: qbUpdateCategory, guarded so nothing else can be written.
 *
 * Setup: an Intuit app's Client ID and Secret (Settings → Connections), then "Connect QuickBooks",
 * where Brent signs in to Intuit and picks the company. The callback saves the refresh token and the
 * company id (realm) in Secret Manager. Intuit refresh tokens rotate: each refresh may return a new
 * one, which is saved right away; an unused one lasts about 100 days.
 */
import { getSecret, setSecret } from "./secrets";

export const QB_SCOPE = "com.intuit.quickbooks.accounting";
const AUTH_URL = "https://appcenter.intuit.com/connect/oauth2";
const TOKEN_URL = "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
const API = "https://quickbooks.api.intuit.com/v3/company";
/** Intuit development keys only reach sandbox companies, which live on a separate host. */
const SANDBOX_API = "https://sandbox-quickbooks.api.intuit.com/v3/company";
/** Which host answered last (per server): production first, sandbox if production refuses. */
let lastHost: "production" | "sandbox" | null = null;
/** Whether the numbers come from an Intuit sandbox company (development keys), for a warning on screen. */
export const qbIsSandbox = () => lastHost === "sandbox";

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
type QbKey = "quickbooksClientId" | "quickbooksClientSecret" | "quickbooksRefresh" | "quickbooksRealm";

export interface QbDeps {
  get: (id: QbKey) => Promise<string | null>;
  save: (id: "quickbooksRefresh" | "quickbooksRealm", value: string) => Promise<void>;
  fetch: Fetcher;
}

const defaults = (): QbDeps => ({ get: getSecret, save: setSecret, fetch: (url, init) => fetch(url, init) });

/**
 * The app's public address for a request. Behind Cloud Run, req.url says http://0.0.0.0:8080, so it
 * comes from the forwarded host header (APP_URL wins when set).
 */
export function publicOrigin(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "";
  if (!host || /^(0\.0\.0\.0|127\.0\.0\.1)(:|$)/.test(host)) return "https://hq.avantclimbing.com";
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0] ?? (/^localhost(:|$)/.test(host) ? "http" : "https");
  return `${proto}://${host}`;
}

/** The address Intuit sends Brent back to; it must be listed under Redirect URIs in the Intuit app. */
export function qbRedirectUri(origin: string): string {
  return `${(process.env.APP_URL || origin).replace(/\/$/, "")}/api/quickbooks/callback`;
}

export async function qbStatus(deps: Pick<QbDeps, "get"> = defaults()): Promise<"no-keys" | "not-connected" | "connected"> {
  if (!(await deps.get("quickbooksClientId")) || !(await deps.get("quickbooksClientSecret"))) return "no-keys";
  return (await deps.get("quickbooksRefresh")) && (await deps.get("quickbooksRealm")) ? "connected" : "not-connected";
}

export async function qbAuthorizeUrl(state: string, redirectUri: string, deps: Pick<QbDeps, "get"> = defaults()): Promise<string> {
  const clientId = await deps.get("quickbooksClientId");
  if (!clientId) throw new Error("Save the QuickBooks Client ID and Secret first.");
  const q = new URLSearchParams({ client_id: clientId, response_type: "code", scope: QB_SCOPE, redirect_uri: redirectUri, state });
  return `${AUTH_URL}?${q}`;
}

async function tokenRequest(form: Record<string, string>, deps: QbDeps): Promise<{ access_token: string; refresh_token?: string }> {
  const [id, secret] = await Promise.all([deps.get("quickbooksClientId"), deps.get("quickbooksClientSecret")]);
  if (!id || !secret) throw new Error("The QuickBooks Client ID and Secret aren't saved.");
  const r = await deps.fetch(TOKEN_URL, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams(form).toString(),
  });
  const body = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; error?: string; error_description?: string };
  if (!r.ok || !body.access_token) throw new Error(`Intuit said ${body.error_description || body.error || `HTTP ${r.status}`}.`);
  return { access_token: body.access_token, refresh_token: body.refresh_token };
}

/** The OAuth callback: trades the code for tokens and saves the refresh token and company id. */
export async function qbConnect(code: string, realmId: string, redirectUri: string, deps: QbDeps = defaults()): Promise<void> {
  if (!/^\d+$/.test(realmId)) throw new Error("Intuit didn't say which company was picked.");
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri }, deps);
  if (!t.refresh_token) throw new Error("Intuit didn't return a refresh token.");
  await deps.save("quickbooksRefresh", t.refresh_token);
  await deps.save("quickbooksRealm", realmId);
}

/** A fresh access token (1 hour). Saves the refresh token when Intuit rotates it. */
export async function qbAccessToken(deps: QbDeps = defaults()): Promise<{ token: string; realm: string }> {
  const [refresh, realm] = await Promise.all([deps.get("quickbooksRefresh"), deps.get("quickbooksRealm")]);
  if (!refresh || !realm) throw new Error("QuickBooks isn't connected yet. Click Connect QuickBooks in Settings → Connections.");
  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh }, deps);
  if (t.refresh_token && t.refresh_token !== refresh) await deps.save("quickbooksRefresh", t.refresh_token);
  return { token: t.access_token, realm };
}

/** Reads one QuickBooks resource or report (path after /v3/company/{realm}/). Read only. */
export async function qbGet<T>(path: string, deps: QbDeps = defaults()): Promise<T> {
  const { token, realm } = await qbAccessToken(deps);
  type Body = T & { Fault?: { Error?: { Message?: string; Detail?: string }[] } };
  const call = async (base: string) => {
    const r = await deps.fetch(`${base}/${realm}/${path}`, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    return { r, body: (await r.json().catch(() => ({}))) as Body };
  };
  const order: ("production" | "sandbox")[] = lastHost === "sandbox" ? ["sandbox", "production"] : ["production", "sandbox"];
  let first: { r: { ok: boolean; status: number }; body: Body } | null = null;
  for (const host of order) {
    const res = await call(host === "sandbox" ? SANDBOX_API : API);
    if (res.r.ok) {
      lastHost = host;
      return res.body;
    }
    first ??= res;
    // Only a refused company (wrong host for these keys) is worth trying on the other host.
    if (![401, 403].includes(res.r.status)) break;
  }
  const f = first!;
  throw new Error(`QuickBooks said ${f.body.Fault?.Error?.[0]?.Detail || f.body.Fault?.Error?.[0]?.Message || `HTTP ${f.r.status}`}.`);
}

/** For the connection check: the company's name. */
export async function qbPing(deps: QbDeps = defaults()): Promise<string> {
  const realm = await deps.get("quickbooksRealm");
  const r = await qbGet<{ CompanyInfo?: { CompanyName?: string } }>(`companyinfo/${realm}?minorversion=75`, deps);
  return r.CompanyInfo?.CompanyName || "your company";
}

/** The transaction kinds HQ may re-categorize. Nothing else is ever written to QuickBooks. */
export const QB_WRITABLE = ["Purchase", "Deposit"] as const;
export type QbWritable = (typeof QB_WRITABLE)[number];

/**
 * Every row of a QuickBooks query, a page (1000) at a time, e.g. qbQueryAll("Purchase", "TxnDate >= '2020-01-01'").
 * Read only.
 */
export async function qbQueryAll<T>(entity: string, where = "", deps: QbDeps = defaults(), maxRows = 100_000): Promise<T[]> {
  if (!/^[A-Za-z]+$/.test(entity)) throw new Error("Bad QuickBooks entity.");
  const out: T[] = [];
  for (let start = 1; start <= maxRows; start += 1000) {
    const q = `select * from ${entity}${where ? ` where ${where}` : ""} ORDERBY Id STARTPOSITION ${start} MAXRESULTS 1000`;
    const r = await qbGet<{ QueryResponse?: Record<string, T[] | number | undefined> }>(`query?query=${encodeURIComponent(q)}&minorversion=75`, deps);
    const page = (r.QueryResponse?.[entity] as T[] | undefined) ?? [];
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

/**
 * Writes a changed Purchase or Deposit back (a full update of the object HQ just read, with only line
 * accounts changed by the caller). Only to the host that answered the read, never anything else.
 */
export async function qbUpdateCategory<T extends { Id?: string; SyncToken?: string }>(entity: QbWritable, obj: T, deps: QbDeps = defaults()): Promise<T> {
  if (!(QB_WRITABLE as readonly string[]).includes(entity)) throw new Error(`HQ never writes ${entity} to QuickBooks.`);
  if (!obj.Id || obj.SyncToken == null) throw new Error("That transaction wasn't read from QuickBooks first.");
  if (!lastHost) throw new Error("Read the transaction from QuickBooks before writing it.");
  const { token, realm } = await qbAccessToken(deps);
  const base = lastHost === "sandbox" ? SANDBOX_API : API;
  const r = await deps.fetch(`${base}/${realm}/${entity.toLowerCase()}?operation=update&minorversion=75`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ ...obj, sparse: false }),
  });
  const body = (await r.json().catch(() => ({}))) as Record<string, unknown> & { Fault?: { Error?: { Message?: string; Detail?: string }[] } };
  if (!r.ok || !body[entity]) throw new Error(`QuickBooks said ${body.Fault?.Error?.[0]?.Detail || body.Fault?.Error?.[0]?.Message || `HTTP ${r.status}`}.`);
  return body[entity] as T;
}
