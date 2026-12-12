"use client";

import { useEffect, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { dragBox, toPixels, type Box } from "@/lib/crop";

/** Anything marked with this attribute (the + button and its panel) is left out of the capture. */
export const NO_CAPTURE = "data-no-capture";

/**
 * Draws what's on screen right now (this HQ page only, not the desktop) into a canvas.
 * The library is loaded only when someone presses "Capture screen".
 */
export async function captureViewport(): Promise<{ canvas: HTMLCanvasElement; scale: number }> {
  const { domToCanvas } = await import("modern-screenshot");
  const body = document.body;
  const rect = body.getBoundingClientRect();
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const bg = getComputedStyle(body).backgroundColor;
  const canvas = await domToCanvas(body, {
    width: window.innerWidth,
    height: window.innerHeight,
    scale,
    backgroundColor: bg && bg !== "rgba(0, 0, 0, 0)" ? bg : getComputedStyle(document.documentElement).backgroundColor || "#fff",
    // Shift the page up by the scroll, so the capture matches what's on screen. A margin (not a
    // transform) keeps fixed menus and sticky bars pinned to the screen like they really are.
    style: { marginTop: `${rect.top}px`, marginLeft: `${rect.left}px` },
    filter: (el) => !(el instanceof Element && el.hasAttribute(NO_CAPTURE)),
    features: { restoreScrollPosition: true },
    timeout: 15000,
  });
  return { canvas, scale };
}

/** Cuts `box` (CSS pixels) out of the capture and returns it as a PNG file. */
export function cropToFile(canvas: HTMLCanvasElement, scale: number, box: Box): Promise<File> {
  const px = toPixels(box, scale);
  const out = document.createElement("canvas");
  out.width = px.w;
  out.height = px.h;
  out.getContext("2d")?.drawImage(canvas, px.x, px.y, px.w, px.h, 0, 0, px.w, px.h);
  return new Promise((resolve, reject) =>
    out.toBlob((blob) => (blob ? resolve(new File([blob], `capture-${Date.now()}.png`, { type: "image/png" })) : reject(new Error("Couldn't make the image."))), "image/png"),
  );
}

/**
 * Full-screen overlay over a frozen picture of the page: drag a box over the part that's wrong.
 * A plain click attaches the whole screen. Esc cancels.
 */
export function CropOverlay({ canvas, scale, onDone, onCancel }: { canvas: HTMLCanvasElement; scale: number; onDone: (file: File) => void; onCancel: () => void }) {
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [end, setEnd] = useState<{ x: number; y: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [img] = useState(() => canvas.toDataURL("image/png"));
  const w = canvas.width / scale;
  const h = canvas.height / scale;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onCancel();
    };
    // Capture phase, so Esc closes only the overlay and not the + panel behind it.
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  const at = (e: PointerEvent) => ({ x: e.clientX, y: e.clientY });
  const finish = async (b: { x: number; y: number }) => {
    if (!start || saving) return;
    setSaving(true);
    try {
      onDone(await cropToFile(canvas, scale, dragBox(start, b, w, h)));
    } catch {
      onCancel();
    }
  };
  const box = start && end ? dragBox(start, end, w, h) : null;
  const showBox = box && !(box.x === 0 && box.y === 0 && box.w === w && box.h === h);

  return createPortal(
    <div
      className="capture-overlay no-print"
      {...{ [NO_CAPTURE]: "" }}
      role="dialog"
      aria-label="Drag a box over the part of the screen to attach"
      style={{ backgroundImage: `url(${img})`, backgroundSize: `${w}px ${h}px` }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        setStart(at(e));
        setEnd(at(e));
      }}
      onPointerMove={(e) => start && !saving && setEnd(at(e))}
      onPointerUp={(e) => finish(at(e))}
    >
      {!start && <div className="capture-hint">Drag a box over the part that&apos;s wrong. Click once for the whole screen. Esc cancels.</div>}
      <div className="capture-dim" />
      {showBox && (
        <div
          className="capture-box"
          style={{ left: box.x, top: box.y, width: box.w, height: box.h, backgroundImage: `url(${img})`, backgroundSize: `${w}px ${h}px`, backgroundPosition: `${-box.x}px ${-box.y}px` }}
        />
      )}
      <button type="button" className="capture-cancel" onPointerDown={(e) => e.stopPropagation()} onClick={onCancel}>
        Cancel
      </button>
    </div>,
    document.body,
  );
}
