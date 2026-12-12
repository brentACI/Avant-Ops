"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Keeps unsaved text (Brent, 2026-12-11: a long product note was lost when "Add note" hit a fresh deploy).
 * Every textarea marked data-draft saves what's typed to this browser as you go. If the page reloads or
 * errors before the save lands, the text comes back next time the same form is open. A draft whose text
 * already shows on the page was saved, so it's dropped. Drafts expire after 7 days.
 */
const PREFIX = "draft:";
const WEEK = 7 * 864e5;

function keyFor(path: string, ta: HTMLTextAreaElement): string {
  const form = ta.form;
  const ids = form
    ? [...form.querySelectorAll<HTMLInputElement>("input[type=hidden]")]
        .filter((i) => i.name && !i.name.startsWith("$"))
        .map((i) => `${i.name}=${i.value}`)
        .join("&")
    : "";
  return `${PREFIX}${path}|${ids}|${ta.name}`;
}

export function DraftKeeper() {
  const path = usePathname();
  useEffect(() => {
    const now = Date.now();
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k?.startsWith(PREFIX)) continue;
      try {
        if (now - JSON.parse(localStorage.getItem(k) ?? "{}").at > WEEK) localStorage.removeItem(k);
      } catch {
        localStorage.removeItem(k);
      }
    }
    const seen = new WeakSet<HTMLTextAreaElement>();
    const restore = () => {
      document.querySelectorAll<HTMLTextAreaElement>("textarea[data-draft]").forEach((ta) => {
        if (seen.has(ta)) return;
        seen.add(ta);
        const k = keyFor(path, ta);
        let saved: { text: string; at: number } | null = null;
        try {
          saved = JSON.parse(localStorage.getItem(k) ?? "null");
        } catch {}
        if (!saved?.text || saved.text === ta.defaultValue) return;
        const probe = saved.text.trim().slice(0, 80);
        if (probe && document.body.innerText.includes(probe)) {
          localStorage.removeItem(k); // it was saved
          return;
        }
        if (ta.value !== ta.defaultValue) return;
        // Only the value changes: touching attributes or adding elements here would upset React's hydration.
        ta.value = saved.text;
      });
    };
    const onInput = (e: Event) => {
      const ta = e.target;
      if (!(ta instanceof HTMLTextAreaElement) || !ta.hasAttribute("data-draft")) return;
      const k = keyFor(path, ta);
      if (!ta.value.trim() || ta.value === ta.defaultValue) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify({ text: ta.value, at: Date.now() }));
    };
    restore();
    const obs = new MutationObserver(() => restore());
    obs.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("input", onInput);
    return () => {
      obs.disconnect();
      document.removeEventListener("input", onInput);
    };
  }, [path]);
  return null;
}
