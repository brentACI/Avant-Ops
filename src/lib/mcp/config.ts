/**
 * Settings for the Claude connector service (docs/SETUP.md §12). It runs as a second Cloud Run
 * service from the same image, with MCP_ONLY=1 and no IAP, so only the connector's paths answer.
 */
import { OAuth2Client } from "google-auth-library";
import { allowedDomain } from "@/lib/config";
import { getSecret } from "@/lib/secrets";

/** This service's public address, e.g. https://avant-hq-connector-….run.app (no trailing slash). */
export function baseUrl(req: Request): string {
  const env = process.env.MCP_BASE_URL?.replace(/\/+$/, "");
  if (env) return env;
  const h = req.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? new URL(req.url).host;
  const proto = h.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  return `${proto}://${host}`;
}

export class NotSetUpError extends Error {}

export async function signingKey(): Promise<string> {
  const k = await getSecret("mcpSigning");
  if (k && k.length >= 40) return k;
  if (process.env.NODE_ENV !== "production" && process.env.DEMO_DATA === "1") return "demo-only-signing-key-not-for-production-use-000";
  throw new NotSetUpError("The connector's signing key isn't set (Settings → Connections, docs/SETUP.md §12).");
}

export function googleClientId(): string {
  const id = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  if (!id) throw new NotSetUpError("GOOGLE_OAUTH_CLIENT_ID isn't set on the connector service (docs/SETUP.md §12).");
  return id;
}

/** Trades Google's sign-in code for the person's verified Avant email (or explains why not). */
export async function googleEmail(code: string, base: string): Promise<string> {
  const clientId = googleClientId();
  const secret = await getSecret("googleOAuth");
  if (!secret) throw new NotSetUpError("The Google sign-in client secret isn't set (Settings → Connections).");
  const client = new OAuth2Client({ clientId, clientSecret: secret, redirectUri: `${base}/oauth/google` });
  const { tokens } = await client.getToken(code);
  if (!tokens.id_token) throw new Error("Google didn't return an ID token.");
  const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
  const p = ticket.getPayload();
  const domain = allowedDomain();
  if (!p?.email || !p.email_verified) throw new Error("Google didn't confirm the email address.");
  if (p.hd !== domain || !p.email.toLowerCase().endsWith(`@${domain}`)) throw new Error(`Sign in with your @${domain} account.`);
  return p.email.toLowerCase();
}
