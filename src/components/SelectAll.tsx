"use client";

import { useEffect, useRef } from "react";

/**
 * Header checkbox that ticks or clears every checkbox named `name` (or starting with `prefix`) in the
 * same form. It also adds shift-click range selection to those checkboxes (click one, shift-click
 * another, and everything between follows), and keeps any `[data-selected-count]` element in the
 * form showing how many are ticked.
 */
export function SelectAll({ name, prefix, label = "Select all" }: { name?: string; prefix?: string; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    const boxes = () =>
      Array.from(form.elements).filter(
        (el): el is HTMLInputElement =>
          el instanceof HTMLInputElement && el.type === "checkbox" && el !== ref.current && !el.disabled &&
          (el.name === name || (prefix !== undefined && el.name.startsWith(prefix))),
      );
    const showCount = () => {
      const n = boxes().filter((b) => b.checked).length;
      form.querySelectorAll<HTMLElement>("[data-selected-count]").forEach((el) => (el.textContent = n ? `${n} selected` : ""));
      form.dataset.selected = String(n);
    };
    let last: HTMLInputElement | null = null;
    const onClick = (e: MouseEvent) => {
      const box = e.target;
      if (!(box instanceof HTMLInputElement)) return;
      const all = boxes();
      const i = all.indexOf(box);
      if (i < 0) return;
      if (e.shiftKey && last && all.includes(last)) {
        const j = all.indexOf(last);
        for (const b of all.slice(Math.min(i, j), Math.max(i, j) + 1)) b.checked = box.checked;
      }
      last = box;
    };
    form.addEventListener("click", onClick);
    form.addEventListener("change", showCount);
    showCount();
    return () => {
      form.removeEventListener("click", onClick);
      form.removeEventListener("change", showCount);
    };
  }, [name, prefix]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      title={`${label} (shift-click rows to select a range)`}
      onChange={(e) => {
        const form = e.currentTarget.form;
        if (!form) return;
        for (const el of Array.from(form.elements)) {
          if (el instanceof HTMLInputElement && el.type === "checkbox" && el !== e.currentTarget && (el.name === name || (prefix !== undefined && el.name.startsWith(prefix))) && !el.disabled) el.checked = e.currentTarget.checked;
        }
      }}
    />
  );
}
