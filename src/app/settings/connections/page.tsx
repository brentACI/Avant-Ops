import { Suspense } from "react";
import { connection } from "next/server";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { SettingsTabs } from "@/components/SettingsTabs";
import { KeyForm } from "@/components/KeyForm";
import { RunJobButton } from "@/components/RunJobButton";
import { runChecks, type CheckResult } from "@/lib/connections";
import { checkDeps } from "@/lib/services";
import { getSecret, KEYS, PASTED_KEYS, secretInfo } from "@/lib/secrets";
import { webhookUrl } from "@/lib/tracking";
import { headers } from "next/headers";
import { qbRedirectUri, qbStatus } from "@/lib/quickbooks";
import { readSettings } from "@/lib/records";
import { getDb } from "@/lib/sheets";
import { shipheroWebhookUrl } from "@/lib/config";
import { ShipheroWebhookButtons } from "@/components/ShipheroWebhookButtons";

export const metadata: Metadata = { title: "Connections" };

export default function ConnectionsPage({ searchParams }: PageProps<"/settings/connections">) {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="connections" />
      <Suspense fallback={<p className="muted">Checking connections…</p>}>
        <Connections searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

const DOT: Record<CheckResult["state"], string> = { ok: "Working", warn: "Needs attention", fail: "Not working", off: "Not set up" };

async function Connections({ searchParams }: { searchParams: PageProps<"/settings/connections">["searchParams"] }) {
  await connection();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const user = await getCurrentUser("settings.edit");
  if (!user) return <p className="error">Only admins can see and change connections.</p>;
  const [results, info, s] = await Promise.all([
    runChecks(checkDeps()),
    Promise.all(PASTED_KEYS.map(async (k) => [k, await secretInfo(k)] as const)),
    readSettings(getDb()).catch(() => null),
  ]);
  const qb = await qbStatus().catch(() => "no-keys" as const);
  const track17Key = await getSecret("track17").catch(() => null);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "hq.avantclimbing.com"}`;
  const qbOk = one(sp.qbOk);
  const qbError = one(sp.qbError);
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

      <h2 id="database">Database (Cloud SQL)</h2>
      <div className="key-card">
        <p>
          <strong>Copy now:</strong> runs any new migrations and refreshes the Google Sheet copy of every table from the database.
          The morning run does this every day; use it after an update that adds a migration.
        </p>
        <RunJobButton job="db-mirror" emails={false} />
      </div>

      <h2 id="shiphero">ShipHero instant receipts</h2>
      <div className="key-card">
        <p>
          ShipHero tells HQ the moment a PO changes (units received, tracking added), and HQ updates the PO right away instead of
          waiting for the morning sync. HQ re-reads the PO from ShipHero itself and only ever writes POs there. Turning it on registers
          one webhook in ShipHero; doing it again replaces it.
        </p>
        <ShipheroWebhookButtons />
        <p className="muted small">
          ShipHero calls <code>{shipheroWebhookUrl()}</code> (the connector service, outside IAP). Every call must carry ShipHero&apos;s
          signature, so nobody else can use it.
        </p>
      </div>

      <h2 id="quickbooks">QuickBooks Online</h2>
      {qbOk && <p className="ok-text" role="status">QuickBooks is connected.</p>}
      {qbError && <p className="error-text" role="status">{qbError}</p>}
      <div className="key-card">
        {qb === "no-keys" ? (
          <p className="muted">Save the QuickBooks Client ID and Secret below first, then connect here.</p>
        ) : (
          <p>
            <a className="button" href="/api/quickbooks/connect">{qb === "connected" ? "Reconnect QuickBooks" : "Connect QuickBooks"}</a>{" "}
            <span className="muted small">{qb === "connected" ? "Connected. Reconnect only if it stops working." : "Opens Intuit's sign-in; pick the Avant company."}</span>
          </p>
        )}
        <p className="muted small">
          In the Intuit app (developer.intuit.com → your app → Settings → Redirect URIs, Production), add exactly:{" "}
          <code>{qbRedirectUri(origin)}</code>
        </p>
      </div>

      <h2 id="track17">17TRACK (live package tracking)</h2>
      <div className="key-card">
        {track17Key ? (
          <>
            <p>
              In the 17TRACK API dashboard → Settings → <strong>Webhook</strong>, pick version <strong>V2.4</strong> and paste this
              address, then Save. 17TRACK then sends each new scan to HQ as it happens:
            </p>
            <p><code style={{ wordBreak: "break-all" }}>{webhookUrl(track17Key)}</code></p>
            <p className="muted small">
              It contains a secret made from the API key, so treat it like a password. Pasting a new key below changes it; paste the new
              address in 17TRACK too. Without the webhook, tracking still updates every morning and when you press Refresh.
            </p>
          </>
        ) : (
          <p className="muted">Paste the 17TRACK access key below first; the webhook address to put in 17TRACK then shows here.</p>
        )}
        <p className="muted small">
          HQ follows the tracking numbers on desk tickets about shipped orders (last 60 days) and on open POs. Each new number uses one
          unit of the 17TRACK plan; status updates are free.
        </p>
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
