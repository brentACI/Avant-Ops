import { Suspense } from "react";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { adminEmails, AREAS, buildMatrix, parseRoles } from "@/lib/access";
import { ROLES, roleAccess, users } from "@/schema/db";
import { SheetError } from "@/components/SheetError";
import { AccessMatrixForm, UserForm } from "@/components/UsersForms";

export const metadata: Metadata = { title: "Users & access" };

export default function UsersPage() {
  return (
    <section>
      <h1>Users &amp; access</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Users />
      </Suspense>
    </section>
  );
}

async function Users() {
  const me = await getCurrentUser("users");
  if (!me) return <p className="error">Only admins can manage users and access.</p>;
  let rows, access;
  try {
    const db = getDb();
    [rows, access] = await Promise.all([db.readTableIfExists(users), db.readTableIfExists(roleAccess)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const matrix = buildMatrix(access.map((r) => r.values));
  const others = ROLES.filter((r) => r !== "Admin");
  const envAdmins = adminEmails();
  return (
    <>
      {me.setupMode && (
        <p className="notice">
          <strong>Roles aren&apos;t switched on yet.</strong> Until someone is added as an Admin, everyone with an Avant account can
          do everything (as before). Add yourself as Admin first, then add your team.
        </p>
      )}
      <p className="muted">
        Anyone with an @avantclimbing.com Google account can reach the sign-in, but only the people below get in, with what their
        roles allow. A person with several roles gets the most access any of them gives. Every change is logged in the Change Log.
        {envAdmins.length > 0 && <> Always admins (set on the server): {envAdmins.join(", ")}.</>}
      </p>

      <h2>People</h2>
      <div className="user-list">
        {rows.map((r) => (
          <UserForm
            key={r.rowNumber}
            roles={ROLES}
            user={{ email: String(r.values.email ?? ""), name: String(r.values.name ?? ""), roles: parseRoles(r.values.roles), active: r.values.active !== "No" }}
          />
        ))}
        <h3>Add a person</h3>
        <UserForm roles={ROLES} />
      </div>

      <h2>What each role can do</h2>
      <p className="muted small">None hides the area. View shows it read-only. Edit allows changes. Admins always have full access.</p>
      <AccessMatrixForm roles={others} areas={AREAS.map((a) => ({ id: a.id, title: a.title, help: a.help, levels: a.levels }))} matrix={matrix} />
    </>
  );
}
