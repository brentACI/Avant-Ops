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

describe("Home finance tiles", () => {
  it("reads last month and the 12-month total from the P&L", async () => {
    const { financeKpis, demoReport } = await import("@/lib/qb-reports");
    const r = {
      name: "Profit and Loss", period: "", columns: ["Oct 2026", "Nov 2026", "Total"],
      rows: [
        { label: "Total Income", depth: 0, kind: "total" as const, amounts: [1000, 2000, 30000], key: true },
        { label: "Net Income", depth: 0, kind: "total" as const, amounts: [-100, 300, 3000], key: true },
      ],
    };
    const k = financeKpis(r)!;
    expect(k.lastMonth).toEqual({ label: "Nov 2026", sales: 2000, netIncome: 300, margin: 0.15 });
    expect(k.last12).toEqual({ label: "Total", sales: 30000, netIncome: 3000, margin: 0.1 });
    expect(financeKpis({ ...r, rows: [] })).toBeNull();
    expect(financeKpis({ ...r, rows: [{ ...r.rows[0], amounts: [0, 0, 0] }, r.rows[1]] })!.lastMonth.margin).toBeNull();
    expect(financeKpis(demoReport("pl", "2026-12-12"))!.lastMonth.label).toBe("Nov 2026");
  });
});

describe("Home finance change vs previous period", () => {
  it("compares last month with the month before and the year with the prior year", async () => {
    const { financeKpis, change, totalIncome, priorYearProfitAndLoss } = await import("@/lib/qb-reports");
    const r = {
      name: "", period: "", columns: ["Oct 2026", "Nov 2026", "Total"],
      rows: [
        { label: "Total Income", depth: 0, kind: "total" as const, amounts: [1000, 1200, 30000], key: true },
        { label: "Net Income", depth: 0, kind: "total" as const, amounts: [0, 0, 0], key: true },
      ],
    };
    const k = financeKpis(r)!;
    expect(k.prevMonth?.label).toBe("Oct 2026");
    expect(change(k.lastMonth.sales, k.prevMonth?.sales)).toBeCloseTo(0.2);
    expect(change(100, 0)).toBeNull();
    expect(change(100, null)).toBeNull();
    expect(totalIncome(r)).toBe(30000);
    let asked = "";
    await priorYearProfitAndLoss("2026-12-11", async (p) => ((asked = p), {} as never));
    expect(asked).toContain("start_date=2024-12-01");
    expect(asked).toContain("end_date=2025-11-30");
    expect(asked).toContain("summarize_column_by=Total");
  });
});

describe("P&L net margin chart data", () => {
  it("gives one margin per month column, skipping Total, null with no income", async () => {
    const { monthlyMargins, demoReport } = await import("@/lib/qb-reports");
    const r = {
      name: "", period: "", columns: ["Oct 2026", "Nov 2026", "Total"],
      rows: [
        { label: "Total Income", depth: 0, kind: "total" as const, amounts: [0, 2000, 30000], key: true },
        { label: "Net Income", depth: 0, kind: "total" as const, amounts: [-100, 300, 3000], key: true },
      ],
    };
    const m = monthlyMargins(r);
    expect(m.map((x) => x.label)).toEqual(["Oct 2026", "Nov 2026"]);
    expect(m[0].margin).toBeNull();
    expect(m[1].margin).toBeCloseTo(0.15);
    expect(monthlyMargins({ ...r, rows: [] })).toEqual([]);
    expect(monthlyMargins(demoReport("pl", "2026-12-12"))).toHaveLength(12);
  });
});
