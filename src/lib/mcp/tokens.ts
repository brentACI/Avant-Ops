/**
 * Signed tokens for the Claude connector's sign-in: client ids, sign-in state, one-time codes,
 * access and refresh tokens. Nothing is stored; each token carries its own data and expiry and is
 * signed with HMAC-SHA256 (key in Secret Manager: mcp-signing-key). Changing the key signs everyone out.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** "pstate", "pcode" and "phone" are the iPhone app's sign-in (src/lib/phone/auth.ts). */
export type TokenType = "client" | "state" | "code" | "access" | "refresh" | "pstate" | "pcode" | "phone";

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signToken(typ: TokenType, data: Record<string, unknown>, key: string, ttlSeconds: number | null, now = Date.now()): string {
  if (key.length < 32) throw new Error("Connector signing key is too short.");
  const body = b64(JSON.stringify({ ...data, typ, iat: Math.floor(now / 1000), ...(ttlSeconds ? { exp: Math.floor(now / 1000) + ttlSeconds } : {}) }));
  const sig = b64(createHmac("sha256", key).update(`avant-hq.${typ}.${body}`).digest());
  return `${body}.${sig}`;
}

/** The token's data if the signature, type and expiry check out, else null. */
export function verifyToken<T extends Record<string, unknown>>(token: unknown, typ: TokenType, key: string, now = Date.now()): (T & { iat: number; exp?: number }) | null {
  if (typeof token !== "string" || token.length > 8000) return null;
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined) return null;
  const want = createHmac("sha256", key).update(`avant-hq.${typ}.${body}`).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  let data: T & { typ?: string; iat: number; exp?: number };
  try {
    data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (data.typ !== typ) return null;
  if (data.exp !== undefined && data.exp * 1000 < now) return null;
  return data;
}

/** PKCE S256: does the verifier hash to the challenge? */
export function pkceOk(verifier: unknown, challenge: unknown): boolean {
  if (typeof verifier !== "string" || typeof challenge !== "string") return false;
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const want = Buffer.from(createHash("sha256").update(verifier).digest("base64url"));
  const got = Buffer.from(challenge);
  return want.length === got.length && timingSafeEqual(want, got);
}
