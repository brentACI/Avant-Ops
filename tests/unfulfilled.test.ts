import { describe, expect, it } from "vitest";
import { ageUnfulfilled } from "@/lib/reports";

describe("unfulfilled orders", () => {
  it("lists the longest wait first and marks orders past 2 business days", () => {
    // Friday 2026-12-11, 9 AM Pacific. Two business days back is Wednesday the 9th.
    const now = new Date("2026-12-11T17:00:00Z");
    const rows = ageUnfulfilled(
      [
        { id: "a", createdAt: "2026-12-10T20:00:00Z" },
        { id: "b", createdAt: "2026-12-04T20:00:00Z" },
        { id: "c", createdAt: "2026-12-08T20:00:00Z" },
        { id: "d", createdAt: "2026-12-09T20:00:00Z" },
      ],
      "America/Los_Angeles",
      now,
    );
    expect(rows.map((r) => r.id)).toEqual(["b", "c", "d", "a"]);
    expect(rows.map((r) => r.days)).toEqual([6, 2, 1, 0]);
    expect(rows.filter((r) => r.late).map((r) => r.id)).toEqual(["b", "c"]);
  });
});
