/**
 * Sign-in for the iPhone app (roadmap 28).
 *
 * The app can't get through IAP (Google blocks its sign-in inside an app's web view), so it talks to
 * the Claude connector service (MCP_ONLY=1, no IAP, docs/SETUP.md §12) and signs people in with the
 * same Google client:
 *
 * 1. The app opens /phone/signin?challenge=… in Apple's sign-in sheet (ASWebAuthenticationSession).
 *    The challenge is a PKCE S256 hash of a secret only the app holds.
 * 2. We send the person to Google (avantclimbing.com accounts only). Google returns to /oauth/google,
 *    which sees a phone state and redirects to avanthq://signin?code=… (a 2-minute one-time code).
 * 3. The app posts the code with its secret to /api/phone/session and gets a session token. A stolen
 *    code is useless without the secret, so another app grabbing the avanthq:// link gets nothing.
 *
 * The session token names a row in Phone Devices, so a phone can be signed out from HQ (Settings →
 * iPhone app) and stops working on its next request. Tokens are signed with the connector's key
 * (mcp-signing-key); changing that key signs every phone out too.
 */
import { allowedDomain } from "@/lib/config";
import { pkceOk, signToken, verifyToken } from "@/lib/mcp/tokens";

/** The cookie the app sets in its web view, and the Bearer token its own screens send. */
export const PHONE_COOKIE = "hq_app";
export const PHONE_SCHEME = "avanthq";
/** Sessions last a year and renew themselves each month the app is used (see /api/phone/hello). */
export const SESSION_TTL = 365 * 24 * 3600;
export const RENEW_AFTER = 30 * 24 * 3600;
const STATE_TTL = 600;
const CODE_TTL = 120;

export class PhoneAuthError extends Error {}

/** Phone sessions answer only on the connector service, and can be switched off there with PHONE_APP=off. */
export function phoneSessionsOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MCP_ONLY === "1" && env.PHONE_APP !== "off";
}

const challengeOk = (c: unknown): c is string => typeof c === "string" && /^[A-Za-z0-9_-]{43,128}$/.test(c);

/** Step 1: where /phone/signin sends the person (Google sign-in, with a signed state that remembers the challenge). */
export function phoneSignInUrl(challenge: unknown, key: string, googleClientId: string, base: string): string {
  if (!challengeOk(challenge)) throw new PhoneAuthError("Open Avant HQ on your iPhone and tap Sign in again.");
  const state = signToken("pstate", { cc: challenge }, key, STATE_TTL);
  const g = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  g.search = new URLSearchParams({
    client_id: googleClientId,
    redirect_uri: `${base}/oauth/google`,
    response_type: "code",
    scope: "openid email profile",
    hd: allowedDomain(),
    state,
    prompt: "select_account",
  }).toString();
  return g.toString();
}

/** The challenge in a phone sign-in state, or null when `state` isn't one (it may be Claude's). */
export function readPhoneState(state: unknown, key: string): { cc: string } | null {
  const st = verifyToken<{ cc: string }>(state, "pstate", key);
  return st && challengeOk(st.cc) ? { cc: st.cc } : null;
}

/** Step 2: the app's link back, carrying a one-time code for this email. */
export function phoneReturnUrl(email: string, cc: string, key: string): string {
  const code = signToken("pcode", { e: email, cc }, key, CODE_TTL);
  return `${PHONE_SCHEME}://signin?code=${encodeURIComponent(code)}`;
}

/** The app's link back when sign-in didn't work, with a sentence to show. */
export function phoneErrorUrl(message: string): string {
  return `${PHONE_SCHEME}://signin?error=${encodeURIComponent(message.slice(0, 300))}`;
}

/** Step 3: the email behind a one-time code, if the app's secret matches the challenge it started with. */
export function redeemPhoneCode(code: unknown, verifier: unknown, key: string): string {
  const c = verifyToken<{ e: string; cc: string }>(code, "pcode", key);
  if (!c) throw new PhoneAuthError("The sign-in code expired. Tap Sign in again.");
  if (!pkceOk(verifier, c.cc)) throw new PhoneAuthError("The sign-in check failed. Tap Sign in again.");
  return c.e;
}

export type PhoneSession = { e: string; d: string; iat: number; exp?: number };

export function sessionToken(email: string, deviceId: string, key: string, now = Date.now()): string {
  return signToken("phone", { e: email, d: deviceId }, key, SESSION_TTL, now);
}

export function readSession(token: unknown, key: string, now = Date.now()): PhoneSession | null {
  const s = verifyToken<{ e: string; d: string }>(token, "phone", key, now);
  return s && typeof s.e === "string" && typeof s.d === "string" ? (s as PhoneSession) : null;
}

/** True when a session is old enough to swap for a fresh one (keeps a daily user signed in for good). */
export const shouldRenew = (s: PhoneSession, now = Date.now()) => now / 1000 - s.iat > RENEW_AFTER;

/** The session token on a request: the Bearer header (the app's own screens) or the web view's cookie. */
export function tokenFrom(headers: Headers): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(headers.get("authorization") ?? "");
  if (m) return m[1];
  const cookie = headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === PHONE_COOKIE) return decodeURIComponent(v.join("="));
  }
  return null;
}
