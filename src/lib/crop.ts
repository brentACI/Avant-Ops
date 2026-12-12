export type Box = { x: number; y: number; w: number; h: number };

/** Below this many CSS pixels a drag counts as a click: attach the whole screen. */
export const MIN_CROP = 8;

/**
 * Turns a drag from `a` to `b` (CSS pixels, either direction) into a box clamped to the
 * `width` x `height` screen. A tiny drag (a click) gives the whole screen.
 */
export function dragBox(a: { x: number; y: number }, b: { x: number; y: number }, width: number, height: number): Box {
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  const x1 = clamp(Math.min(a.x, b.x), width);
  const y1 = clamp(Math.min(a.y, b.y), height);
  const x2 = clamp(Math.max(a.x, b.x), width);
  const y2 = clamp(Math.max(a.y, b.y), height);
  if (x2 - x1 < MIN_CROP || y2 - y1 < MIN_CROP) return { x: 0, y: 0, w: width, h: height };
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/** Scales a box in CSS pixels to the capture's real pixels (the capture is `scale` times bigger), rounded. */
export function toPixels(box: Box, scale: number): Box {
  const x = Math.round(box.x * scale);
  const y = Math.round(box.y * scale);
  return { x, y, w: Math.max(1, Math.round((box.x + box.w) * scale) - x), h: Math.max(1, Math.round((box.y + box.h) * scale) - y) };
}
