/**
 * QuickBooks Online (Finance → P&L, roadmap 24). The app only READS reports and company info.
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
