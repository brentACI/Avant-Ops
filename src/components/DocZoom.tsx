"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const PAGE_W = 820; // .po-doc max width, in CSS pixels
const MIN = 0.2;
const MAX = 2;

/**
 * A fixed-layout document pane (Brent, 2026-12-12: the PO renders oddly on a phone; it should be a
 * static page with simple zoom in and out, zooming out far). The page keeps its printed layout and
 * is scaled to fit the screen; − / + / Fit change the scale. Printing ignores it.
 */
export function DocZoom({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState<number | null>(null);
  useEffect(() => {
    const measure = () => {
      const w = ref.current?.parentElement?.clientWidth ?? window.innerWidth;
      setFit(Math.min(1, Math.max(MIN, (w - 8) / PAGE_W)));
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, []);
  const z = zoom ?? fit;
  const step = (f: number) => setZoom(Math.min(MAX, Math.max(MIN, Math.round(z * f * 100) / 100)));
  return (
    <>
      <div className="doc-zoom no-print" role="group" aria-label="Page size">
        <button type="button" aria-label="Zoom out" disabled={z <= MIN} onClick={() => step(1 / 1.25)}>−</button>
        <button type="button" className="doc-zoom-fit" onClick={() => setZoom(null)}>{Math.round(z * 100)}%</button>
        <button type="button" aria-label="Zoom in" disabled={z >= MAX} onClick={() => step(1.25)}>+</button>
      </div>
      <div className="doc-pane">
        <div ref={ref} className="doc-pane-inner" style={{ zoom: z }}>
          {children}
        </div>
      </div>
    </>
  );
}
