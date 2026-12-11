import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { SettingsTabs } from "@/components/SettingsTabs";
import { KeyForm } from "@/components/KeyForm";
import { RunJobButton } from "@/components/RunJobButton";
import { runChecks, type CheckResult } from "@/lib/connections";
import { checkDeps } from "@/lib/services";
import { KEYS, secretInfo, type KeyId } from "@/lib/secrets";
import { readSettings } from "@/lib/records";
import { getDb } from "@/lib/sheets";

export const metadata: Metadata = { title: "Connections" };

export default function ConnectionsPage() {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="connections" />
      <Suspense fallback={<p className="muted">Checking connections…</p>}>
        <Connections />
      </Suspense>
    </section>
  );
}

const DOT: Record<CheckResult["state"], string> = { ok: "Working", warn: "Needs attention", fail: "Not working", off: "Not set up" };

async function Connections() {
  await connection();
  const user = await getCurrentUser("settings.edit");
  if (!user) return <p className="error">Only admins can see and change connections.</p>;
  const [results, info, s] = await Promise.all([
    runChecks(checkDeps()),
    Promise.all((Object.keys(KEYS) as KeyId[]).map(async (k) => [k, await secretInfo(k)] as const)),
    readSettings(getDb()).catch(() => null),
  ]);
  const alertTo = s?.values["alerts.to"] || "nobody (set Alerts on the General tab)";
  return (
    <>
      <p className="muted">
        Everything the app connects to, checked live each time this page opens. The connection check also runs every hour and
        emails <strong>{alertTo}</strong> once when something stops working, not again while it stays down (change it under Alerts on the
        General tab).
      </p>
      <ul className="conn-list">
        {results.map((r) => (
          <li key={r.id} className={`conn-${r.state}`}>
            <span className="dot" aria-label={DOT[r.state]} title={DOT[r.state]} />
            <div>
              <strong>{r.name}</strong> <span className="muted small">{DOT[r.state]}</span>
              <div>{r.detail}</div>
              {r.fix && r.state !== "ok" && <div className="fix">{r.fix}</div>}
            </div>
          </li>
        ))}
      </ul>
      <div className="conn-actions">
        <span className="muted small">Run the hourly check now (it emails only about a new failure):</span> <RunJobButton job="connection-check" emails={false} />
      </div>

      <h2>API keys</h2>
      <p className="muted">
        Paste a key once. It&apos;s tested, then stored in Google Secret Manager, never in the sheets, and it can&apos;t be viewed
        here again. Replacing a key logs who did it (not the key) in the Change Log.
      </p>
      {info.map(([k, i]) => (
        <div key={k} className="key-card">
          <KeyForm id={k} label={KEYS[k].label} hint={KEYS[k].hint} isSet={i.set} />
          <p className="muted small">
            {i.set ? (i.updatedAt ? `Saved ${new Date(i.updatedAt).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" })} (Pacific).` : "Set on the server.") : "Not set."}
          </p>
        </div>
      ))}
    </>
  );
}
