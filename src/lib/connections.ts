/**
 * Live checks of everything the app connects to, for Settings → Connections (green dots) and the
 * hourly "connection-check" job, which emails the alert address (default admin@avantclimbing.com)
 * once when something starts failing.
 */
import { jobRuns, settings } from "@/schema/db";
import type { SheetsDb } from "./sheets";
import type { ShopifyClient } from "./shopify";
import type { Mailer } from "./mail";

export type CheckState = "ok" | "warn" | "fail" | "off";

export interface DatabaseStatus {
  version: string;
  migrationsApplied: number;
  migrationsTotal: number;
  tablesOnDb: number;
  tablesTotal: number;
}

export interface CheckResult {
  id: string;
  name: string;
  state: CheckState;
  /** What the check found, in a sentence. */
  detail: string;
  /** What to do about it, when it isn't ok. */
  fix?: string;
}

export const SHOPIFY_SCOPES = [
  "read_products",
  "read_inventory",
  "write_inventory",
  "read_locations",
  "read_orders",
  "read_all_orders",
  "read_customers",
  "write_draft_orders",
  "write_order_edits",
  "write_orders",
];

export const DESK_LABELS = ["Support", "Orders@"];

export interface CheckDeps {
  db: SheetsDb;
  shopify: () => ShopifyClient;
  shopifyKeySet: () => Promise<boolean>;
  claudeKeySet: () => Promise<boolean>;
  claudePing: () => Promise<void>;
  /** Gets a Gmail token for the mailbox with the scope; returns the label names when listing labels. */
  gmail: (mailbox: string, scope: "send" | "modify") => Promise<string[] | void>;
  canStoreSecrets: () => Promise<boolean>;
  mailFrom: string | undefined;
  deskMailbox: string | undefined;
  /** Cloud SQL: null when it's turned off (demo, CLOUD_SQL_DISABLED); else a ping (a table count, or the full status). */
  database?: (() => Promise<number | DatabaseStatus>) | null;
  /** ShipHero: whether a token is saved, and a read-only ping (renews the access token if needed). */
  shiphero?: {
    configured: () => Promise<boolean>;
    ping: () => Promise<{ account: string; renewed: boolean; expiresAt: number | null }>;
    /** Instant receipts: the registered PO Update webhooks, where HQ wants them, and whether the signing secret is saved. */
    webhook?: () => Promise<{ registered: { url: string; enabled: boolean | null; health: string }[]; url: string; secretSet: boolean }>;
  };
  /** QuickBooks Online: setup state and a read-only ping returning the company name. */
  quickbooks?: { status: () => Promise<"no-keys" | "not-connected" | "connected">; ping: () => Promise<string> };
  /** Wise: whether a token is saved, and a read-only ping returning the profile it pays from. */
  wise?: { configured: () => Promise<boolean>; ping: () => Promise<string> };
  /** 17TRACK (live package tracking): whether the key is saved, and the plan's quota (read only). */
  track17?: { configured: () => Promise<boolean>; quota: () => Promise<{ total: number | null; used: number | null; remain: number | null }> };
  /** Apple push for the iPhone app's digests: the setup (or what's missing) and a check with Apple. */
  apns?: { config: () => Promise<string | null>; ping: () => Promise<{ ok: boolean; detail: string }> };
  now?: Date;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

async function check(id: string, name: string, fn: () => Promise<Omit<CheckResult, "id" | "name">>): Promise<CheckResult> {
  try {
    return { id, name, ...(await fn()) };
  } catch (e) {
    return { id, name, state: "fail", detail: msg(e) };
  }
}

/** Last run per job from the Job Runs tab. */
function lastRuns(rows: Record<string, unknown>[]) {
  const last: Record<string, { at: number; ok: boolean; summary: string }> = {};
  for (const r of rows) {
    const at = Date.parse(String(r.startedAt ?? ""));
    const job = String(r.job ?? "");
    if (!job || isNaN(at)) continue;
    if (!last[job] || at > last[job].at) last[job] = { at, ok: r.status === "OK", summary: String(r.summary ?? "") };
  }
  return last;
}

/** How often each scheduled job should run (hours), to spot a schedule that stopped. */
export const EXPECTED_EVERY_H: Record<string, number> = { morning: 26, "sync-inventory": 26, "daily-report": 26, "weekly-report": 24 * 8, "cs-triage": 10 };

export async function runChecks(d: CheckDeps): Promise<CheckResult[]> {
  const now = (d.now ?? new Date()).getTime();
  const out: CheckResult[] = [];

  out.push(
    await check("sheets", "Database (Google Sheets)", async () => {
      await d.db.readTable(settings);
      return { state: "ok", detail: "The Avant Ops Database sheet reads fine." };
    }),
  );

  out.push(
    await check("keys", "Key storage (Secret Manager)", async () =>
      (await d.canStoreSecrets())
        ? { state: "ok", detail: "The app can store new keys." }
        : {
            state: "warn",
            detail: "The app can't store keys yet, so the boxes below won't save.",
            fix: "One time, in Cloud Shell: gcloud projects add-iam-policy-binding avant-ops --member=serviceAccount:avant-ops-app@avant-ops.iam.gserviceaccount.com --role=roles/secretmanager.admin",
          },
    ),
  );

  out.push(
    await check("shopify", "Shopify", async () => {
      if (!(await d.shopifyKeySet())) return { state: "off", detail: "No Shopify token yet.", fix: "Paste the Shopify Admin API token below." };
      const r = await d.shopify().graphql<{ shop: { name: string }; currentAppInstallation: { accessScopes: { handle: string }[] } }>(
        `query ConnectionCheck { shop { name } currentAppInstallation { accessScopes { handle } } }`,
      );
      const have = new Set(r.currentAppInstallation.accessScopes.map((s) => s.handle));
      // write_x implies read_x in Shopify.
      const missing = SHOPIFY_SCOPES.filter((s) => !have.has(s) && !(s.startsWith("read_") && have.has(s.replace("read_", "write_"))));
      return missing.length
        ? { state: "warn", detail: `Connected to ${r.shop.name}, but the token is missing: ${missing.join(", ")}.`, fix: "In Shopify, add those scopes to the app, reinstall it, and paste the new token below if it changed." }
        : { state: "ok", detail: `Connected to ${r.shop.name}, with every scope the app uses.` };
    }),
  );

  out.push(
    await check("claude", "Claude (customer service drafts)", async () => {
      if (!(await d.claudeKeySet())) return { state: "off", detail: "No Claude API key yet.", fix: "Paste a key from console.anthropic.com below." };
      await d.claudePing();
      return { state: "ok", detail: "The key works." };
    }),
  );

  out.push(
    await check("gmail-send", "Email sending (reports, alerts)", async () => {
      if (!d.mailFrom) return { state: "off", detail: "No sending mailbox set (MAIL_FROM).", fix: "See docs/SETUP.md §7." };
      await d.gmail(d.mailFrom, "send");
      return { state: "ok", detail: `Sends as ${d.mailFrom}.` };
    }),
  );

  out.push(
    await check("gmail-desk", "Customer service inbox", async () => {
      if (!d.deskMailbox) return { state: "off", detail: "No desk mailbox set (CS_MAILBOX or MAIL_FROM).", fix: "See docs/SETUP.md §9." };
      let labels: string[];
      try {
        labels = (await d.gmail(d.deskMailbox, "modify")) ?? [];
      } catch (e) {
        return { state: "fail", detail: msg(e), fix: "Workspace admin console → Security → API controls → Domain-wide delegation: add https://www.googleapis.com/auth/gmail.modify to the app's entry." };
      }
      const missing = DESK_LABELS.filter((l) => !labels.includes(l));
      return missing.length
        ? { state: "warn", detail: `Reads ${d.deskMailbox}, but it has no ${missing.join(" or ")} label, so triage finds nothing there.` }
        : { state: "ok", detail: `Reads and replies from ${d.deskMailbox}.` };
    }),
  );

  if (d.database !== undefined) {
    const ping = d.database;
    out.push(
      await check("database", "Database (Cloud SQL)", async () => {
        if (!ping) return { state: "off", detail: "Turned off here (demo or CLOUD_SQL_DISABLED)." };
        const r = await ping();
        if (typeof r === "number") return { state: "ok", detail: `Connected to avant_hq with ${r} tables.` };
        const pending = r.migrationsTotal - r.migrationsApplied;
        const detail = `Connected (PostgreSQL ${r.version}). ${r.tablesOnDb} of ${r.tablesTotal} tables live in the database; the Google Sheet keeps a read-only copy, refreshed every morning.`;
        if (pending > 0) return { state: "warn", detail: `${detail} ${pending} new migration${pending === 1 ? "" : "s"} to run.`, fix: "They run by themselves on the next database use; reload this page in a minute." };
        if (r.tablesOnDb < r.tablesTotal) return { state: "warn", detail, fix: "HQ moves the rest by itself (at start-up and in the morning run). If this stays, a table has values that don't fit: the morning database copy on Scheduled jobs names it." };
        return { state: "ok", detail };
      }),
    );
  }

  if (d.shiphero) {
    const sh = d.shiphero;
    out.push(
      await check("shiphero", "ShipHero (US warehouse POs)", async () => {
        if (!(await sh.configured())) return { state: "off", detail: "No ShipHero tokens yet.", fix: "Paste the ShipHero access and refresh tokens below." };
        const r = await sh.ping();
        const exp = r.expiresAt ? ` Access token good until ${new Date(r.expiresAt).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium" })}.` : "";
        const base = `Connected as ${r.account}.${r.renewed ? " Renewed the access token just now." : ""}${exp} HQ only creates POs there, never touches products.`;
        if (!sh.webhook) return { state: "ok", detail: base };
        const w = await sh.webhook().catch((e) => ({ error: msg(e) }));
        if ("error" in w) return { state: "warn", detail: `${base} Couldn't read the instant receipts webhook: ${w.error}` };
        const mine = w.registered.find((x) => x.url === w.url);
        if (!w.registered.length) return { state: "warn", detail: `${base} Instant receipts are off, so POs update only in the morning sync.`, fix: "Click Turn on instant receipts under ShipHero below." };
        if (!mine) return { state: "warn", detail: `${base} ShipHero sends PO updates to ${w.registered[0].url}, not to HQ.`, fix: "Click Turn on instant receipts under ShipHero below to point it at HQ." };
        if (!w.secretSet) return { state: "warn", detail: `${base} The webhook is registered but HQ has no signing secret for it, so its calls are refused.`, fix: "Click Turn on instant receipts under ShipHero below (it registers again and saves a new secret)." };
        if (mine.enabled === false) return { state: "warn", detail: `${base} ShipHero has turned the instant receipts webhook off${mine.health ? ` (${mine.health.toLowerCase()})` : ""}.`, fix: "Click Turn on instant receipts under ShipHero below. The morning sync still catches everything." };
        if (/unhealthy/i.test(mine.health)) return { state: "warn", detail: `${base} ShipHero reports the instant receipts webhook as unhealthy (recent calls failed).`, fix: "Check Scheduled jobs for a failed ShipHero PO sync. The morning sync still catches everything." };
        return { state: "ok", detail: `${base} Instant receipts are on: POs update the moment the warehouse receives stock.` };
      }),
    );
  }

  if (d.wise) {
    const w = d.wise;
    out.push(
      await check("wise", "Wise (payments)", async () => {
        if (!(await w.configured())) return { state: "off", detail: "No Wise API token yet.", fix: "Paste a Wise API token below (Wise → Settings → Integrations and tools → API tokens)." };
        return { state: "ok", detail: `${await w.ping()} HQ only drafts transfers; you approve and pay each one in Wise.` };
      }),
    );
  }

  if (d.track17) {
    const t = d.track17;
    out.push(
      await check("track17", "17TRACK (live package tracking)", async () => {
        if (!(await t.configured())) return { state: "off", detail: "No 17TRACK API key yet, so tickets and POs show only what Shopify and the vendor say.", fix: "Paste the 17TRACK access key below, then put the webhook address (17TRACK section) into 17TRACK." };
        const q = await t.quota();
        const left = q.remain == null ? "" : ` ${q.remain.toLocaleString("en-US")} of ${q.total?.toLocaleString("en-US") ?? "?"} tracking numbers left on the plan.`;
        if (q.remain != null && q.remain <= 20)
          return { state: "warn", detail: `Connected, but almost out of quota.${left} New numbers can't be followed once it runs out.`, fix: "Buy more quota in the 17TRACK API dashboard (Billing)." };
        return { state: "ok", detail: `Connected.${left} Each new number HQ follows uses one; reading updates is free.` };
      }),
    );
  }

  if (d.quickbooks) {
    const qb = d.quickbooks;
    out.push(
      await check("quickbooks", "QuickBooks Online (Finance)", async () => {
        const st = await qb.status();
        if (st === "no-keys") return { state: "off", detail: "No QuickBooks app keys yet.", fix: "Paste the Client ID and Secret from developer.intuit.com below." };
        if (st === "not-connected") return { state: "warn", detail: "App keys saved, but not connected to your QuickBooks company yet.", fix: "Click Connect QuickBooks below and sign in to Intuit." };
        return { state: "ok", detail: `Connected to ${await qb.ping()}. Reads reports and transactions; writes only categories you approve on Finance → Transactions.` };
      }),
    );
  }

  if (d.apns) {
    const a = d.apns;
    out.push(
      await check("apns", "Apple push (iPhone app digests)", async () => {
        const missing = await a.config();
        if (missing) return { state: "off", detail: missing, fix: "docs/SETUP.md §18: create an Apple push key, paste it below, and fill in Settings → General, iPhone app." };
        const r = await a.ping();
        return r.ok ? { state: "ok", detail: r.detail } : { state: "fail", detail: r.detail, fix: "Check the Key ID and Team ID in Settings → General, iPhone app, or paste the .p8 key again." };
      }),
    );
  }

  out.push(
    await check("jobs", "Scheduled jobs", async () => {
      const last = lastRuns((await d.db.readTableIfExists(jobRuns)).map((r) => r.values));
      const failed = Object.entries(last).filter(([, r]) => !r.ok).map(([j]) => j);
      const stale = Object.entries(last)
        .filter(([j, r]) => r.ok && EXPECTED_EVERY_H[j] && now - r.at > EXPECTED_EVERY_H[j] * 3600_000)
        .map(([j]) => j);
      if (!Object.keys(last).length) return { state: "off", detail: "No job has run yet.", fix: "Set up the scheduler (docs/SETUP.md §8)." };
      if (failed.length) return { state: "fail", detail: `Last run failed: ${failed.join(", ")}. ${last[failed[0]].summary.slice(0, 200)}`, fix: "Open Scheduled jobs for details." };
      if (stale.length) return { state: "warn", detail: `Hasn't run lately: ${stale.join(", ")}.`, fix: "Check Cloud Scheduler (docs/SETUP.md §8)." };
      return { state: "ok", detail: "Every job's last run went fine." };
    }),
  );

  return out;
}

/** The ids of checks that are failing (off and warn don't alert). */
export const failing = (rs: CheckResult[]) => rs.filter((r) => r.state === "fail").map((r) => r.id);

/** Reads the failing ids out of a previous connection-check summary ("Failing: a, b."). */
export function failingFromSummary(summary: string | undefined): string[] {
  const m = String(summary ?? "").match(/Failing: ([^.]*)\./);
  return m ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
}

export function summarize(rs: CheckResult[]): string {
  const f = failing(rs);
  const ok = rs.filter((r) => r.state === "ok").length;
  return `${ok} of ${rs.length} connections OK. ${f.length ? `Failing: ${f.join(", ")}.` : "Nothing failing."}`;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Emails the alert address once when a connection starts failing (not again while it stays down, and not when it recovers). */
export async function alertOnChange(rs: CheckResult[], previous: string[], mailer: Mailer | null, to: string[], appUrl?: string): Promise<"sent" | "none" | "no-mailer"> {
  const now = failing(rs);
  const broke = now.filter((id) => !previous.includes(id));
  if (!broke.length) return "none";
  if (!mailer || !to.length) return "no-mailer";
  const name = (id: string) => rs.find((r) => r.id === id)?.name ?? id;
  const subject = `Avant HQ: ${broke.map(name).join(", ")} stopped working`;
  const rows = rs
    .map((r) => `<tr><td>${r.state === "ok" ? "🟢" : r.state === "fail" ? "🔴" : r.state === "warn" ? "🟡" : "⚪"}</td><td><b>${esc(r.name)}</b><br>${esc(r.detail)}${r.fix ? `<br><i>${esc(r.fix)}</i>` : ""}</td></tr>`)
    .join("");
  const html = `<p>A connection the app needs stopped working. You won't get another email about it unless it recovers and fails again.</p><table cellpadding="6">${rows}</table>${appUrl ? `<p><a href="${esc(appUrl)}/settings/connections">Open Settings → Connections</a></p>` : ""}`;
  await mailer.send({ to, subject, html });
  return "sent";
}

/** Email for a failed scheduled job. */
export async function alertJobFailed(job: string, summary: string, mailer: Mailer | null, to: string[], appUrl?: string): Promise<void> {
  if (!mailer || !to.length) return;
  await mailer.send({
    to,
    subject: `Avant HQ: job "${job}" failed`,
    html: `<p>The scheduled job <b>${esc(job)}</b> failed.</p><p>${esc(summary.slice(0, 1500))}</p>${appUrl ? `<p><a href="${esc(appUrl)}/admin/jobs">Open Scheduled jobs</a></p>` : ""}`,
  });
}
