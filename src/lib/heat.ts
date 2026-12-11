/** Red → yellow → green cell backgrounds, shared by the heat-scaled columns. Server- and client-safe. */
const RED = [230, 124, 115];
const YELLOW = [255, 214, 102];
const GREEN = [87, 187, 138];
const mix = (a: number[], b: number[], t: number) => a.map((x, i) => Math.round(x + (b[i] - x) * Math.max(0, Math.min(1, t))));

/** t = 0 is red, 0.5 yellow, 1 green; values outside 0–1 are clamped. */
export function heatAt(t: number): { background: string } {
  const c = t <= 0.5 ? mix(RED, YELLOW, t * 2) : mix(YELLOW, GREEN, (t - 0.5) * 2);
  return { background: `rgb(${c.join(",")})` };
}

/**
 * A scale fitted to real data: the 10th percentile is red, the 90th green, so one odd product
 * doesn't wash out the rest. Returns null for a blank value or when there's nothing to compare.
 */
export function heatScale(values: (number | null)[]): (v: number | null) => { background: string } | undefined {
  const xs = values.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (xs.length < 2) return () => undefined;
  const at = (p: number) => xs[Math.min(xs.length - 1, Math.max(0, Math.round(p * (xs.length - 1))))];
  const lo = at(0.1);
  const hi = at(0.9);
  return (v) => (typeof v !== "number" || !Number.isFinite(v) ? undefined : heatAt(hi > lo ? (v - lo) / (hi - lo) : 0.5));
}
