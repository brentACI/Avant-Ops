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
  type RetailWeek,
} from "@/lib/marketing";
import { SheetError } from "@/components/SheetError";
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

      {links.length > 0 && (
        <div className="mk-links">
          {links.map((l) => (
            <a key={l.url} className="button secondary" href={l.url} target="_blank" rel="noopener noreferrer">
              {l.label} ↗
            </a>
          ))}
        </div>
      )}

      {pending.map((w) => (
        <WeekForm key={w} weekStart={w} row={rows.find((r) => r.weekStart === w)} settings={settings} overdue={isOverdue(w, now, tz)} mdNow={mdNow} />
      ))}

      <h2>Monthly efficiency bonus</h2>
      <p className="muted">1% of (month retail sales − month marketing cost). A week counts toward the month its Thursday falls in.</p>
      {months.length === 0 ? (
        <p className="muted">No weeks yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="grid narrow">
            <thead>
              <tr><th>Month</th><th className="num">Weeks</th><th className="num">Retail sales</th><th className="num">Marketing cost</th><th className="num">Sales less marketing</th><th className="num">Bonus</th></tr>
            </thead>
            <tbody>
              {months.slice(0, 12).map((m) => (
                <tr key={m.month}>
                  <td>{monthLabel(m.month)}{m.complete ? "" : <span className="muted"> (in progress)</span>}</td>
                  <td className="num">{m.weeks}</td>
                  <td className="num">{usd(m.sales)}</td>
                  <td className="num">{usd(m.cost)}</td>
                  <td className="num">{usd(m.sales - m.cost)}</td>
                  <td className="num"><strong>{usd(m.bonus)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Weekly history</h2>
      <p className="muted">
        Targets: ROAS {TARGET_ROAS}+, marketing cost under {TARGET_PCT * 100}% of retail sales, CAC under ${TARGET_CAC}. Misses are in red.
      </p>
      {rows.length === 0 ? (
        <p className="muted">No weeks yet.</p>
      ) : (
        <div className="table-wrap">
          <table className="grid compact mk-history">
            <thead>
              <tr>
                <th>Week</th><th className="num">Retail sales</th><th className="num">1st-time customers</th><th className="num">AOV</th>
                <th className="num">Reels</th><th className="num">Photos</th><th className="num">Emails</th><th className="num">FB reach</th><th className="num">IG reach</th>
                <th className="num">Ad spend</th><th className="num">ROAS</th><th className="num">MD cost</th><th className="num">Hardware</th><th className="num">Talent & other</th>
                <th className="num">Total cost</th><th className="num">% of sales</th><th className="num">CAC</th><th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <HistoryRow key={String(r.weekStart)} r={r} mdNow={mdNow} isAdmin={isAdmin} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function HistoryRow({ r, mdNow, isAdmin }: { r: Values; mdNow: number; isAdmin: boolean }) {
  const d = derive(r, mdNow);
  const start = String(r.weekStart);
  const roas = num(r.roas);
  return (
    <tr>
      <td title={weekLabel(start)}>W{isoWeek(start).week} · {shortDate(start)}</td>
      <td className="num">{money(num(r.retailSales))}</td>
      <td className="num">{count(r.firstTimeCustomers)}</td>
      <td className="num">{money(num(r.aov))}</td>
      <td className="num">{count(r.reels)}</td>
      <td className="num">{count(r.photos)}</td>
      <td className="num">{count(r.emails)}</td>
      <td className="num">{count(r.fbReach)}</td>
      <td className="num">{count(r.igReach)}</td>
      <td className="num">{money(num(r.adSpend))}</td>
      <td className={`num ${roas !== null && roas < TARGET_ROAS ? "mk-miss" : ""}`}>{roas === null ? "–" : roas.toFixed(1)}</td>
      <td className="num">{money(d.mdCost)}</td>
      <td className="num">{money(num(r.hardware))}</td>
      <td className="num">{money(num(r.talent))}</td>
      <td className="num">{money(d.totalCost)}</td>
      <td className={`num ${d.pctOfSales !== null && d.pctOfSales >= TARGET_PCT ? "mk-miss" : "mk-hit"}`}>{d.pctOfSales === null ? "–" : `${(d.pctOfSales * 100).toFixed(1)}%`}</td>
      <td className={`num ${d.cac !== null && d.cac >= TARGET_CAC ? "mk-miss" : "mk-hit"}`}>{money(d.cac)}</td>
      <td>
        {r.submittedAt ? (
          <span className="mk-status">
            <span className="pill pill-closed" title={`by ${r.submittedBy ?? ""}`}>Submitted</span>
            {isAdmin && (
              <form action={reopenWeek}>
                <input type="hidden" name="weekStart" value={start} />
                <button type="submit" className="link-button">Reopen</button>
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
    <form action={saveWeek} className={`card mk-week ${overdue ? "overdue" : ""}`}>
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
