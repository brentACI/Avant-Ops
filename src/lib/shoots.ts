/**
 * Shot lists (Marketing → Shot lists): pure helpers for a shoot day's checklist. Modelled on the Trello
 * shoot cards (2025-26): shots grouped by scene, where a scene is a product and a spot ("HYDRO HAULER -
 * (Base & Pseudo Multipitch)", "TECH TETHER SWIVEL - (Pseudo Multipitch)", "MISC - (At the Van)"), each
 * line led by its format ("REEL | …", "PHOTOS | …", "HOOK | …", "AD VIDEO CLIPS | …"), plus a "PACK LIST"
 * for the day.
 */
import type { CellValue } from "@/schema/types";

type Values = Record<string, CellValue>;

/** "REEL | At the Crag | Tensioned line TRS" → { kind: "Reel", place: "At the Crag", title: "Tensioned line TRS" }. */
export function parseShot(text: string): { kind: string | null; place: string | null; title: string } {
  const parts = text.split("|").map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts[0].length > 20) return { kind: null, place: null, title: text.trim() };
  const kind = parts[0].replace(/\s+/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  if (parts.length >= 3 && parts[1].length <= 24) return { kind, place: parts[1], title: parts.slice(2).join(" | ") };
  return { kind, place: null, title: parts.slice(1).join(" | ") };
}

export interface Group {
  name: string;
  items: Values[];
  done: number;
}

/** A shoot's lines of one list, grouped by scene or kit in the order they were first added. */
export function groupItems(items: Values[], list: "Shot" | "Pack"): Group[] {
  const sorted = items.filter((i) => i.list === list).sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  const groups = new Map<string, Group>();
  for (const i of sorted) {
    const name = String(i.group ?? "").trim() || (list === "Shot" ? "Shots" : "Pack list");
    const g = groups.get(name) ?? groups.set(name, { name, items: [], done: 0 }).get(name)!;
    g.items.push(i);
    if (i.doneAt) g.done++;
  }
  return [...groups.values()];
}

export function progress(items: Values[], list?: "Shot" | "Pack"): { done: number; total: number } {
  const xs = list ? items.filter((i) => i.list === list) : items;
  return { done: xs.filter((i) => i.doneAt).length, total: xs.length };
}

/** Item ids are "<shoot id>-<n>": unique, and readable in the Change Log. */
export function nextItemId(shootId: string, ids: string[]): string {
  const prefix = `${shootId}-`;
  const max = ids.reduce((m, id) => (id.startsWith(prefix) ? Math.max(m, Number(id.slice(prefix.length)) || 0) : m), 0);
  return `${prefix}${max + 1}`;
}

/** Lines typed or pasted into the add box: one per line, list bullets and Trello checkboxes stripped. */
export function splitLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)]|\[[ xX]?\])\s*/, "").trim())
    .filter(Boolean)
    .map((l) => l.slice(0, 500));
}

/**
 * Packing list starters, built from the PACK LIST checklists on past Trello shoots (The Pit 6/10/25, Hobo
 * Jungle & Garage 4/25/25) and the camera notes on others (Pre Muir: bring the lav set; Derek SLC: hard
 * drive for shipping media; "wear different shirts" on most shoots). Adding one copies its lines in, so
 * each shoot's list can then be trimmed.
 */
export const PACK_TEMPLATES: Record<string, { group: string; items: string[] }> = {
  camera: {
    group: "Camera & audio",
    items: ["Camera body + charged batteries", "Lenses", "Memory cards (empty)", "Phone + gimbal", "Lav mic set", "Mic chest strap", "Tripod / clamp mount", "Hard drive for media", "Extra shirts (outfit changes)"],
  },
  trs: {
    group: "TRS kit",
    items: ["TRS kit (Taz Lov, pulleys, spocs, traxions)", "Static rope", "Neck Lanyard", "Flex-Link", "Rope protectors (Rip Strip + HD)", "Biners for fixing", "Draws"],
  },
  lrs: {
    group: "LRS kit",
    items: ["LRS kit", "Comfort Catch absorbers", "Stick clip", "Lead line", "Static line", "Tag line", "Draws", "A few alpine draws", "A few cams with Flip Stops"],
  },
  multipitch: {
    group: "Multipitch",
    items: ["Snack Pack", "Hydro Hauler + bottle", "Tech-Tether", "Accessory biner + small essentials", "Approach hat + shoes", "Rack"],
  },
  props: {
    group: "Product props",
    items: ["New and old versions (for comparisons)", "Competitor products", "Bin of extra gear (for packing shots)", "Products for glamour shots"],
  },
};
