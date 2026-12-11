import { describe, expect, it } from "vitest";
import { deskActivity } from "@/lib/cs/activity";

describe("desk activity", () => {
  it("sums scheduled triage runs since a time", () => {
    const runs = [
      { job: "cs-triage", trigger: "schedule", startedAt: "2026-12-11T10:00:00Z", summary: "2 new tickets, 3 not customer service, 1 order change done automatically." },
      { job: "cs-triage", trigger: "schedule", startedAt: "2026-12-11T11:00:00Z", summary: '1 new ticket, 0 not customer service, 1 "thanks" reply archived.' },
      { job: "cs-triage", trigger: "desk (a@x.com)", startedAt: "2026-12-11T11:30:00Z", summary: "5 new tickets, 0 not customer service." },
      { job: "cs-triage", trigger: "schedule", startedAt: "2026-12-10T10:00:00Z", summary: "9 new tickets, 0 not customer service." },
    ];
    expect(deskActivity(runs, "2026-12-11T00:00:00Z")).toBe('Since your last visit: 3 new tickets, 1 "thanks" reply archived and 1 order change done automatically.');
    expect(deskActivity(runs, "2026-12-11T12:00:00Z")).toBeNull();
  });
});
