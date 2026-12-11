import { describe, expect, it } from "vitest";
import { parseDbTables, parseRange, TableSources, tabsOf } from "@/lib/pg-transport";

describe("database routing", () => {
  it("reads the ranges SheetsDb uses", () => {
    expect(parseRange("'PO Lines'!A1:ZZ1")).toEqual({ tab: "PO Lines", col: 1, row: 1, endCol: 702, endRow: 1 });
    expect(parseRange("'Notes'!A2:ZZ")).toMatchObject({ row: 2, endCol: 702, endRow: null });
    expect(parseRange("'It''s'!C7")).toMatchObject({ tab: "It's", col: 3, row: 7, endCol: null });
  });

  it("only moves known tables (Settings can move too)", () => {
    expect([...parseDbTables("Notes, Settings, Nope, Job Runs")]).toEqual(["Notes", "Settings", "Job Runs"]);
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

describe("routed writes", () => {
  it("saves to the database first, then copies to the Sheet in the background, in order", async () => {
    const { RoutedTransport, TableSources: TS } = await import("@/lib/pg-transport");
    const log: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const sheets = {
      appendValues: async (_id: string, range: string) => { await gate; log.push(`sheet append ${range}`); },
      batchUpdateValues: async (_id: string, data: { range: string }[]) => { log.push(`sheet update ${data[0].range}`); },
    };
    const pg = {
      appendValues: async (_id: string, range: string) => { log.push(`db append ${range}`); },
      batchUpdateValues: async (_id: string, data: { range: string }[]) => { log.push(`db update ${data[0].range}`); },
    };
    const t = new RoutedTransport(sheets as never, pg as never, new TS(async () => new Set(["Notes"])), () => "db");
    await t.appendValues("db", "'Notes'!A1", [["x"]]);
    await t.batchUpdateValues("db", [{ range: "'Notes'!B2", values: [["y"]] }]);
    // Both saves returned before the (slow) Sheet copy finished.
    expect(log).toEqual(["db append 'Notes'!A1", "db update 'Notes'!B2"]);
    release();
    await t.flushed();
    expect(log.slice(2)).toEqual(["sheet append 'Notes'!A1", "sheet update 'Notes'!B2"]);
  });
});
