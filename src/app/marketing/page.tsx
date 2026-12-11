import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import type { CellValue } from "@/schema/types";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone, usd } from "@/lib/reports";
import { loadMarketing, shopifyWeek } from "@/lib/marketing-data";
import {
  derive,
  dueDate,
  ENTERED_FIELDS,
  isoWeek,
  isOverdue,
  mdWeeklyCost,
  monthLabel,
  monthlyBonus,
  pendingWeeks,
  shortDate,
  TARGET_CAC,
  TARGET_PCT,
  TARGET_ROAS,
  weekLabel,
  type MonthTotal,
  type RetailWeek,
  weekMonth,
} from "@/lib/marketing";
import { SheetError } from "@/components/SheetError";
import { PendingButton } from "@/components/PendingButton";
import { reopenWeek, saveWeek } from "./actions";

export const metadata: Metadata = { title: "Marketing" };

export default function MarketingPage({ searchParams }: PageProps<"/marketing">) {
  return (
    <section>
      <h1>Marketing</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Marketing searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

type Values = Record<string, CellValue>;
const num = (v: CellValue | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));
const count = (v: CellValue | undefined) => (num(v) === null ? "–" : num(v)!.toLocaleString("en-US"));
const money = (v: number | null) => (v === null || Number.isNaN(v) ? "–" : usd(v));

/** "Label | URL" lines from Settings → quick links. */
function parseLinks(text: string): { label: string; url: string }[] {
  return text
    .split("\n")
    .map((l) => l.split("|").map((s) => s.trim()))
    .filter(([, url]) => url && /^https:\/\//.test(url))
    .map(([label, url]) => ({ label: label || url, url }));
}

async function Marketing({ searchParams }: { searchParams: PageProps<"/marketing">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sp = await searchParams;
  let data;
  try {
    data = await loadMarketing(getDb());
  } catch (e) {
    return <SheetError error={e} />;
  }
  await connection(); // today's week and live Shopify numbers
  const tz = reportTimeZone();
  const now = new Date();
  const today = todayIso(tz);
  const { settings } = data;
  const rows = data.rows.map((r) => r.values).sort((a, b) => String(b.weekStart).localeCompare(String(a.weekStart)));
  const mdNow = mdWeeklyCost(settings);
  const canEdit = user.can("marketing.edit");
  const isAdmin = user.can("settings.edit");
  const pending = canEdit ? pendingWeeks(rows, today) : [];
  const links = parseLinks(settings["marketing.links"] ?? "");
  const months = monthlyBonus(rows, mdNow);

  return (
    <>
      {sp.ok ? <p className="ok card">{String(sp.ok)}</p> : null}
      {sp.error ? <p className="error">{String(sp.error)}</p> : null}

      {pending.map((w) => (
        <WeekForm key={w} weekStart={w} row={rows.find((r) => r.weekStart === w)} settings={settings} overdue={isOverdue(w, now, tz)} mdNow={mdNow} />
      ))}

      {months[0] && <MonthSummary m={months[0]} roas={monthRoas(rows, months[0].month)} />}

      {links.length > 0 && (
        <div className="mk-links">
          <span className="muted small">Tools:</span>
          {links.map((l) => (
            <a key={l.url} className="button secondary small-btn" href={l.url} target="_blank" rel="noopener noreferrer">
              {l.label} ↗
            </a>
          ))}
        </div>
      )}

      <h2>Weekly results</h2>
      <p className="muted small">
        What matters: marketing cost under <strong>{TARGET_PCT * 100}% of retail sales</strong>, cost per new customer (CAC) under{" "}
        <strong>${TARGET_CAC}</strong>, ad ROAS {TARGET_ROAS}+. Green is on target, red is a miss. Each month&apos;s bonus is 1% of
        (month retail sales − month marketing cost); a week counts in the month its Thursday falls in.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No weeks yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="grid compact mk-history">
            <thead>
              <tr className="mk-groups">
                <th />
                <th colSpan={4} className="mk-key">Results</th>
                <th colSpan={3}>Customers</th>
                <th colSpan={5}>Content</th>
                <th colSpan={5}>Spend</th>
                <th />
              </tr>
              <tr>
                <th>Week</th>
                <th className="num mk-key">Retail sales</th><th className="num mk-key">Marketing cost</th><th className="num mk-key">% of sales</th><th className="num mk-key">CAC</th>
                <th className="num">1st-time</th><th className="num">Orders</th><th className="num">AOV</th>
                <th className="num">Reels</th><th className="num">Photos</th><th className="num">Emails</th><th className="num">FB reach</th><th className="num">IG reach</th>
                <th className="num">Ad spend</th><th className="num">ROAS</th><th className="num">MD</th><th className="num">Hardware</th><th className="num">Talent & other</th>
                <th>Status</th>
              </tr>
            </thead>
            {months.map((m) => (
              <tbody key={m.month}>
                <tr className="mk-month">
                  <td>
                    <strong>{monthLabel(m.month)}</strong>
                    {m.complete ? null : <span className="muted small"> · in progress</span>}
                  </td>
                  <td className="num">{usd(m.sales)}</td>
                  <td className="num">{usd(m.cost)}</td>
                  <td className={`num ${m.sales && m.cost / m.sales >= TARGET_PCT ? "mk-miss" : "mk-hit"}`}>{m.sales ? `${((m.cost / m.sales) * 100).toFixed(1)}%` : "–"}</td>
                  <td colSpan={15}>
                    <span className="mk-bonus">{usd(m.bonus)}</span> <span className="muted small">bonus{m.complete ? "" : " so far"}</span>
                  </td>
                </tr>
                {rows
                  .filter((r) => weekMonth(String(r.weekStart)) === m.month)
                  .map((r) => (
                    <HistoryRow key={String(r.weekStart)} r={r} mdNow={mdNow} isAdmin={isAdmin} />
                  ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </>
  );
}

/** The current month at a glance: bonus so far, and the two targets that drive it. */
function MonthSummary({ m, roas }: { m: MonthTotal; roas: number | null }) {
  const pct = m.sales ? m.cost / m.sales : null;
  return (
    <div className="mk-summary card">
      <div>
        <span>{monthLabel(m.month)} bonus{m.complete ? "" : " so far"}</span>
        <strong className="mk-bonus big">{usd(m.bonus)}</strong>
      </div>
      <div>
        <span>Retail sales</span>
        <strong>{usd(m.sales)}</strong>
      </div>
      <div>
        <span>Marketing cost</span>
        <strong>{usd(m.cost)}</strong>
      </div>
      <div>
        <span>Ad ROAS (target {TARGET_ROAS}+)</span>
        <strong className={`mk-roas-big ${roas === null ? "" : roas >= TARGET_ROAS ? "mk-hit-text" : "mk-miss-text"}`}>{roas === null ? "–" : roas.toFixed(1)}</strong>
      </div>
      <div>
        <span>% of sales (target &lt; {TARGET_PCT * 100}%)</span>
        <strong className={pct !== null && pct >= TARGET_PCT ? "mk-miss-text" : "mk-hit-text"}>{pct === null ? "–" : `${(pct * 100).toFixed(1)}%`}</strong>
      </div>
    </div>
  );
}

/** The month's ad ROAS: each week's ROAS weighted by its ad spend (a plain average when there's no spend). */
function monthRoas(rows: Values[], month: string): number | null {
  const weeks = rows.filter((r) => weekMonth(String(r.weekStart)) === month && num(r.roas) !== null);
  if (!weeks.length) return null;
  const spend = weeks.reduce((s, r) => s + (num(r.adSpend) ?? 0), 0);
  if (spend > 0) return weeks.reduce((s, r) => s + num(r.roas)! * (num(r.adSpend) ?? 0), 0) / spend;
  return weeks.reduce((s, r) => s + num(r.roas)!, 0) / weeks.length;
}

function HistoryRow({ r, mdNow, isAdmin }: { r: Values; mdNow: number; isAdmin: boolean }) {
  const d = derive(r, mdNow);
  const start = String(r.weekStart);
  const roas = num(r.roas);
  return (
    <tr>
      <td title={weekLabel(start)}>W{isoWeek(start).week} · {shortDate(start)}</td>
      <td className="num">{money(num(r.retailSales))}</td>
      <td className="num">{money(d.totalCost)}</td>
      <td className={`num ${d.pctOfSales === null ? "" : d.pctOfSales >= TARGET_PCT ? "mk-miss" : "mk-hit"}`}>{d.pctOfSales === null ? "–" : `${(d.pctOfSales * 100).toFixed(1)}%`}</td>
      <td className={`num ${d.cac === null ? "" : d.cac >= TARGET_CAC ? "mk-miss" : "mk-hit"}`}>{money(d.cac)}</td>
      <td className="num muted">{count(r.firstTimeCustomers)}</td>
      <td className="num muted">{count(r.retailOrders)}</td>
      <td className="num muted">{money(num(r.aov))}</td>
      <td className="num muted">{count(r.reels)}</td>
      <td className="num muted">{count(r.photos)}</td>
      <td className="num muted">{count(r.emails)}</td>
      <td className="num muted">{count(r.fbReach)}</td>
      <td className="num muted">{count(r.igReach)}</td>
      <td className="num muted">{money(num(r.adSpend))}</td>
      <td className={`num mk-roas ${roas === null ? "muted" : roas >= TARGET_ROAS ? "mk-hit" : "mk-miss"}`}>{roas === null ? "–" : roas.toFixed(1)}</td>
      <td className="num muted">{money(d.mdCost)}</td>
      <td className="num muted">{money(num(r.hardware))}</td>
      <td className="num muted">{money(num(r.talent))}</td>
      <td>
        {r.submittedAt ? (
          <span className="mk-status">
            <span className="pill pill-closed" title={`by ${r.submittedBy ?? ""}`}>Submitted</span>
            {isAdmin && (
              <form action={reopenWeek}>
                <input type="hidden" name="weekStart" value={start} />
                <PendingButton pendingText="Reopening…">Reopen</PendingButton>
              </form>
            )}
          </span>
        ) : (
          <span className="pill">Draft</span>
        )}
      </td>
    </tr>
  );
}

async function WeekForm({ weekStart, row, settings, overdue, mdNow }: { weekStart: string; row?: Values; settings: Record<string, string>; overdue: boolean; mdNow: number }) {
  let auto: RetailWeek | null = null;
  let autoError = "";
  try {
    auto = await shopifyWeek(weekStart, settings);
  } catch (e) {
    autoError = e instanceof Error ? e.message : String(e);
  }
  const shown: Values = { ...(row ?? {}), ...(auto ?? {}) };
  const d = derive({ ...shown, mdCost: null }, mdNow);
  const { week } = isoWeek(weekStart);
  return (
    <form action={saveWeek} id={`week-${weekStart}`} className={`card mk-week ${overdue ? "overdue" : ""}`}>
      <input type="hidden" name="weekStart" value={weekStart} />
      <h3>
        Week {week}: {weekLabel(weekStart)}
        <span className={overdue ? "mk-due late" : "mk-due"}>{overdue ? "Overdue: " : "Due "}Wed {shortDate(dueDate(weekStart))}, 4 pm</span>
      </h3>
      <div className="mk-auto">
        <div><span>Retail sales</span><strong>{money(num(shown.retailSales))}</strong></div>
        <div><span>Retail orders</span><strong>{count(shown.retailOrders)}</strong></div>
        <div><span>1st-time customers</span><strong>{count(shown.firstTimeCustomers)}</strong></div>
        <div><span>Average order value</span><strong>{money(num(shown.aov))}</strong></div>
        <div><span>MD role cost</span><strong>{usd(mdNow)}</strong></div>
      </div>
      <p className="muted small">
        {autoError ? `Couldn't read Shopify just now (${autoError}). ` : "From Shopify (retail orders only), refreshed again when you submit. "}
        Fill in the white boxes below.
      </p>
      <div className="mk-fields">
        {ENTERED_FIELDS.map((f) => (
          <label key={f.key}>
            {f.label}
            <input name={f.key} inputMode="decimal" defaultValue={row?.[f.key] == null ? "" : String(row[f.key])} />
          </label>
        ))}
        <label className="wide">
          Notes (optional)
          <textarea name="notes" rows={2} defaultValue={row?.notes == null ? "" : String(row.notes)} />
        </label>
      </div>
      {row && (
      <p className="muted small">
        As last saved: total cost {usd(d.totalCost)}, {d.pctOfSales === null ? "–" : `${(d.pctOfSales * 100).toFixed(1)}%`} of sales, CAC {money(d.cac)}.
      </p>
      )}
      <div className="actions">
        <button type="submit" name="intent" value="submit">Submit week</button>
        <button type="submit" name="intent" value="save" className="secondary">Save draft</button>
        <span className="muted small">Submitting locks the week and emails the summary.</span>
      </div>
    </form>
  );
}
