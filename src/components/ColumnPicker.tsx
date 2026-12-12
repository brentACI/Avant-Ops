"use client";

import { useRef, useState, useTransition } from "react";

/**
 * The Products "Columns" picker. Saving (or resetting) closes the panel once the server has the new
 * view, so it's clear the click worked (Brent, 2026-12-11).
 */
export function ColumnPicker({ all, labels, chosen, save }: { all: readonly string[]; labels: Record<string, string>; chosen: string[]; save: (form: FormData) => Promise<void> }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"save" | "reset" | null>(null);
  const [error, setError] = useState("");
  const submit = (fd: FormData, which: "save" | "reset") => {
    setBusy(which);
    setError("");
    if (which === "reset") fd.set("reset", "1");
    start(async () => {
      try {
        await save(fd);
        if (ref.current) ref.current.open = false;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Couldn't save the view. Try again.");
      } finally {
        setBusy(null);
      }
    });
  };
  return (
    <details className="col-picker" ref={ref} data-popover="">
      <summary className="button secondary">Columns ({chosen.length})</summary>
      <form action={(fd) => submit(fd, "save")} className="col-picker-panel" key={chosen.join(",")}>
        <p className="muted small">Pick what the table shows. Saved for you on every device.</p>
        <div className="col-picker-grid">
          {all.map((k) => (
            <label key={k}><input type="checkbox" name="col" value={k} defaultChecked={chosen.includes(k)} /> {labels[k]}</label>
          ))}
        </div>
        <div className="row-actions">
          <button type="submit" disabled={pending}>{busy === "save" ? "Saving…" : "Save view"}</button>
          <button type="submit" className="secondary" disabled={pending} formAction={(fd) => submit(fd, "reset")}>{busy === "reset" ? "Resetting…" : "Reset to default"}</button>
          {error && <span className="fail" role="status">{error}</span>}
        </div>
      </form>
    </details>
  );
}
