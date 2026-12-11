/**
 * Who can see a Team Note (Brent, 2026-12-11: notes are locked to their role). A note with an
 * Assigned Role is visible to people with that role, and to Admins; a blank role means everyone
 * with Team Notes access. Old role names count as today's merged role.
 */
import { canonicalRole, type Role } from "@/schema/db";
import type { CellValue } from "@/schema/types";

export function canSeeNote(user: { roles: readonly Role[]; setupMode?: boolean }, values: Record<string, CellValue>): boolean {
  if (user.setupMode || user.roles.includes("Admin")) return true;
  const raw = values.assignedRole;
  if (raw === null || raw === undefined || String(raw).trim() === "") return true;
  const role = canonicalRole(raw) ?? String(raw);
  return (user.roles as readonly string[]).includes(role);
}
