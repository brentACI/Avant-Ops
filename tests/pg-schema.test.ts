import { describe, expect, it } from "vitest";
import { DB_TABLES, shops } from "@/schema/db";
import { MIGRATIONS } from "@/db/migrations";
import { columnsInSql, createTableSql, pgColumn, pgTable, snake, toPg } from "@/lib/pg-schema";
import { toRows } from "@/lib/pg-mirror";

describe("names", () => {
  it("snake-cases table names and column keys", () => {
    expect(snake("PO Lines")).toBe("po_lines");
    expect(snake("poNumber")).toBe("po_number");
    expect(snake("sampleOrderId")).toBe("sample_order_id");
    expect(new Set(DB_TABLES.map(pgTable)).size).toBe(DB_TABLES.length);
    for (const t of DB_TABLES) expect(new Set(t.columns.map(pgColumn)).size).toBe(t.columns.length);
  });
});

describe("migrations", () => {
  it("have unique ids in order", () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(ids).toEqual([...new Set(ids)].sort());
  });
  it("create every table and column the schemas have (add a migration when a column is added)", () => {
    const have = columnsInSql(MIGRATIONS.map((m) => m.sql).join("\n"));
    const missing: string[] = [];
    for (const t of DB_TABLES) for (const c of t.columns) if (!have.get(pgTable(t))?.has(pgColumn(c))) missing.push(`${pgTable(t)}.${pgColumn(c)}`);
    expect(missing).toEqual([]);
  });
  it("createTableSql round-trips through columnsInSql", () => {
    const cols = columnsInSql(createTableSql(shops)).get("shops")!;
    expect(cols.has("sample_tracking")).toBe(true);
    expect(cols.has("_sheet_row")).toBe(true);
  });
});

describe("values", () => {
  const num = { key: "n", header: "N", type: "number" as const };
  const date = { key: "d", header: "D", type: "date" as const };
  const str = { key: "s", header: "S", type: "string" as const };
  it("converts and reports misfits", () => {
    expect(toPg(num, "$1,200.50").value).toBe(1200.5);
    expect(toPg(num, "abc").problem).toContain("isn't a number");
    expect(toPg(date, "2026-12-11T10:00:00Z").value).toBe("2026-12-11");
    expect(toPg(date, "soon").problem).toBeTruthy();
    expect(toPg(str, true).value).toBe("TRUE");
    expect(toPg(str, "").value).toBeNull();
  });
  it("builds rows in column order with the sheet row first", () => {
    const { rows, problems } = toRows(shops, [{ rowNumber: 2, values: { id: "a", name: "A", status: "Closed", totalSpent: "x" } }]);
    expect(rows[0][0]).toBe(2);
    expect(rows[0][1]).toBe("a");
    expect(rows[0]).toHaveLength(shops.columns.length + 1);
    expect(problems[0]).toContain("Total Spent");
  });
});
