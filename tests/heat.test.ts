import { describe, expect, it } from "vitest";
import { heatColor } from "@/components/InventoryTable";
import { heatAt, heatScale } from "@/lib/heat";

describe("days-until-order colours", () => {
  it("is red at 30 or less, yellow at 60, green at 70 or more", () => {
    expect(heatColor(-5).background).toBe("rgb(230,124,115)");
    expect(heatColor(30).background).toBe("rgb(230,124,115)");
    expect(heatColor(60).background).toBe("rgb(255,214,102)");
    expect(heatColor(70).background).toBe("rgb(87,187,138)");
    expect(heatColor(400).background).toBe("rgb(87,187,138)");
  });
  it("blends in between", () => {
    expect(heatColor(45).background).not.toBe(heatColor(30).background);
  });
});

describe("heat colors", () => {
  it("runs red → yellow → green and clamps", () => {
    expect(heatAt(0)).toEqual({ background: "rgb(230,124,115)" });
    expect(heatAt(0.5)).toEqual({ background: "rgb(255,214,102)" });
    expect(heatAt(2)).toEqual({ background: "rgb(87,187,138)" });
  });
  it("fits the scale to the data and skips blanks", () => {
    const color = heatScale([0.2, 0.4, 0.6, null, 0.8]);
    expect(color(0.2)).toEqual(heatAt(0));
    expect(color(0.8)).toEqual(heatAt(1));
    expect(color(null)).toBeUndefined();
    expect(heatScale([0.5])(0.5)).toBeUndefined();
  });
});
