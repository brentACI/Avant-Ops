"use client";

import { useEffect, useState } from "react";
import { undoLastSave, type UndoResult } from "@/app/undo/actions";

/**
 * Ctrl+Z / Cmd+Z outside a text box undoes your last save (Brent, 2026-12-11). Inside a text box the
 * browser's own undo works as usual. Shows the result for a few seconds.
 */
export function UndoListener() {
  const [msg, setMsg] = useState<UndoResult | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      e.preventDefault();
      if (busy) return;
      setBusy(true);
      setMsg({ ok: true, message: "Undoing your last save…" });
      undoLastSave()
        .then(setMsg, (err: unknown) => setMsg({ ok: false, message: err instanceof Error ? err.message : String(err) }))
        .finally(() => setBusy(false));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy]);
  useEffect(() => {
    if (!msg || busy) return;
    const id = setTimeout(() => setMsg(null), 6000);
    return () => clearTimeout(id);
  }, [msg, busy]);
  if (!msg) return null;
  return (
    <div className={`undo-toast ${msg.ok ? "" : "fail"}`} role="status">
      {msg.message}
    </div>
  );
}
