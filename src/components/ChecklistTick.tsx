"use client";

import { useOptimistic, useTransition, type CSSProperties, type ReactNode } from "react";

/**
 * One checklist line. The tick shows at once and the save runs in the background (a save goes to the
 * database and can take a few seconds). Clicking again before it finishes flips it back, as expected.
 */
export function ChecklistTick({
  action,
  id,
  line,
  text,
  done,
  doneNote,
  style,
  children,
}: {
  action: (form: FormData) => Promise<void>;
  id: string;
  line: number;
  text: string;
  done: boolean;
  doneNote?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const [shown, setShown] = useOptimistic(done);
  const [pending, start] = useTransition();
  // Ticked by HQ from its own data ("✓ auto"): shown done, not clickable.
  const auto = done && /^auto\b/.test(doneNote ?? "");
  const toggle = () => {
    if (auto) return;
    const next = !shown;
    start(async () => {
      setShown(next);
      const form = new FormData();
      form.set("id", id);
      form.set("line", String(line));
      form.set("text", text);
      form.set("done", next ? "1" : "0");
      await action(form);
    });
  };
  return (
    <li className={shown ? "done" : ""} style={style} aria-busy={pending || undefined}>
      <button type="button" className="tick" aria-pressed={shown} aria-label={auto ? `${text} (done automatically)` : `${shown ? "Untick" : "Tick"} ${text}`} onClick={toggle} disabled={auto} title={auto ? "Ticked automatically from HQ's data" : undefined}>
        {shown ? "✓" : ""}
      </button>
      <span className="item-text">{children}</span>
      {shown && done && doneNote ? <span className="small muted"> {auto ? "✓ auto" : doneNote}</span> : null}
    </li>
  );
}
