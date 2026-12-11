import { describe, expect, it } from "vitest";
import { heatColor } from "@/components/InventoryTable";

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
