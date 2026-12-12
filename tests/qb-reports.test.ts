import { describe, expect, it } from "vitest";
import { flattenReport, lastMonthEnd, monthStart, profitAndLoss } from "@/lib/qb-reports";

const sample = {
  Header: { ReportName: "ProfitAndLoss", StartPeriod: "2025-12-01", EndPeriod: "2026-11-30" },
  Columns: { Column: [{ ColTitle: "" }, { ColTitle: "Dec 2025" }, { ColTitle: "Total" }] },
  Rows: {
    Row: [
      {
        type: "Section", group: "Income",
        Header: { ColData: [{ value: "Income" }, { value: "" }, { value: "" }] },
        Rows: { Row: [{ type: "Data", ColData: [{ value: "Sales" }, { value: "100.50" }, { value: "100.50" }] }] },
        Summary: { ColData: [{ value: "Total Income" }, { value: "100.50" }, { value: "100.50" }] },
      },
      { type: "Section", group: "NetIncome", Summary: { ColData: [{ value: "Net Income" }, { value: "-5" }, { value: "-5" }] } },
    ],
  },
};

describe("QuickBooks reports", () => {
  it("flattens nested sections into rows with depth and totals", () => {
    const f = flattenReport(sample as never);
    expect(f.columns).toEqual(["Dec 2025", "Total"]);
    expect(f.rows.map((r) => [r.label, r.depth, r.kind, r.key])).toEqual([
      ["Income", 0, "section", false],
      ["Sales", 1, "data", false],
      ["Total Income", 0, "total", true],
      ["Net Income", 0, "total", true],
    ]);
    expect(f.rows[1].amounts).toEqual([100.5, 100.5]);
    expect(f.rows[3].amounts).toEqual([-5, -5]);
  });

  it("asks for the 12 full months before this one, read only", async () => {
    expect(monthStart("2026-12-11", 12)).toBe("2025-12-01");
    expect(lastMonthEnd("2026-12-11")).toBe("2026-11-30");
    let asked = "";
    await profitAndLoss("2026-12-11", async (p) => ((asked = p), sample as never));
    expect(asked).toContain("reports/ProfitAndLoss?");
    expect(asked).toContain("start_date=2025-12-01");
    expect(asked).toContain("end_date=2026-11-30");
    expect(asked).toContain("summarize_column_by=Month");
  });
});
