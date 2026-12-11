/** Column ordering for list pages, from ?sort=key&dir=asc|desc. Blanks always go last. */
export type Dir = "asc" | "desc";

/** Reads ?sort and ?dir. With a null fallback, key is null when the URL names no column: keep the page's own default order. */
export function parseSort<K extends string, F extends K | null>(params: Record<string, string | string[] | undefined>, allowed: readonly K[], fallback: F, fallbackDir: Dir = "asc"): { key: K | F; dir: Dir } {
  const key = typeof params.sort === "string" && (allowed as readonly string[]).includes(params.sort) ? (params.sort as K) : fallback;
  const dir: Dir = params.dir === "desc" ? "desc" : params.dir === "asc" ? "asc" : key === fallback ? fallbackDir : "asc";
  return { key, dir };
}

type Sortable = string | number | null | undefined | boolean;

export function compareValues(a: Sortable, b: Sortable, dir: Dir): number {
  const blank = (v: Sortable) => v === null || v === undefined || v === "" || (typeof v === "number" && !Number.isFinite(v));
  if (blank(a) && blank(b)) return 0;
  if (blank(a)) return 1;
  if (blank(b)) return -1;
  const sign = dir === "asc" ? 1 : -1;
  if (typeof a === "number" && typeof b === "number") return (a - b) * sign;
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" }) * sign;
}

export function sortBy<T>(rows: T[], get: (r: T) => Sortable, dir: Dir): T[] {
  return [...rows].sort((x, y) => compareValues(get(x), get(y), dir));
}

/** Link for a column header: same page and filters, this column, flipping direction if it's already the sort. */
export function sortHref(path: string, params: Record<string, string | string[] | undefined>, key: string, current: { key: string | null; dir: Dir }, firstDir: Dir = "asc"): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === "sort" || k === "dir" || v === undefined) continue;
    for (const x of Array.isArray(v) ? v : [v]) q.append(k, x);
  }
  q.set("sort", key);
  q.set("dir", current.key === key ? (current.dir === "asc" ? "desc" : "asc") : firstDir);
  return `${path}?${q.toString()}`;
}
