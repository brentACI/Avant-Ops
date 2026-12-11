"use client";

import { useActionState } from "react";
import { saveAccessAction, saveUserAction, type UsersResult } from "@/app/admin/users/actions";

const Status = ({ s }: { s: UsersResult | null }) => (s ? <span className={s.ok ? "ok" : "fail"} role="status">{s.message}</span> : null);

/** One person: roles as checkboxes, active, save. With no email given, it's the "Add a person" form. */
export function UserForm({
  roles,
  user,
}: {
  roles: readonly string[];
  user?: { email: string; name: string; title?: string; roles: string[]; active: boolean };
}) {
  const [state, action, pending] = useActionState<UsersResult | null, FormData>(saveUserAction, null);
  return (
    <form action={action} className="user-row" key={JSON.stringify(user ?? null)}>
      {user ? (
        <>
          <input type="hidden" name="email" value={user.email} />
          <strong className="user-email">{user.email}</strong>
        </>
      ) : (
        <input name="email" type="email" placeholder="name@avantclimbing.com" required aria-label="Email" />
      )}
      <input name="name" defaultValue={user?.name ?? ""} placeholder="Name" aria-label="Name" />
      <input name="title" defaultValue={user?.title ?? ""} placeholder="Title (for reply signatures)" aria-label="Title" />
      <span className="user-roles">
        {roles.map((r) => (
          <label key={r}>
            <input type="checkbox" name="role" value={r} defaultChecked={user?.roles.includes(r)} /> {r}
          </label>
        ))}
      </span>
      <select name="active" defaultValue={user && !user.active ? "No" : "Yes"} aria-label="Active">
        <option value="Yes">Active</option>
        <option value="No">Deactivated</option>
      </select>
      <button type="submit" className={user ? "secondary" : undefined} disabled={pending}>{pending ? "Saving…" : user ? "Save" : "Add person"}</button>
      <Status s={state} />
    </form>
  );
}

export interface MatrixArea {
  id: string;
  title: string;
  help: string;
  levels: readonly string[];
}

/** Areas down the side, roles across the top, None / View / Edit in each cell. */
export function AccessMatrixForm({
  roles,
  areas,
  matrix,
}: {
  roles: readonly string[];
  areas: MatrixArea[];
  matrix: Record<string, Record<string, string>>;
}) {
  const [state, action, pending] = useActionState<UsersResult | null, FormData>(saveAccessAction, null);
  return (
    <form action={action} key={JSON.stringify(matrix)}>
      <div className="table-wrap">
        <table className="grid access-matrix">
          <thead>
            <tr>
              <th>Area</th>
              <th>Admin</th>
              {roles.map((r) => <th key={r}>{r}</th>)}
            </tr>
          </thead>
          <tbody>
            {areas.map((a) => (
              <tr key={a.id}>
                <td>
                  <strong>{a.title}</strong>
                  <div className="muted small">{a.help}</div>
                </td>
                <td className="muted">Edit</td>
                {roles.map((r) => (
                  <td key={r}>
                    <select name={`a_${r}_${a.id}`} defaultValue={matrix[r][a.id]} aria-label={`${r}: ${a.title}`} className={`lvl lvl-${matrix[r][a.id].toLowerCase()}`}>
                      {a.levels.map((l) => <option key={l}>{l}</option>)}
                    </select>
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <td><strong>Settings, Users &amp; access, Import</strong><div className="muted small">Admins only: company and app settings, adding people, this grid, the one-time import</div></td>
              <td className="muted">Edit</td>
              {roles.map((r) => <td key={r} className="muted">None</td>)}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="line-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save access"}</button>
        <Status s={state} />
      </div>
    </form>
  );
}
