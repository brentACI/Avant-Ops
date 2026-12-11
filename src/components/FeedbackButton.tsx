"use client";

import { usePathname } from "next/navigation";
import { useActionState, useEffect, useRef, useState } from "react";
import { submitFeedback, type FeedbackState } from "@/app/feedback/actions";
import { PendingButton } from "@/components/PendingButton";

/** The little + in the bottom right corner of every page: log a feature idea or a bug in one step. */
export function FeedbackButton({ canSeeList }: { canSeeList: boolean }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"Feature" | "Bug">("Feature");
  const [state, action] = useActionState<FeedbackState, FormData>(submitFeedback, null);
  const path = usePathname();
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  // When the panel was last opened: only results after that are shown.
  const [openedAt, setOpenedAt] = useState(0);
  const fresh = !!state?.at && state.at > openedAt;

  // After a save: clear the box, show the thanks, then fold away.
  useEffect(() => {
    if (!state?.ok || !fresh) return;
    formRef.current?.reset();
    const t = setTimeout(() => setOpen(false), 1800);
    return () => clearTimeout(t);
  }, [state, fresh]);

  useEffect(() => {
    if (!open) return;
    textRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="fab-wrap no-print">
      {open && (
        <form ref={formRef} action={action} className="fab-panel" aria-label="Add a feature idea or report a bug">
          <div className="fab-kinds" role="radiogroup" aria-label="Type">
            {(["Feature", "Bug"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>
                {k === "Feature" ? "Add feature" : "Report bug"}
              </button>
            ))}
          </div>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="page" value={path} />
          <textarea
            ref={textRef}
            name="text"
            rows={4}
            required
            maxLength={5000}
            placeholder={kind === "Feature" ? "What should the app do?" : "What went wrong, and what did you expect?"}
          />
          <p className="small muted fab-page">Page: {path}</p>
          <div className="fab-foot">
            <PendingButton pendingText="Saving…">Log it</PendingButton>
            {canSeeList && (
              <a href="/feedback" className="small">
                See all
              </a>
            )}
          </div>
          {state && (fresh || !state.ok) && <p className={state.ok ? "ok small" : "fail small"}>{state.message}</p>}
        </form>
      )}
      <button type="button" className="fab" aria-expanded={open} aria-label={open ? "Close" : "Add a feature idea or report a bug"} title="Add feature / report bug" onClick={() => {
          if (!open) setOpenedAt(Date.now());
          setOpen(!open);
        }}>
        <span aria-hidden="true">{open ? "×" : "+"}</span>
      </button>
    </div>
  );
}
