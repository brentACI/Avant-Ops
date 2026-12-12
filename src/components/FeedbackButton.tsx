"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent } from "react";
import { CropOverlay, NO_CAPTURE, captureViewport, cropToFile } from "@/components/ScreenCapture";

/** Same cap as the server (MAX_SHOTS in lib/feedback). */
const MAX_SHOTS = 6;
/** Phone screenshots over this are shrunk before upload, so a few of them never hit an upload limit. */
const SHRINK_OVER = 1_500_000;
const MAX_SIDE = 2000;

type Result = { ok: boolean; message: string };

/** A big phone screenshot, redrawn as a JPEG no wider or taller than MAX_SIDE. The original if anything fails. */
async function shrink(file: File): Promise<File> {
  if (file.size <= SHRINK_OVER || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * k);
    canvas.height = Math.round(img.height * k);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** Posts the form, trying once more if the connection drops. Never throws. */
async function send(form: FormData): Promise<Result> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch("/api/feedback", { method: "POST", body: form, credentials: "same-origin" });
      const body = (await r.json().catch(() => null)) as Result | null;
      if (body && typeof body.message === "string") return body;
      if (r.status >= 500 && attempt === 0) continue;
      return { ok: false, message: `HQ answered with an error (${r.status}). Your text is kept: try again in a moment.` };
    } catch {
      if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
    }
  }
  return { ok: false, message: "Couldn't reach HQ (connection or sign-in). Your text is kept: reload the page if this keeps happening." };
}

/**
 * The + in the bottom right corner of every page: log an idea or a bug in one step. One box for both;
 * the type is read from the words. The panel stays mounted while closed, so a half-written note and
 * its screenshots survive an accidental close.
 */
export function FeedbackButton({ canSeeList }: { canSeeList: boolean }) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [toast, setToast] = useState("");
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
      const shot = await captureViewport();
      // Phones attach the whole screen straight away; computers drag a box (Brent, 2026-12-12).
      if (window.matchMedia("(pointer: coarse)").matches) {
        addShots([await cropToFile(shot.canvas, shot.scale, { x: 0, y: 0, w: shot.canvas.width / shot.scale, h: shot.canvas.height / shot.scale })]);
      } else {
        setCapture(shot);
      }
    } catch (e) {
      setCaptureError(`Couldn't capture the screen: ${e instanceof Error ? e.message : String(e)}. Paste or add a screenshot instead.`);
    } finally {
      setCapturing(false);
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (saving) return;
    const el = e.currentTarget;
    setSaving(true);
    setResult(null);
    const data = new FormData();
    data.set("text", String(new FormData(el).get("text") ?? ""));
    data.set("page", path);
    for (const f of await Promise.all([...(shotsRef.current?.files ?? [])].map(shrink))) data.append("shots", f);
    const r = await send(data);
    setSaving(false);
    if (!r.ok) {
      setResult(r);
      return;
    }
    // Saved: clear the box and get out of the way quickly; people logging bugs usually log several.
    el.reset();
    setShotCount(0);
    setOpen(false);
    setToast(r.message);
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (!open) return;
    // Computers get the cursor in the box. Phones don't: focusing pops the keyboard and scrolls the
    // page, which loses the spot you wanted to capture (Brent, 2026-12-12).
    if (!window.matchMedia("(pointer: coarse)").matches) textRef.current?.focus({ preventScroll: true });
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
            textRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {/* Tapping anywhere outside the panel closes it, and that tap never reaches the page underneath. */}
      {open && !capture && (
        <div
          className="fab-backdrop"
          aria-hidden="true"
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          }}
        />
      )}
      <form ref={formRef} onSubmit={onSubmit} className="fab-panel" aria-label="Add a feature or report a bug" hidden={!open}>
        <div className="fab-head">
          <strong>Add feature or report bug</strong>
          <button type="button" className="fab-close" aria-label="Close" title="Close (your text is kept)" onClick={() => setOpen(false)}>
            ×
          </button>
        </div>
        <textarea
          ref={textRef}
          name="text"
          rows={4}
          required
          maxLength={5000}
          placeholder="What should the app do, or what went wrong? Paste a screenshot here too."
          onPaste={onPaste}
        />
        <div className="fab-shots small">
          <label>
            <span>{shotCount ? `${shotCount} screenshot${shotCount === 1 ? "" : "s"} attached` : "Add screenshots"}</span>
            <input ref={shotsRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple onChange={(e) => setShotCount(e.currentTarget.files?.length ?? 0)} />
          </label>
          <button type="button" className="secondary fab-capture" disabled={capturing || shotCount >= MAX_SHOTS} onClick={startCapture}>
            {capturing ? "Capturing…" : "Capture screen"}
          </button>
          {captureError && <span className="fail">{captureError}</span>}
        </div>
        <div className="fab-foot">
          <button type="submit" disabled={saving} aria-busy={saving}>
            {saving ? "Saving…" : "Log it"}
          </button>
          {canSeeList && (
            <a href="/feedback" className="small">
              See all
            </a>
          )}
        </div>
        {result && !result.ok && <p className="fail small">{result.message}</p>}
      </form>
      {toast && (
        <p className="fab-toast small" role="status">
          ✓ {toast}
        </p>
      )}
      {!open && (
        <button
          type="button"
          className="fab"
          aria-label="Add a feature or report a bug"
          title="Add feature or report bug"
          onClick={() => {
            setCaptureError("");
            setResult(null);
            setOpen(true);
          }}
        >
          <span aria-hidden="true">+</span>
        </button>
      )}
    </div>
  );
}
