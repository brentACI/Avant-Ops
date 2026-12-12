"use client";

import { useState } from "react";
import { joinVendors, splitVendors } from "@/lib/subvendors";

/**
 * Pick several names from a list (e.g. subvendors from the vendors list). The choice is sent as one
 * comma-separated value, which is how the sheet cell stores it. Names already in the cell that aren't
 * in the list are kept and shown, so nothing is lost on save.
 */
export function MultiPick({ name, value, choices, disabled }: { name: string; value: string; choices: string[]; disabled?: boolean }) {
  const [picked, setPicked] = useState(() => splitVendors(value));
  const all = [...choices, ...picked.filter((p) => !choices.includes(p))];
  // Untouched picks send the cell back exactly as it was, so saving doesn't log a change.
  const out = joinVendors(picked) === joinVendors(splitVendors(value)) ? value : joinVendors(picked);
  const toggle = (c: string) => setPicked((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : [...cur, c]));
  // Collapsed: only the picked ones, so a long vendor list doesn't take over the form.
  const [open, setOpen] = useState(false);
  const shown = open ? all : all.filter((c) => picked.includes(c));
  return (
    <span className={`multi-pick${picked.length ? "" : " is-empty"}`}>
      <input type="hidden" name={name} value={out} />
      {all.length === 0 && <span className="muted small">No vendors yet.</span>}
      {!open && !picked.length && all.length > 0 && <span className="muted small">None</span>}
      {shown.map((c) => (
        <button
          key={c}
          type="button"
          className={picked.includes(c) ? "chip on" : "chip"}
          aria-pressed={picked.includes(c)}
          onClick={() => toggle(c)}
          disabled={disabled}
        >
          {picked.includes(c) ? "✓ " : ""}{c}
        </button>
      ))}
      {all.length > picked.length && !disabled && (
        <button
          type="button"
          className={open ? "chip more open" : "chip more"}
          aria-expanded={open}
          aria-label={open ? "Done picking: show picked only" : `Pick from ${all.length - picked.length} more`}
          title={open ? "Show picked only" : `Pick from ${all.length - picked.length} more`}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "Done ▴" : "+"}
        </button>
      )}
    </span>
  );
}
