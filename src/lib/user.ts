/**
 * Who is using the app, and what they may do.
 *
 * In production the app sits behind Google Identity-Aware Proxy (IAP) on Cloud
 * Run. IAP signs people in with their Google account and only lets through the
 * people granted access (docs/SETUP.md). It passes the signed-in email in the
 * `x-goog-authenticated-user-email` header as "accounts.google.com:name@domain".
 * The app then looks the person up in the Users tab for their roles (src/lib/access.ts).
 *
 * Locally there is no IAP, so DEV_USER_EMAIL stands in.
 */
import { cache } from "react";
import { headers } from "next/headers";
import { allowedDomain } from "./config";
import { buildMatrix, permissionsFor, parseRoles, resolveRoles, type AccessMatrix, type Permission, type UserRow } from "./access";
import type { Role } from "@/schema/db";

export interface AppUser {
  email: string;
  roles: Role[];
  /** True while the Users tab has no admin yet: everyone is an admin. */
  setupMode: boolean;
  can(p: Permission): boolean;
}

export function parseIapEmail(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const email = headerValue.split(":").pop()?.trim().toLowerCase();
  return email && email.includes("@") ? email : null;
}

export function isAllowed(email: string, domain = allowedDomain()): boolean {
  return email.toLowerCase().endsWith(`@${domain}`);
}

/** The signed-in Avant email, or null. */
export async function getSignedInEmail(): Promise<string | null> {
  const h = await headers();
  const email =
    parseIapEmail(h.get("x-goog-authenticated-user-email")) ??
    (process.env.NODE_ENV !== "production" ? (process.env.DEV_USER_EMAIL ?? null) : null);
  return email && isAllowed(email) ? email : null;
}

const loadAccess = cache(async (): Promise<{ rows: UserRow[]; matrix: AccessMatrix }> => {
  // Imported here so code that only parses emails doesn't pull in the Sheets client.
  const { getDb } = await import("./sheets");
  const { users, roleAccess } = await import("@/schema/db");
  const db = getDb();
  const [u, a] = await Promise.all([db.readTableIfExists(users), db.readTableIfExists(roleAccess)]);
  return {
    rows: u.map((r) => ({ email: String(r.values.email ?? ""), roles: parseRoles(r.values.roles), active: r.values.active !== "No" })),
    matrix: buildMatrix(a.map((r) => r.values)),
  };
});

/** The signed-in user with their roles, or null if not signed in with an Avant account. */
export const getAppUser = cache(async (): Promise<AppUser | null> => {
  const email = await getSignedInEmail();
  if (!email) return null;
  const { rows, matrix } = await loadAccess();
  const { roles, setupMode } = resolveRoles(email, rows);
  const perms = permissionsFor(roles, matrix);
  return { email, roles, setupMode, can: (p) => perms.has(p) };
});

/**
 * The signed-in user if they may do `permission` (or are just signed in, without one), else null.
 * Every page and server action calls this before reading or writing.
 */
export async function getCurrentUser(permission?: Permission): Promise<AppUser | null> {
  const user = await getAppUser();
  if (!user) return null;
  return !permission || user.can(permission) ? user : null;
}
