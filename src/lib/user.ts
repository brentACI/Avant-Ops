/**
 * Who is using the app.
 *
 * In production the app sits behind Google Identity-Aware Proxy (IAP) on Cloud
 * Run. IAP signs people in with their Google account and only lets through the
 * people granted access (docs/SETUP.md). It passes the signed-in email in the
 * `x-goog-authenticated-user-email` header as "accounts.google.com:name@domain".
 *
 * Locally there is no IAP, so DEV_USER_EMAIL stands in.
 */
import { headers } from "next/headers";
import { allowedDomain } from "./config";

export interface AppUser {
  email: string;
}

export function parseIapEmail(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const email = headerValue.split(":").pop()?.trim().toLowerCase();
  return email && email.includes("@") ? email : null;
}

export function isAllowed(email: string, domain = allowedDomain()): boolean {
  return email.toLowerCase().endsWith(`@${domain}`);
}

export async function getCurrentUser(): Promise<AppUser | null> {
  const h = await headers();
  const email =
    parseIapEmail(h.get("x-goog-authenticated-user-email")) ??
    (process.env.NODE_ENV !== "production" ? (process.env.DEV_USER_EMAIL ?? null) : null);
  if (!email || !isAllowed(email)) return null;
  return { email };
}
