import { describe, it, expect } from "vitest";
import { marketingRecipients, reminderDay, reminderHtml } from "@/lib/jobs/marketing-reminder";

describe("marketing reminder", () => {
  it("runs Monday and Wednesday only", () => {
    expect(reminderDay("2026-12-14")).toBe(true); // Monday
    expect(reminderDay("2026-12-16")).toBe(true); // Wednesday
    expect(reminderDay("2026-12-15")).toBe(false);
    expect(reminderDay("2026-12-12")).toBe(false);
  });
  it("emails active people with the Marketing role", () => {
    expect(
      marketingRecipients([
        { email: "m@x.com", roles: "Marketing", active: "Yes" },
        { email: "both@x.com", roles: "Admin, Marketing", active: "Yes" },
        { email: "off@x.com", roles: "Marketing", active: "No" },
        { email: "cs@x.com", roles: "Customer service", active: "Yes" },
      ]),
    ).toEqual(["m@x.com", "both@x.com"]);
  });
  it("marks overdue weeks", () => {
    expect(reminderHtml(["2026-11-30"], "2026-12-14")).toContain("overdue");
    expect(reminderHtml(["2026-12-07"], "2026-12-14")).toContain("due Wed");
  });
});
