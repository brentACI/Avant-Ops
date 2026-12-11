"use client";

import { useActionState } from "react";
import { saveSettingsAction, type ActionResult } from "@/app/products/actions";

export function SettingsForm({ defs, values }: { defs: { key: string; label: string; multiline: boolean }[]; values: Record<string, string> }) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(saveSettingsAction, null);
  return (
    <form action={action} className="card" key={JSON.stringify(values)}>
      <div className="fields">
        {defs.map((d) => (
          <label key={d.key} className="wide">
            {d.label}
            {d.multiline ? (
              <textarea name={`f_${d.key}`} rows={d.key === "po.requirements" ? 18 : d.key.startsWith("warehouse.") || d.key === "company.billTo" ? 7 : 3} defaultValue={values[d.key]} />
            ) : (
              <input name={`f_${d.key}`} defaultValue={values[d.key]} />
            )}
            <input type="hidden" name={`o_${d.key}`} value={values[d.key]} />
          </label>
        ))}
      </div>
      <div className="line-actions">
        <button type="submit" disabled={pending}>{pending ? "Saving…" : "Save settings"}</button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
    </form>
  );
}
