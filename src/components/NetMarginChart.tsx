import type { FinancePeriod } from "@/lib/qb-reports";

const pct = (m: number) => `${(m * 100).toFixed(1)}%`;
const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(Math.round(n)).toLocaleString("en-US")}`;

/**
 * Small server-rendered line chart of net margin (net income / income) by month, from the same
 * 12-month P&L the table shows. Months with no income leave a gap. The 12-month margin is a dashed line.
 */
export function NetMarginChart({ months, last12 }: { months: FinancePeriod[]; last12: number | null }) {
  const pts = months.filter((m) => m.margin !== null);
  if (pts.length < 2) return null;
  const W = 420, H = 130, left = 40, right = 8, top = 10, base = H - 20;
  // The axis fits the months' range (so small moves show), and takes in 0% once a month is negative.
  const values = [...pts.map((m) => m.margin as number), ...(last12 === null ? [] : [last12])];
  let max = Math.max(...values), min = Math.min(...values);
  if (min < 0) max = Math.max(max, 0);
  const span = Math.max(max - min, 0.04);
  const mid = (max + min) / 2;
  max = mid + span * 0.6;
  min = mid - span * 0.6;
  const x = (i: number) => left + (i / (months.length - 1)) * (W - left - right);
  const y = (v: number) => top + ((max - v) / (max - min)) * (base - top);
  // One path, broken where a month has no income.
  let d = "";
  let pen = false;
  months.forEach((m, i) => {
    if (m.margin === null) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(m.margin).toFixed(1)}`;
    pen = true;
  });
  // Gridlines at the top, the bottom and 0% when it's in range, skipping ones that would crowd.
  const ticks = [0, max, min].filter((v, i, a) => v >= min && v <= max && a.findIndex((w) => Math.abs(w - v) < span * 0.15) === i);
  const tick = (v: number) => `${(v * 100).toFixed(span < 0.1 ? 1 : 0)}%`;
  const latest = pts[pts.length - 1];
  return (
    <figure className="margin-chart">
      <figcaption className="small">
        <strong>Net margin</strong>{" "}
        <span className="muted">
          {latest.label}: {pct(latest.margin as number)}
          {last12 !== null ? ` · 12 months: ${pct(last12)}` : ""}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Net margin by month, ${months[0].label} to ${months[months.length - 1].label}`}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={left} x2={W - right} y1={y(v)} y2={y(v)} className={Math.abs(v) < 1e-9 ? "zero" : "gridline"} />
            <text x={left - 4} y={y(v) + 3.5} textAnchor="end" className="axis">{tick(v)}</text>
          </g>
        ))}
        {last12 !== null && (
          <line x1={left} x2={W - right} y1={y(last12)} y2={y(last12)} className="avg">
            <title>{`12-month net margin: ${pct(last12)}`}</title>
          </line>
        )}
        <path d={d} className="line" />
        {months.map((m, i) =>
          m.margin === null ? null : (
            <circle key={m.label} cx={x(i)} cy={y(m.margin)} r={2.6} className={m.margin < 0 ? "dot neg" : "dot"}>
              <title>{`${m.label}: ${pct(m.margin)} (net income ${usd(m.netIncome)} on ${usd(m.sales)} income)`}</title>
            </circle>
          ),
        )}
        {months.map((m, i) => (
          <text key={`l${m.label}`} x={x(i)} y={H - 6} textAnchor="middle" className="axis">
            {m.label.slice(0, 3)}
          </text>
        ))}
      </svg>
    </figure>
  );
}
