import { Suspense } from "react";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { adminEmails, AREAS, buildMatrix, parseRoles } from "@/lib/access";
import { changeLog, ROLES, roleAccess, users } from "@/schema/db";
import { SheetError } from "@/components/SheetError";
import { AccessMatrixForm, UserForm } from "@/components/UsersForms";
import { startViewAsAction } from "./actions";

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
  let rows, access, log;
  try {
    const db = getDb();
    [rows, access, log] = await Promise.all([db.readTableIfExists(users), db.readTableIfExists(roleAccess), db.readTableIfExists(changeLog)]);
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
      <p className="muted">
        <strong>Roles also decide notifications.</strong> Role-based emails (like the Marketing week reminder) and checklists assigned to a
        role go to everyone who holds that role. Admins can see everything, but they only get a role&apos;s emails if they hold that role
        too, so add yourself to every role whose notifications you want.
      </p>

      <form action={startViewAsAction} className="viewas-pick">
        <label htmlFor="viewAs">
          <strong>View as</strong> <span className="muted small">See the app the way a person or role sees it. A glowing frame shows while you do; Exit is at the bottom.</span>
        </label>
        <div>
          <select id="viewAs" name="viewAs" required defaultValue="">
            <option value="" disabled>Choose a person or role…</option>
            <optgroup label="People">
              {rows
                .filter((r) => r.values.email && String(r.values.email).toLowerCase() !== me.email)
                .map((r) => (
                  <option key={r.rowNumber} value={`user:${String(r.values.email).toLowerCase()}`}>
                    {String(r.values.name || r.values.email)}
                    {r.values.active === "No" ? " (inactive)" : ""}
                  </option>
                ))}
            </optgroup>
            <optgroup label="Roles">
              {others.map((r) => (
                <option key={r} value={`role:${r}`}>{r}</option>
              ))}
            </optgroup>
          </select>
          <button type="submit" className="button secondary">View as</button>
        </div>
      </form>

      <h2>People</h2>
      <div className="user-list">
        {rows.map((r) => (
          <UserForm
            key={r.rowNumber}
            roles={ROLES}
            user={{ email: String(r.values.email ?? ""), name: String(r.values.name ?? ""), title: String(r.values.title ?? ""), roles: parseRoles(r.values.roles), active: r.values.active !== "No" }}
          />
        ))}
        <h3>Add a person</h3>
        <UserForm roles={ROLES} />
      </div>

      <h2>What each role can do</h2>
      <p className="muted small">None hides the area. View shows it read-only. Edit allows changes. Admins always have full access.</p>
      <AccessMatrixForm roles={others} areas={AREAS.map((a) => ({ id: a.id, title: a.title, help: a.help, levels: a.levels }))} matrix={matrix} />

      <PermissionsLog rows={log.map((r) => r.values)} />
    </>
  );
}

const AREA_TITLES: Record<string, string> = Object.fromEntries(AREAS.map((a) => [a.id, a.title]));

/** Every change to people and role access, newest first (from the Change Log). */
function PermissionsLog({ rows }: { rows: Record<string, unknown>[] }) {
  const entries = rows.filter((r) => r.table === users.name || r.table === roleAccess.name).reverse().slice(0, 300);
  const what = (r: Record<string, unknown>) => {
    const rec = String(r.recordId ?? "");
    if (r.table === roleAccess.name) {
      const [role, area] = rec.split(" / ");
      return `${role}: ${AREA_TITLES[area] ?? area}`;
    }
    return rec;
  };
  const field = (r: Record<string, unknown>) =>
    r.table === roleAccess.name ? "Access" : ({ email: "Added", name: "Name", roles: "Roles", active: "Active" } as Record<string, string>)[String(r.field)] ?? String(r.field);
  return (
    <>
      <h2>Permissions change log</h2>
      <p className="muted small">Who changed people or role access, and when (Pacific time). Newest first; the full history is in the Change Log tab.</p>
      {entries.length === 0 ? (
        <p className="muted">No changes yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="grid">
            <thead><tr><th>When</th><th>Changed by</th><th>Person or role</th><th>What</th><th>From</th><th>To</th></tr></thead>
            <tbody>
              {entries.map((r, i) => (
                <tr key={i}>
                  <td className="num">{fmtWhen(r.timestamp)}</td>
                  <td>{String(r.user ?? "")}</td>
                  <td>{what(r)}</td>
                  <td>{field(r)}</td>
                  <td>{String(r.oldValue ?? "")}</td>
                  <td>{String(r.newValue ?? "")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function fmtWhen(v: unknown): string {
  const d = new Date(String(v ?? ""));
  if (Number.isNaN(d.getTime())) return String(v ?? "");
  return d.toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
