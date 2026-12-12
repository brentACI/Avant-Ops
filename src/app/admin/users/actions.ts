"use server";

import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/sheets";
import { getAppUser, getCurrentUser } from "@/lib/user";
import { allowedDomain } from "@/lib/config";
import { createRecords, saveRecord } from "@/lib/records";
import { logChanges } from "@/lib/changelog";
import { AREAS, ACCESS_LEVELS, buildMatrix, VIEW_AS_COOKIE, type AccessLevel } from "@/lib/access";
import { todayIso } from "@/lib/forms";
import { ROLES, roleAccess, users, type Role } from "@/schema/db";

export interface UsersResult {
  ok: boolean;
  message: string;
}

const NO = { ok: false, message: "Only admins can manage users and access." };
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Adds a person, or updates their name, roles and active flag. */
export async function saveUserAction(_prev: UsersResult | null, form: FormData): Promise<UsersResult> {
  const me = await getCurrentUser("users");
  if (!me) return NO;
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email) || !email.endsWith(`@${allowedDomain()}`)) {
    return { ok: false, message: `Use an @${allowedDomain()} email address.` };
  }
  const roles = ROLES.filter((r) => form.getAll("role").includes(r));
  const active = form.get("active") === "No" ? "No" : "Yes";
  const name = String(form.get("name") ?? "").trim() || null;
  const title = String(form.get("title") ?? "").trim() || null;
  // The first row switches roles on for everyone, so it has to be the person adding it, as Admin.
  if (me.setupMode && !(email === me.email && roles.includes("Admin") && active === "Yes")) {
    return { ok: false, message: "Add yourself as Admin first: the first person on this list switches roles on, and everyone else loses access until they're added." };
  }
  if (email === me.email && (active === "No" || !roles.includes("Admin")) && !me.setupMode) {
    return { ok: false, message: "You can't remove your own admin access. Ask another admin." };
  }
  try {
    const db = getDb();
    await db.ensureTables([users]);
    const rows = await db.readTable(users);
    const existing = rows.find((r) => String(r.values.email ?? "").toLowerCase() === email);
    const values = { name, title, roles: roles.join(", "), active };
    if (existing) {
      const changes = Object.fromEntries(Object.entries(values).filter(([k, v]) => String(existing.values[k] ?? "") !== String(v ?? "")));
      if (!Object.keys(changes).length) return { ok: true, message: "No changes." };
      const warning = await saveRecord(db, me.email, users, existing, changes, Object.fromEntries(Object.keys(changes).map((k) => [k, existing.values[k] ?? null])));
      refresh();
      return warning ? { ok: false, message: warning } : { ok: true, message: `Updated ${email}.` };
    }
    await createRecords(db, me.email, users, [{ email, ...values, addedBy: me.email, addedAt: todayIso() }]);
    refresh();
    return {
      ok: true,
      message: `Added ${email}${roles.length ? ` as ${roles.join(", ")}` : " (no roles yet)"}.${me.setupMode && roles.includes("Admin") ? " Roles are now switched on." : ""}`,
    };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** Saves the role × area access grid. Only cells that changed are written; each change is logged. */
export async function saveAccessAction(_prev: UsersResult | null, form: FormData): Promise<UsersResult> {
  const me = await getCurrentUser("users");
  if (!me) return NO;
  try {
    const db = getDb();
    await db.ensureTables([roleAccess]);
    const rows = await db.readTable(roleAccess);
    const current = buildMatrix(rows.map((r) => r.values));
    const toAppend: Record<string, string>[] = [];
    let changed = 0;
    for (const role of ROLES) {
      if (role === "Admin") continue;
      for (const area of AREAS) {
        const raw = String(form.get(`a_${role}_${area.id}`) ?? "");
        const level = ACCESS_LEVELS.find((l) => l === raw) as AccessLevel | undefined;
        if (!level || !(area.levels as readonly string[]).includes(level) || current[role][area.id] === level) continue;
        changed++;
        const row = rows.find((r) => r.values.role === role && r.values.area === area.id);
        if (row) {
          await saveRecord(db, me.email, roleAccess, row, { access: level });
        } else {
          toAppend.push({ role, area: area.id, access: level });
        }
      }
    }
    if (toAppend.length) {
      await db.appendRows(roleAccess, toAppend);
      for (const r of toAppend) {
        await logChanges(db, me.email, roleAccess, `${r.role} / ${r.area}`, { access: current[r.role as Exclude<Role, "Admin">][r.area as (typeof AREAS)[number]["id"]] }, { access: r.access });
      }
    }
    refresh();
    return { ok: true, message: changed ? `Saved ${changed} access change${changed === 1 ? "" : "s"}.` : "No changes." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}


/** "View as": an admin previews the app as one person or one role (a cookie, 8 hours at most). */
export async function startViewAsAction(form: FormData): Promise<void> {
  const me = await getAppUser();
  if (!me?.realRoles.includes("Admin")) return;
  const target = String(form.get("viewAs") ?? "");
  if (!/^(role|user):.+/.test(target)) return;
  (await cookies()).set(VIEW_AS_COOKIE, target, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 8 * 3600 });
  redirect("/");
}

export async function stopViewAsAction(): Promise<void> {
  (await cookies()).delete(VIEW_AS_COOKIE);
  redirect("/admin/users");
}
