"use client";

/** Header checkbox that ticks or clears every checkbox named `name` (or starting with `prefix`) in the same form. */
export function SelectAll({ name, prefix, label = "Select all" }: { name?: string; prefix?: string; label?: string }) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      title={label}
      onChange={(e) => {
        const form = e.currentTarget.form;
        if (!form) return;
        for (const el of Array.from(form.elements)) {
          if (el instanceof HTMLInputElement && el.type === "checkbox" && (el.name === name || (prefix !== undefined && el.name.startsWith(prefix))) && !el.disabled) el.checked = e.currentTarget.checked;
        }
      }}
    />
  );
}
