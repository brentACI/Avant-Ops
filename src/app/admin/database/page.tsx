import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { SettingsTabs } from "@/components/SettingsTabs";
import { RunJobButton } from "@/components/RunJobButton";
import { getCurrentUser } from "@/lib/user";
import { getSheetsOnlyDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { parseDbTables } from "@/lib/pg-transport";
import { MoveAllButton, SwitchTableButton } from "@/components/SwitchTableButton";
import { DB_TABLES } from "@/schema/db";
import { MIGRATIONS } from "@/db/migrations";
import { getPool, pgAvailable, PG_DB, PG_INSTANCE } from "@/lib/pg";
import { appliedMigrations, compareTable, type CompareResult } from "@/lib/pg-mirror";
import { pgTable } from "@/lib/pg-schema";

export const metadata: Metadata = { title: "Database" };

export default function DatabasePage() {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="database" />
      <h2>Database (Cloud SQL)</h2>
      <p className="muted">
        The app is moving from the Google Sheet to a PostgreSQL database, one table at a time. A table in the Sheet is copied
        into the database every morning (or with Copy now) and checked value by value. Once a table matches, Move to database
        makes the database its home: saves go there first, and the Sheet keeps an up-to-date copy you can still open. Every
        morning the Sheet copy of moved tables is refreshed from the database.
      </p>
      <Suspense fallback={<p className="muted">Checking the database…</p>}>
        <Status />
      </Suspense>
    </section>
  );
}

async function Status() {
  const user = await getCurrentUser("settings.edit");
  if (!user) return <p className="error">Only admins can see the database page.</p>;
  await connection();
  if (!pgAvailable()) return <p className="notice">The database isn&apos;t used in the demo.</p>;
  let version = "";
  let applied: string[] = [];
  const checks: Record<string, CompareResult | { error: string }> = {};
  let error = "";
  const sheets = getSheetsOnlyDb();
  const onDb = parseDbTables((await readSettings(sheets).catch(() => ({ values: {} as Record<string, string> }))).values["db.tables"]);
  try {
    const pool = await getPool();
    version = String((await pool.query<{ v: string }>("select current_setting('server_version') as v")).rows[0].v);
    applied = await appliedMigrations(pool);
    await Promise.all(
      DB_TABLES.map(async (t) => {
        checks[t.name] = await compareTable(pool, sheets, t).catch((e) => ({ error: e instanceof Error ? e.message : String(e) }));
      }),
    );
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const pending = MIGRATIONS.filter((m) => !applied.includes(m.id));
  return (
    <>
      <div className="kpis">
        <div className={`kpi ${error ? "alert" : "good"}`}>
          <span className="kpi-label">Connection</span>
          <strong className="kpi-value">{error ? "Can't connect" : "Connected"}</strong>
          <span className="kpi-note">{error || `PostgreSQL ${version} · ${PG_INSTANCE} · ${PG_DB}`}</span>
        </div>
        <div className={`kpi ${pending.length ? "alert" : "good"}`}>
          <span className="kpi-label">Migrations</span>
          <strong className="kpi-value">{applied.length}/{MIGRATIONS.length}</strong>
          <span className="kpi-note">{pending.length ? `To run: ${pending.map((m) => m.id).join(", ")} (Copy now runs them)` : "Up to date"}</span>
        </div>
        <div className="kpi">
          <span className="kpi-label">Living in the database</span>
          <strong className="kpi-value">{onDb.size}/{DB_TABLES.length - 1}</strong>
          <span className="kpi-note">Settings always stays in the Sheet</span>
        </div>
      </div>
      <div className="card">
        <p><strong>Copy now:</strong> runs any new migrations, copies every Sheet table into the database, and refreshes the Sheet copy of moved tables.</p>
        <RunJobButton job="db-mirror" emails={false} />
      </div>
      {!error && DB_TABLES.length - 1 - onDb.size > 0 && (
        <div className="card">
          <p><strong>Copy and move all:</strong> copies every table still in the Sheet fresh, checks the values match, and moves it. Users goes last. Anything that doesn&apos;t match stays put and is listed.</p>
          <MoveAllButton count={DB_TABLES.length - 1 - onDb.size} />
        </div>
      )}
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>Table</th><th>Lives in</th><th className="num">Sheet rows</th><th className="num">Database rows</th><th>Values</th><th></th></tr>
          </thead>
          <tbody>
            {DB_TABLES.map((t) => {
              const c = checks[t.name];
              const moved = onDb.has(t.name);
              const ok = c && !("error" in c) && c.differences === 0;
              return (
                <tr key={t.name}>
                  <td>{t.tab}<div className="muted small">{pgTable(t)}</div></td>
                  <td>{moved ? <span className="pill pill-ok">Database</span> : <span className="pill">Sheet</span>}</td>
                  <td className="num">{c && !("error" in c) ? c.sheetRows : "?"}</td>
                  <td className="num">{c && !("error" in c) ? c.dbRows : "–"}</td>
                  <td className="wrap small">
                    {!c ? "" : "error" in c ? <span className="fail">{c.error}</span> : ok ? <span className="pill pill-ok">All values match</span> : (
                      <>
                        <span className="pill pill-canceled">{c.differences} difference{c.differences === 1 ? "" : "s"}</span>
                        <ul className="small">{c.examples.map((x) => <li key={x}>{x}</li>)}</ul>
                        {!moved && <span className="muted">Copy now, then check again. If it still differs, a value doesn&apos;t fit its column.</span>}
                      </>
                    )}
                  </td>
                  <td>
                    {t.name === "Settings" || error ? null : moved ? (
                      <SwitchTableButton table={t.name} tab={t.tab} to="sheet" />
                    ) : (
                      <SwitchTableButton table={t.name} tab={t.tab} to="database" disabled={!ok} why={ok ? undefined : "Values must match first"} />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
