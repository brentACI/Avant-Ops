import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { SettingsTabs } from "@/components/SettingsTabs";
import { RunJobButton } from "@/components/RunJobButton";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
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
        The app is moving from the Google Sheet to a PostgreSQL database. For now the Sheet is still the live database: every
        morning (or with Copy now) all tables are copied into the database, so the two can be compared. Pages switch over to the
        database table by table once the copies match.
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
  let counts: Awaited<ReturnType<typeof pgCounts>> = {};
  let error = "";
  try {
    const pool = await getPool();
    version = String((await pool.query<{ v: string }>("select current_setting('server_version') as v")).rows[0].v);
    applied = await appliedMigrations(pool);
    counts = await pgCounts(pool);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const sheets = getDb();
  const sheetRows = Object.fromEntries(
    await Promise.all(DB_TABLES.map(async (t) => [t.name, await sheets.readTableIfExists(t).then((r) => r.length).catch(() => null)] as const)),
  );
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
      </div>
      <div className="card">
        <p><strong>Copy now:</strong> runs any new migrations, then replaces the database copy of every table with what the Sheet has now.</p>
        <RunJobButton job="db-mirror" emails={false} />
      </div>
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th>Table</th><th>Database name</th><th className="num">Sheet rows</th><th className="num">Database rows</th><th>Copied</th><th>Match</th></tr>
          </thead>
          <tbody>
            {DB_TABLES.map((t) => {
              const s = sheetRows[t.name];
              const d = counts[t.name];
              const same = d && s !== null && d.rows === s;
              return (
                <tr key={t.name}>
                  <td>{t.tab}</td>
                  <td className="muted small">{pgTable(t)}</td>
                  <td className="num">{s ?? "?"}</td>
                  <td className="num">{d ? d.rows : "–"}</td>
                  <td className="small">{d?.copiedAt ? d.copiedAt.replace("T", " ").slice(0, 16) + " UTC" : ""}</td>
                  <td>{!d ? <span className="muted">Not copied</span> : same ? <span className="pill pill-ok">Same count</span> : <span className="pill pill-canceled">Differs</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
