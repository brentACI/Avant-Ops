import { describe, it, expect } from "vitest";
import { nextPeriod, periodOf, progress, repeatLabel } from "@/lib/checklist";

describe("checklist repeat day", () => {
  it("weekly cycles start on the chosen weekday", () => {
    expect(periodOf("Weekly", "2026-12-11")).toBe("2026-12-07"); // Fri → Mon
    expect(periodOf("Weekly", "2026-12-11", "Wed")).toBe("2026-12-09");
    expect(periodOf("Weekly", "2026-12-09", "Wed")).toBe("2026-12-09");
    expect(periodOf("Weekly", "2026-12-08", "Wed")).toBe("2026-12-02");
    expect(nextPeriod("Weekly", "2026-12-11", "Wed")).toBe("2026-12-16");
  });
  it("monthly cycles start on the chosen day, or the last day", () => {
    expect(periodOf("Monthly", "2026-12-11")).toBe("2026-12-01");
    expect(periodOf("Monthly", "2026-12-11", "15")).toBe("2026-11-15");
    expect(periodOf("Monthly", "2026-12-20", "15")).toBe("2026-12-15");
    expect(periodOf("Monthly", "2027-03-10", "Last")).toBe("2027-02-28");
    expect(nextPeriod("Monthly", "2026-12-20", "15")).toBe("2027-01-15");
    expect(nextPeriod("Monthly", "2026-12-11", "Last")).toBe("2026-12-31");
  });
  it("counts only ticks since the cycle started", () => {
    const body = "- [x] a — ✓ b 2026-12-08\n- [x] b — ✓ b 2026-12-10";
    expect(progress(body, periodOf("Weekly", "2026-12-11", "Wed"))).toEqual({ done: 1, total: 2 });
  });
  it("labels", () => {
    expect(repeatLabel("Weekly", "Wed")).toBe("Every Wednesday");
    expect(repeatLabel("Monthly", "2")).toBe("Monthly on the 2nd");
    expect(repeatLabel("Monthly", "Last")).toBe("Monthly on the last day");
    expect(repeatLabel("Monthly", "")).toBe("Monthly on the 1st");
  });
});
