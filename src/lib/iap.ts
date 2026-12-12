/**
 * Checks Identity-Aware Proxy's signed sign-in token (x-goog-iap-jwt-assertion) instead of trusting
 * the plain email header alone (roadmap: "Verify the signed IAP JWT"). Google signs the token, so even
 * if a request ever reached the app around IAP, a made-up email header would get nobody in.
 *
 * The token must be signed by IAP's keys, issued by https://cloud.google.com/iap, unexpired, and meant
 * for this Cloud Run service (audience ".../services/<K_SERVICE>", or IAP_AUDIENCE when set).
 * Emergency switch: IAP_JWT=off on the service goes back to the header alone.
 */
import { OAuth2Client } from "google-auth-library";

const ISSUER = "https://cloud.google.com/iap";
const KEYS_TTL_MS = 60 * 60 * 1000;

type Keys = Awaited<ReturnType<OAuth2Client["getIapPublicKeysAsync"]>>["pubkeys"];
let cached: { keys: Keys; at: number } | null = null;
const client = new OAuth2Client();

async function iapKeys(fresh = false): Promise<Keys> {
  if (!fresh && cached && Date.now() - cached.at < KEYS_TTL_MS) return cached.keys;
  const { pubkeys } = await client.getIapPublicKeysAsync();
  cached = { keys: pubkeys, at: Date.now() };
  return pubkeys;
}

export function iapJwtRequired(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NODE_ENV === "production" && env.IAP_JWT !== "off" && !env.DEMO_DATA;
}

/** True if `aud` is this service's IAP audience. */
export function audienceOk(aud: unknown, env: NodeJS.ProcessEnv = process.env): boolean {
  if (typeof aud !== "string") return false;
  if (env.IAP_AUDIENCE) return aud === env.IAP_AUDIENCE;
  const service = env.K_SERVICE || "avant-ops";
  return new RegExp(`^/projects/\\d+/locations/[a-z0-9-]+/services/${service.replace(/[^\w-]/g, "")}$`).test(aud);
}

/** The verified email in IAP's token, or null if the token is missing or doesn't check out. */
export async function verifiedIapEmail(jwt: string | null, deps: { keys?: (fresh?: boolean) => Promise<Keys>; env?: NodeJS.ProcessEnv } = {}): Promise<string | null> {
  if (!jwt) return null;
  const keys = deps.keys ?? iapKeys;
  const env = deps.env ?? process.env;
  const check = async (fresh: boolean) => {
    const ticket = await client.verifySignedJwtWithCertsAsync(jwt, await keys(fresh), undefined, [ISSUER]);
    const p = ticket.getPayload();
    if (!p || !audienceOk(p.aud, env) || !p.email) return null;
    return p.email.toLowerCase();
  };
  try {
    return await check(false);
  } catch {
    // Google rotates IAP's keys: one retry with fresh keys before saying no.
    try {
      return await check(true);
    } catch (e) {
      console.warn(`[iap] sign-in token refused: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }
}
