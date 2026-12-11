/**
 * Sign-in for the Claude connector (OAuth 2.1 with dynamic client registration and PKCE, as Claude's
 * custom connectors expect). Claude registers itself, sends the person here, the person signs in with
 * their Avant Google account, and Claude gets a 1-hour access token (plus a 30-day refresh token).
 * Everything is a signed token (src/lib/mcp/tokens.ts): no database of clients or sessions.
 *
 * Only redirect addresses on Claude's own sites (MCP_REDIRECT_HOSTS) and this computer are accepted, so
 * a stranger can't register a look-alike client and collect someone's sign-in.
 */
import { allowedDomain } from "@/lib/config";
import { pkceOk, signToken, verifyToken } from "./tokens";

export const SCOPE = "desk";
export const ACCESS_TTL = 3600;
export const REFRESH_TTL = 30 * 24 * 3600;
const CODE_TTL = 120;
const STATE_TTL = 600;

export class OAuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

export function redirectHosts(): string[] {
  return (process.env.MCP_REDIRECT_HOSTS ?? "claude.ai,claude.com").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
}

export function redirectAllowed(uri: unknown, hosts = redirectHosts()): boolean {
  if (typeof uri !== "string" || uri.length > 500) return false;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === "http:") return u.hostname === "localhost" || u.hostname === "127.0.0.1";
  return u.protocol === "https:" && hosts.includes(u.hostname.toLowerCase());
}

export function protectedResourceMetadata(base: string) {
  return { resource: `${base}/api/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"], scopes_supported: [SCOPE], resource_name: "Avant HQ" };
}

export function authServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: [SCOPE],
  };
}

type Client = { r: string[]; n: string };

/** Dynamic client registration: the client id is the signed list of its redirect addresses. */
export function registerClient(body: unknown, key: string, now = Date.now()) {
  const b = (body ?? {}) as { redirect_uris?: unknown; client_name?: unknown };
  const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
  if (!uris.length || uris.length > 5) throw new OAuthError("invalid_redirect_uri", "Give one to five redirect_uris.");
  const bad = uris.find((u) => !redirectAllowed(u));
  if (bad !== undefined) throw new OAuthError("invalid_redirect_uri", `Redirect address not allowed: ${String(bad).slice(0, 100)}`);
  const name = String(b.client_name ?? "Claude").slice(0, 80);
  const client_id = signToken("client", { r: uris, n: name } satisfies Client, key, null, now);
  return {
    client_id,
    client_id_issued_at: Math.floor(now / 1000),
    client_name: name,
    redirect_uris: uris,
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

function client(clientId: unknown, key: string): Client {
  const c = verifyToken<Client>(clientId, "client", key);
  if (!c) throw new OAuthError("invalid_client", "Unknown client. Remove the connector in Claude and add it again.", 401);
  return c;
}

/**
 * Step 1 (/oauth/authorize): check Claude's request and send the person to Google sign-in.
 * Problems with the client or its redirect address are shown on the page, never redirected.
 */
export function startAuthorize(q: URLSearchParams, key: string, googleClientId: string, base: string): string {
  const c = client(q.get("client_id"), key);
  const redirect = q.get("redirect_uri") ?? (c.r.length === 1 ? c.r[0] : "");
  if (!c.r.includes(redirect)) throw new OAuthError("invalid_request", "That redirect address isn't registered for this client.");
  if (q.get("response_type") !== "code") throw new OAuthError("unsupported_response_type", "Only response_type=code is supported.");
  const challenge = q.get("code_challenge");
  if (!challenge || q.get("code_challenge_method") !== "S256") throw new OAuthError("invalid_request", "PKCE (S256) is required.");
  const state = signToken("state", { c: q.get("client_id"), r: redirect, cc: challenge, s: q.get("state") ?? "" }, key, STATE_TTL);
  const g = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  g.search = new URLSearchParams({ client_id: googleClientId, redirect_uri: `${base}/oauth/google`, response_type: "code", scope: "openid email profile", hd: allowedDomain(), state, prompt: "select_account" }).toString();
  return g.toString();
}

export type SignInState = { c: string; r: string; cc: string; s: string };

export function readState(state: unknown, key: string): SignInState {
  const st = verifyToken<SignInState>(state, "state", key);
  if (!st) throw new OAuthError("invalid_request", "This sign-in link expired. Start again from Claude.");
  return st;
}

/** Step 2 (/oauth/google): the person is signed in; send Claude a one-time code. */
export function finishAuthorize(st: SignInState, email: string, key: string, base: string): string {
  const code = signToken("code", { e: email, c: st.c, r: st.r, cc: st.cc }, key, CODE_TTL);
  const u = new URL(st.r);
  u.searchParams.set("code", code);
  if (st.s) u.searchParams.set("state", st.s);
  u.searchParams.set("iss", base);
  return u.toString();
}

/** Where to send a sign-in error back to Claude (the redirect address is already checked). */
export function errorRedirect(st: SignInState, error: string, description: string): string {
  const u = new URL(st.r);
  u.searchParams.set("error", error);
  u.searchParams.set("error_description", description);
  if (st.s) u.searchParams.set("state", st.s);
  return u.toString();
}

type Grant = { e: string; c: string };

/**
 * Step 3 (/oauth/token): one-time code or refresh token → new tokens. `stillAllowed` re-checks the
 * Users tab, so removing someone's role cuts the connector off within the hour.
 */
export async function exchange(form: URLSearchParams, key: string, stillAllowed: (email: string) => Promise<boolean>) {
  const clientId = form.get("client_id");
  client(clientId, key);
  let email: string;
  if (form.get("grant_type") === "authorization_code") {
    const code = verifyToken<Grant & { r: string; cc: string }>(form.get("code"), "code", key);
    if (!code || code.c !== clientId) throw new OAuthError("invalid_grant", "The sign-in code is invalid or expired.");
    if (form.get("redirect_uri") && form.get("redirect_uri") !== code.r) throw new OAuthError("invalid_grant", "redirect_uri doesn't match.");
    if (!pkceOk(form.get("code_verifier"), code.cc)) throw new OAuthError("invalid_grant", "PKCE check failed.");
    email = code.e;
  } else if (form.get("grant_type") === "refresh_token") {
    const r = verifyToken<Grant>(form.get("refresh_token"), "refresh", key);
    if (!r || r.c !== clientId) throw new OAuthError("invalid_grant", "Sign in again.");
    email = r.e;
  } else {
    throw new OAuthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
  }
  if (!(await stillAllowed(email))) throw new OAuthError("invalid_grant", "This account no longer has customer service access in Avant HQ.");
  return {
    access_token: signToken("access", { e: email, c: clientId }, key, ACCESS_TTL),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: signToken("refresh", { e: email, c: clientId }, key, REFRESH_TTL),
    scope: SCOPE,
  };
}

/** The email behind a Bearer access token, or null. */
export function bearerEmail(authorization: string | null, key: string): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(authorization ?? "");
  return m ? (verifyToken<Grant>(m[1], "access", key)?.e ?? null) : null;
}
