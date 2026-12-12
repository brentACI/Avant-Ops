import { describe, expect, it } from "vitest";
import { dragBox, toPixels } from "@/lib/crop";

describe("screen capture crop", () => {
  it("makes a box from a drag in any direction", () => {
    expect(dragBox({ x: 300, y: 200 }, { x: 100, y: 50 }, 1000, 800)).toEqual({ x: 100, y: 50, w: 200, h: 150 });
  });
  it("keeps the box on the screen", () => {
    expect(dragBox({ x: -20, y: 700 }, { x: 50, y: 900 }, 1000, 800)).toEqual({ x: 0, y: 700, w: 50, h: 100 });
  });
  it("treats a click as the whole screen", () => {
    expect(dragBox({ x: 10, y: 10 }, { x: 13, y: 40 }, 1000, 800)).toEqual({ x: 0, y: 0, w: 1000, h: 800 });
  });
  it("scales to real pixels for sharp screens", () => {
    expect(toPixels({ x: 10.3, y: 5, w: 100.4, h: 50 }, 2)).toEqual({ x: 21, y: 10, w: 200, h: 100 });
  });
});
