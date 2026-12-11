"use client";

import Link from "next/link";
import { useActionState } from "react";
import { saveSettingsAction, type ActionResult } from "@/app/products/actions";

interface Def {
  key: string;
  label: string;
  multiline: boolean;
}
interface Group {
  id: string;
  title: string;
  text: string;
  defs: Def[];
}

function rows(key: string): number {
  if (key === "po.requirements") return 12;
  if (key.startsWith("warehouse.") || key === "company.billTo") return 7;
  return 3;
}

export function SettingsForm({
  groups,
  values,
  pages = [],
}: {
  groups: Group[];
  values: Record<string, string>;
  /** Related pages shown with the category buttons (Scheduled jobs, Users & access). */
  pages?: { href: string; title: string }[];
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(saveSettingsAction, null);
  return (
    <form action={action} key={JSON.stringify(values)}>
      <nav className="settings-toc">
        {groups.map((g) => (
          <a key={g.id} href={`#${g.id}`}>{g.title}</a>
        ))}
        {pages.map((p) => (
          <Link key={p.href} href={p.href} className="toc-page">{p.title} →</Link>
        ))}
      </nav>
      {groups.map((g) => (
        <fieldset key={g.id} id={g.id} className="card settings-group">
          <legend>{g.title}</legend>
          <p className="muted small">{g.text}</p>
          <div className="fields">
            {g.defs.map((d) => (
              <label key={d.key} className={d.multiline ? "wide" : undefined}>
                {d.label}
                {d.multiline ? (
                  <textarea name={`f_${d.key}`} rows={rows(d.key)} defaultValue={values[d.key]} />
                ) : (
                  <input name={`f_${d.key}`} defaultValue={values[d.key]} />
                )}
                <input type="hidden" name={`o_${d.key}`} value={values[d.key]} />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="line-actions sticky-save">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save settings"}</button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
    </form>
  );
}
