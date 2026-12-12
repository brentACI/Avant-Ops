import { describe, expect, it } from "vitest";
import { ONE_TIME_ACTIONS } from "@/one-time";
import { prefKey } from "@/one-time/types";

describe("one-time admin actions", () => {
  it("have unique ids, owners and a summary", () => {
    const ids = ONE_TIME_ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of ONE_TIME_ACTIONS) {
      expect(a.owners.length).toBeGreaterThan(0);
      expect(a.owners.every((o) => o === o.toLowerCase())).toBe(true);
      expect(a.summary).toBeTruthy();
      expect(prefKey(a)).toBe(`oneTime.${a.id}`);
    }
  });
});
