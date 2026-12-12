"use client";

import { useEffect, useState } from "react";

const LEVELS = [1, 0.85, 0.7, 0.55, 0.45, 0.35, 0.25];
const KEY = "hq.tableZoom";

/**
 * Phones: zoom big tables far out to pan around them (Brent, 2026-12-12: "let me zoom out quite far").
 * Pinch-zoom on a phone stops at the page width, so pages with a table get a small − / + control that
 * shrinks every table (kept on this device). Hidden on computers, which have browser zoom.
 */
export function TableZoom() {
  const [level, setLevel] = useState(0);
  const [hasTable, setHasTable] = useState(false);
  useEffect(() => {
    const saved = Number(localStorage.getItem(KEY));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reads this device's saved choice once
    if (saved > 0 && saved < LEVELS.length) setLevel(saved);
    const look = () => setHasTable(!!document.querySelector(".content .table-wrap, .content table.grid"));
    look();
    const t = setInterval(look, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    document.documentElement.style.setProperty("--table-zoom", String(LEVELS[level]));
    localStorage.setItem(KEY, String(level));
  }, [level]);
  if (!hasTable) return null;
  return (
    <div className="table-zoom no-print" role="group" aria-label="Table size">
      <button type="button" aria-label="Smaller tables" disabled={level >= LEVELS.length - 1} onClick={() => setLevel((l) => Math.min(LEVELS.length - 1, l + 1))}>−</button>
      <span>{Math.round(LEVELS[level] * 100)}%</span>
      <button type="button" aria-label="Bigger tables" disabled={level === 0} onClick={() => setLevel((l) => Math.max(0, l - 1))}>+</button>
    </div>
  );
}
