import { io } from "next/cache";
import { getCurrentUser } from "@/lib/user";
import { qbIsSandbox, qbStatus } from "@/lib/quickbooks";
import { balanceSheet, dayIn, demoReport, profitAndLoss, type FlatReport } from "@/lib/qb-reports";
import { reportTimeZone } from "@/lib/reports";
const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";
const fmt = (n: number | null) =>
  n === null ? "" : n < 0 ? `(${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 0 })})` : n.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** Reports kept 10 minutes per server: QuickBooks reports take a second or two. */
const cache = new Map<string, { at: number; value: Promise<FlatReport> }>();
function cachedReport(kind: "pl" | "bs", today: string): Promise<FlatReport> {
  const key = `${kind}|${today}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.value;
  const value = (kind === "pl" ? profitAndLoss : balanceSheet)(today);
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
}

/** P&L or Balance sheet from QuickBooks Online, by month. Read only. */
export async function QbReport({ kind }: { kind: "pl" | "bs" }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  await io();
  const today = dayIn(new Date(), reportTimeZone());
  let report: FlatReport;
  if (demo()) report = demoReport(kind, today);
  else {
    const status = await qbStatus().catch(() => "not-connected" as const);
    if (status !== "connected") return <p className="card">QuickBooks isn&apos;t connected yet. Connect it in Settings → Connections.</p>;
    const value = cachedReport(kind, today);
    try {
      report = await value;
    } catch (e) {
      return <p className="error">Couldn&apos;t read QuickBooks: {errorMessage(e)}</p>;
    }
  }
  return (
    <>
      {qbIsSandbox() && (
        <p className="card fail">These numbers come from an Intuit <strong>sandbox</strong> company (test data), because the QuickBooks app still has development keys. They&apos;ll be your real books once Intuit approves production keys.</p>
      )}
      <p className="muted small">
        {kind === "pl" ? "Last 12 full months, accrual basis." : "At the end of each month, accrual basis; the last column is today."} From QuickBooks Online{report.period ? `, ${report.period}` : ""}. Amounts in USD, negatives in parentheses.
      </p>
      {report.rows.length === 0 ? (
        <p className="card muted">QuickBooks returned an empty report.</p>
      ) : (
        <div className="table-scroll">
          <table className="grid qb-report">
            <thead>
              <tr>
                <th></th>
                {report.columns.map((c, i) => (
                  <th key={i} className="num">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {report.rows.map((r, i) => (
                <tr key={i} className={`qb-${r.kind}${r.key ? " qb-key" : ""}`}>
                  <th scope="row" style={{ paddingLeft: `${8 + r.depth * 16}px` }}>{r.label}</th>
                  {report.columns.map((_, j) => (
                    <td key={j} className={`num${(r.amounts[j] ?? 0) < 0 ? " neg" : ""}`}>{fmt(r.amounts[j] ?? null)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
