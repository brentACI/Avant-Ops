"use client";

import type { EditableTableKey } from "@/lib/editable";
import { useActionState } from "react";
import { createRecordAction, saveRecordAction, type ActionResult } from "@/app/products/actions";
import type { CellValue } from "@/schema/types";
import { MultiPick } from "./MultiPick";

export interface FieldDef {
  key: string;
  label: string;
  type: "string" | "number" | "date" | "enum";
  options?: readonly string[];
  wide?: boolean;
  multiline?: boolean;
  required?: boolean;
  /** A pick list for a text field that must name an existing record (e.g. a vendor). */
  suggestions?: string[];
  /** Text shown for a suggestion in the dropdown (e.g. "1026-BLK · Clip Brush - Black"); the value stays the key. */
  suggestionLabels?: Record<string, string>;
  /** Pick any number of these (stored comma-separated in one cell). */
  choices?: string[];
}

function str(v: CellValue | undefined): string {
  return v === null || v === undefined ? "" : String(v);
}

/**
 * Edit or create form for one product or vendor. In edit mode only changed
 * fields are sent, with the values shown at load time for the conflict check.
 */

/** What a blank optional list choice means, where "None" would mislead. */
const BLANK_LABEL: Record<string, string> = { assignedRole: "All", repeats: "Never" };

export function RecordForm({
  mode,
  table,
  id,
  rowNumber,
  fields,
  values,
  readOnly,
  highlightEmpty,
}: {
  mode: "edit" | "create";
  table: EditableTableKey;
  id?: string;
  rowNumber?: number;
  fields: FieldDef[];
  values: Record<string, CellValue>;
  /** Show the values without letting this person save (their role can't edit this table). */
  readOnly?: boolean;
  /** Yellow background on every field that's still blank (product page). */
  highlightEmpty?: boolean;
}) {
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(
    mode === "edit" ? saveRecordAction : createRecordAction,
    null,
  );
  return (
    <form action={action} className="card" key={JSON.stringify(values)}>
      <input type="hidden" name="table" value={table} />
      {mode === "edit" && (
        <>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="rowNumber" value={rowNumber} />
        </>
      )}
      <fieldset className={`fields${highlightEmpty ? " highlight-empty" : ""}`} disabled={readOnly}>
        {fields.map((f) => (
          <label key={f.key} className={f.wide ? "wide" : undefined}>
            {f.label}
            {f.required && mode === "create" ? " *" : ""}
            {f.choices ? (
              <MultiPick name={`f_${f.key}`} value={str(values[f.key])} choices={f.choices} disabled={readOnly} />
            ) : f.type === "enum" ? (
              // Optional lists start with a blank choice: a note with no assigned role is for everyone ("All"),
              // one with no repeat never repeats.
              <select name={`f_${f.key}`} defaultValue={str(values[f.key]) || (f.required ? f.options?.[0] : "")}>
                {!f.required && <option value="">{BLANK_LABEL[f.key] ?? "None"}</option>}
                {f.options?.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : f.suggestions ? (
              <select name={`f_${f.key}`} defaultValue={str(values[f.key])} required={f.required}>
                <option value="">(none)</option>
                {str(values[f.key]) && !f.suggestions.includes(str(values[f.key])) && <option value={str(values[f.key])}>{str(values[f.key])} (not in list)</option>}
                {f.suggestions.map((o) => <option key={o} value={o}>{f.suggestionLabels?.[o] ?? o}</option>)}
              </select>
            ) : f.multiline ? (
              <textarea name={`f_${f.key}`} rows={f.key === "body" ? 16 : 3} defaultValue={str(values[f.key])} placeholder=" " />
            ) : (
              <input
                name={`f_${f.key}`}
                type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
                step={f.type === "number" ? "any" : undefined}
                defaultValue={str(values[f.key])}
                placeholder=" "
              />
            )}
            {mode === "edit" && <input type="hidden" name={`o_${f.key}`} value={str(values[f.key])} />}
          </label>
        ))}
      </fieldset>
      {readOnly ? (
        <p className="muted small">View only: your role can&apos;t edit this.</p>
      ) : (
      <div className="line-actions">
        <button type="submit" disabled={pending}>
          {pending ? "Saving…" : mode === "edit" ? "Save changes" : "Create"}
        </button>
        {state && <span className={state.ok ? "ok" : "fail"} role="status">{state.message}</span>}
      </div>
      )}
    </form>
  );
}
