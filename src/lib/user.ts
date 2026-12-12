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
import { cookies, headers } from "next/headers";
import { allowedDomain } from "./config";
import { iapJwtRequired, verifiedIapEmail } from "./iap";
import { buildMatrix, parseRoles, parseViewAs, permissionsFor, resolveRoles, VIEW_AS_COOKIE, viewAsRoles, type AccessMatrix, type Permission, type UserRow, type ViewAs } from "./access";
import type { Role } from "@/schema/db";

export interface AppUser {
  email: string;
  /** Name from the Users tab, if set. */
  name?: string;
  roles: Role[];
  /** True while the Users tab has no admin yet: everyone is an admin. */
  setupMode: boolean;
  can(p: Permission): boolean;
  /** Set while an admin is previewing the app as someone else: roles and can() are theirs, email stays the admin's. */
  viewingAs?: ViewAs;
  /** The signed-in person's own roles (differs from `roles` only while viewing as someone else). */
  realRoles: Role[];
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
  // The Claude connector service runs WITHOUT IAP, so anyone could send IAP's header there: never trust it.
  // There, only the iPhone app's signed session (roadmap 28, src/lib/phone) signs someone in.
  if (process.env.MCP_ONLY === "1") {
    const { phoneCaller } = await import("./phone/session");
    return (await phoneCaller(h).catch(() => null))?.email ?? null;
  }
  const headerEmail = parseIapEmail(h.get("x-goog-authenticated-user-email"));
  if (iapJwtRequired()) {
    // Production: IAP's signed token decides; the plain header must agree with it.
    const signed = await verifiedIapEmail(h.get("x-goog-iap-jwt-assertion"));
    if (!signed || (headerEmail && headerEmail !== signed)) return null;
    return isAllowed(signed) ? signed : null;
  }
  const email = headerEmail ?? (process.env.NODE_ENV !== "production" ? (process.env.DEV_USER_EMAIL ?? null) : null);
  return email && isAllowed(email) ? email : null;
}

const loadAccess = cache(async (): Promise<{ rows: UserRow[]; matrix: AccessMatrix; names: Record<string, string> }> => {
  // Imported here so code that only parses emails doesn't pull in the Sheets client.
  const { getDb } = await import("./sheets");
  const { users, roleAccess } = await import("@/schema/db");
  const db = getDb();
  const [u, a] = await Promise.all([db.readTableIfExists(users), db.readTableIfExists(roleAccess)]);
  return {
    rows: u.map((r) => ({ email: String(r.values.email ?? ""), roles: parseRoles(r.values.roles), active: r.values.active !== "No" })),
    matrix: buildMatrix(a.map((r) => r.values)),
    names: Object.fromEntries(u.filter((r) => r.values.name).map((r) => [String(r.values.email ?? "").toLowerCase(), String(r.values.name)])),
  };
});

/** The signed-in user with their roles, or null if not signed in with an Avant account. */
export const getAppUser = cache(async (): Promise<AppUser | null> => {
  const email = await getSignedInEmail();
  if (!email) return null;
  const { rows, matrix, names } = await loadAccess();
  const { roles, setupMode } = resolveRoles(email, rows);
  // "View as": only an admin's cookie counts; anyone else's is ignored.
  const viewingAs = roles.includes("Admin") ? parseViewAs((await cookies()).get(VIEW_AS_COOKIE)?.value, rows, names) : null;
  if (viewingAs) {
    const asRoles = viewAsRoles(viewingAs, rows);
    const perms = permissionsFor(asRoles, matrix);
    return { email, name: names[email], roles: asRoles, realRoles: roles, setupMode: false, viewingAs, can: (p) => perms.has(p) };
  }
  const perms = permissionsFor(roles, matrix);
  return { email, name: names[email], roles, realRoles: roles, setupMode, can: (p) => perms.has(p) };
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

/**
 * A person by email, with their roles from the Users tab: for the Claude connector, where sign-in is
 * the connector's own Google sign-in, not IAP. No "View as". Null if not an Avant account.
 */
export async function userForEmail(email: string): Promise<AppUser | null> {
  const e = email.trim().toLowerCase();
  if (!isAllowed(e)) return null;
  const { rows, matrix, names } = await loadAccess();
  const { roles, setupMode } = resolveRoles(e, rows);
  const perms = permissionsFor(roles, matrix);
  return { email: e, name: names[e], roles, realRoles: roles, setupMode, can: (p) => perms.has(p) };
}

/**
 * Everyone who may do `permission` (active Users rows plus ADMIN_EMAILS), with their names from Users:
 * e.g. the marketing collaborators who approve each other's content. `names` maps lowercased email → name.
 */
export async function teamWith(permission: Permission): Promise<{ people: { email: string; name: string }[]; names: Record<string, string> }> {
  const { rows, matrix, names } = await loadAccess();
  const emails = new Set<string>();
  for (const r of rows) if (r.active && r.email) emails.add(r.email.toLowerCase());
  const { adminEmails } = await import("./access");
  for (const e of adminEmails()) emails.add(e);
  const people = [...emails]
    .filter((e) => permissionsFor(resolveRoles(e, rows).roles, matrix).has(permission))
    .map((email) => ({ email, name: names[email] ?? email.split("@")[0] }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { people, names };
}
