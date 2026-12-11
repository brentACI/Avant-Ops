import { describe, expect, it } from "vitest";
import { parseDbTables, parseRange, TableSources, tabsOf } from "@/lib/pg-transport";

describe("database routing", () => {
  it("reads the ranges SheetsDb uses", () => {
    expect(parseRange("'PO Lines'!A1:ZZ1")).toEqual({ tab: "PO Lines", col: 1, row: 1, endCol: 702, endRow: 1 });
    expect(parseRange("'Notes'!A2:ZZ")).toMatchObject({ row: 2, endCol: 702, endRow: null });
    expect(parseRange("'It''s'!C7")).toMatchObject({ tab: "It's", col: 3, row: 7, endCol: null });
  });

  it("only moves known tables, never Settings", () => {
    expect([...parseDbTables("Notes, Settings, Nope, Job Runs")]).toEqual(["Notes", "Job Runs"]);
    expect([...tabsOf(parseDbTables("Job Runs"))]).toEqual(["Job Runs"]);
    expect(parseDbTables("").size).toBe(0);
  });

  it("keeps the last known table list when the setting can't be read (never quietly back to the Sheet)", async () => {
    let fail = false;
    const s = new TableSources(async () => {
      if (fail) throw new Error("Sheets down");
      return new Set(["Notes"]);
    }, 0);
    expect([...(await s.get())]).toEqual(["Notes"]);
    fail = true;
    expect([...(await s.get())]).toEqual(["Notes"]);
    const cold = new TableSources(async () => {
      throw new Error("Sheets down");
    }, 0);
    await expect(cold.get()).rejects.toThrow(/Sheets down/);
  });
});
