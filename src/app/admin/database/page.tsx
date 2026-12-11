import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { SettingsTabs } from "@/components/SettingsTabs";
import { RunJobButton } from "@/components/RunJobButton";
import { getCurrentUser } from "@/lib/user";
import { getSheetsOnlyDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { readRouting } from "@/lib/pg-routing";
import { MoveAllButton, SwitchTableButton } from "@/components/SwitchTableButton";
import { DB_TABLES } from "@/schema/db";
import { MIGRATIONS } from "@/db/migrations";
import { getPool, pgAvailable, PG_DB, PG_INSTANCE } from "@/lib/pg";
import { appliedMigrations, pgCounts } from "@/lib/pg-mirror";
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
  // No Sheet reads here: comparing every table on each page load used up Google's per-minute read
  // quota (2026-12-11). Moving a table copies and checks it then.
  let counts: Awaited<ReturnType<typeof pgCounts>> = {};
  let error = "";
  const sheets = getSheetsOnlyDb();
  let onDb = new Set<string>();
  try {
    const pool = await getPool();
    version = String((await pool.query<{ v: string }>("select current_setting('server_version') as v")).rows[0].v);
    applied = await appliedMigrations(pool);
    onDb = await readRouting(pool, async () => (await readSettings(sheets)).values["db.tables"] ?? "");
    counts = await pgCounts(pool);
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
          <strong className="kpi-value">{onDb.size}/{DB_TABLES.length}</strong>
          <span className="kpi-note">The Sheet keeps a copy of every table</span>
        </div>
      </div>
      <div className="card">
        <p><strong>Copy now:</strong> runs any new migrations, copies every Sheet table into the database, and refreshes the Sheet copy of moved tables.</p>
        <RunJobButton job="db-mirror" emails={false} />
      </div>
      {!error && DB_TABLES.length - onDb.size > 0 && (
        <div className="card">
          <p><strong>Copy and move all:</strong> copies every table still in the Sheet fresh and moves it. Users and Settings go last. A table with values that don&apos;t fit stays put and is listed.</p>
          <MoveAllButton count={DB_TABLES.length - onDb.size} />
        </div>
      )}
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>Table</th><th>Lives in</th><th className="num">Database rows</th><th>Last copied</th><th></th></tr>
          </thead>
          <tbody>
            {DB_TABLES.map((t) => {
              const c = counts[t.name];
              const moved = onDb.has(t.name);
              return (
                <tr key={t.name}>
                  <td>{t.tab}<div className="muted small">{pgTable(t)}</div></td>
                  <td>{moved ? <span className="pill pill-ok">Database</span> : <span className="pill">Sheet</span>}</td>
                  <td className="num">{c ? c.rows.toLocaleString("en-US") : "–"}</td>
                  <td className="small">{moved ? "Lives here" : c?.copiedAt ? c.copiedAt.slice(0, 16).replace("T", " ") + " UTC" : "Not copied yet"}</td>
                  <td>
                    {error ? null : moved ? (
                      <SwitchTableButton table={t.name} tab={t.tab} to="sheet" />
                    ) : (
                      <SwitchTableButton table={t.name} tab={t.tab} to="database" />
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
