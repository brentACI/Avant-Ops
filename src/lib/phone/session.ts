/**
 * Who is using the iPhone app, from its session token (cookie in the web view, Bearer on the app's own
 * screens). Only on the connector service (see auth.ts); everywhere else IAP decides.
 */
import { allowedDomain } from "@/lib/config";
import { phoneSessionsOn, readSession, tokenFrom, type PhoneSession } from "./auth";

export interface PhoneCaller {
  email: string;
  deviceId: string;
  session: PhoneSession;
}

/** The signed-in phone behind a request, or null (no token, bad signature, expired, or signed out). */
export async function phoneCaller(headers: Headers): Promise<PhoneCaller | null> {
  if (!phoneSessionsOn()) return null;
  const token = tokenFrom(headers);
  if (!token) return null;
  const { signingKey } = await import("@/lib/mcp/config");
  const key = await signingKey().catch(() => null);
  if (!key) return null;
  const s = readSession(token, key);
  if (!s || !s.e.toLowerCase().endsWith(`@${allowedDomain()}`)) return null;
  const [{ getDb }, { activeDeviceEmail }] = await Promise.all([import("@/lib/sheets"), import("./devices")]);
  const email = await activeDeviceEmail(getDb(), s.d).catch(() => null);
  return email && email === s.e.toLowerCase() ? { email, deviceId: s.d, session: s } : null;
}
