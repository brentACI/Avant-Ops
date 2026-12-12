"use client";

import { usePathname } from "next/navigation";
import { useActionState, useEffect, useRef, useState, type ClipboardEvent } from "react";
import { submitFeedback, type FeedbackState } from "@/app/feedback/actions";
import { PendingButton } from "@/components/PendingButton";
import { CropOverlay, NO_CAPTURE, captureViewport } from "@/components/ScreenCapture";

/** Same cap as the server (MAX_SHOTS in lib/feedback). */
const MAX_SHOTS = 6;

/** The little + in the bottom right corner of every page: log a feature idea or a bug in one step. */
export function FeedbackButton({ canSeeList }: { canSeeList: boolean }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"Feature" | "Bug">("Feature");
  const [state, action] = useActionState<FeedbackState, FormData>(submitFeedback, null);
  const path = usePathname();
  const formRef = useRef<HTMLFormElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const shotsRef = useRef<HTMLInputElement>(null);
  const [shotCount, setShotCount] = useState(0);

  // Adds images to the form's file input, after any already picked.
  const addShots = (imgs: File[]) => {
    const input = shotsRef.current;
    if (!imgs.length || !input) return;
    const dt = new DataTransfer();
    [...(input.files ?? [])].forEach((f) => dt.items.add(f));
    imgs.forEach((f) => dt.items.add(f));
    input.files = dt.files;
    setShotCount(dt.files.length);
  };
  // Pasting a screenshot into the box (Cmd+V after Cmd+Shift+Ctrl+4) adds it to the files.
  const onPaste = (e: ClipboardEvent) => {
    const imgs = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (!imgs.length) return;
    e.preventDefault();
    addShots(imgs.map((f, n) => new File([f], f.name && f.name !== "image.png" ? f.name : `pasted-${Date.now()}-${n + 1}.png`, { type: f.type })));
  };
  // "Capture screen": freeze a picture of this page, then drag a box over the part that's wrong.
  const [capture, setCapture] = useState<{ canvas: HTMLCanvasElement; scale: number } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState("");
  const startCapture = async () => {
    setCaptureError("");
    setCapturing(true);
    try {
      setCapture(await captureViewport());
    } catch (e) {
      setCaptureError(`Couldn't capture the screen: ${e instanceof Error ? e.message : String(e)}. Paste or add a screenshot instead.`);
    } finally {
      setCapturing(false);
    }
  };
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
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setOpen(false);
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="fab-wrap no-print" {...{ [NO_CAPTURE]: "" }}>
      {capture && (
        <CropOverlay
          canvas={capture.canvas}
          scale={capture.scale}
          onCancel={() => setCapture(null)}
          onDone={(file) => {
            setCapture(null);
            addShots([file]);
            textRef.current?.focus();
          }}
        />
      )}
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
            placeholder={kind === "Feature" ? "What should the app do?" : "What went wrong, and what did you expect? Paste a screenshot here too."}
            onPaste={onPaste}
          />
          <div className="fab-shots small">
            <label>
              <span>{shotCount ? `${shotCount} screenshot${shotCount === 1 ? "" : "s"} attached` : "Add screenshots"}</span>
              <input ref={shotsRef} type="file" name="shots" accept="image/png,image/jpeg,image/gif,image/webp" multiple onChange={(e) => setShotCount(e.currentTarget.files?.length ?? 0)} />
            </label>
            <button type="button" className="secondary fab-capture" disabled={capturing || shotCount >= MAX_SHOTS} onClick={startCapture}>
              {capturing ? "Capturing…" : "Capture screen"}
            </button>
            {captureError && <span className="fail">{captureError}</span>}
          </div>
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
          if (!open) {
            setOpenedAt(Date.now());
            setShotCount(0);
            setCaptureError("");
          }
          setOpen(!open);
        }}>
        <span aria-hidden="true">{open ? "×" : "+"}</span>
      </button>
    </div>
  );
}
