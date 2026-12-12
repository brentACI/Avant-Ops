/**
 * The scheduled jobs, replacing the old Apps Script time-driven triggers.
 * Each run is recorded in the "Job Runs" tab. They run from:
 * - Cloud Scheduler → Cloud Run job `avant-ops-jobs` (scripts/jobs.ts), on a schedule
 * - the Jobs page (/admin/jobs), "Run now"
 */
import { jobRuns, SETTING_DEFS } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import type { Mailer } from "../mail";
import type { ShopifyClient } from "../shopify";
import { syncInventory } from "./sync-inventory";
import { dailyReportJob, monthlyReportDone, monthlyReportJob, weeklyReportJob } from "./report";
import { trackSamples } from "./sales-samples";
import { marketingReminder } from "./marketing-reminder";
import { syncWholesale } from "./wholesale-sync";
import { vatDone, vatExportJob } from "./vat-export";
import type { CsMail } from "../cs/gmail";
import type { AskJson } from "../cs/claude";
import type { FileStore } from "../files";
import { alertJobFailed, alertOnChange, failingFromSummary, runChecks, summarize, type CheckDeps } from "../connections";
import { readSettings } from "../records";
import type { BackupStore } from "../backup";

/**
 * Where error alerts go: Settings → alerts, or the built-in default (admin@) when the settings can't be
 * read. That is exactly when an alert matters most (the database is down), so it must never come back empty.
 */
export async function alertTo(db: SheetsDb): Promise<string[]> {
  const fallback = String(SETTING_DEFS.find((d) => d.key === "alerts.to")?.default ?? "");
  const raw = await readSettings(db).then((s) => String(s.values["alerts.to"] ?? ""), () => fallback);
  const list = (raw || fallback)
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter((e) => e.includes("@"));
  return list.length ? list : fallback.split(/[,;\s]+/).filter((e) => e.includes("@"));
}

/** True if the last logged run of this job failed (so its failure was already emailed). */
export async function previouslyFailed(db: SheetsDb, job: string): Promise<boolean> {
  try {
    const runs = (await db.readTableIfExists(jobRuns)).filter((r) => r.values.job === job);
    const last = runs.sort((a, b) => String(b.values.startedAt).localeCompare(String(a.values.startedAt)))[0];
    return last?.values.status === "Failed";
  } catch {
    return false;
  }
}

async function connectionCheck(deps: JobDeps): Promise<string> {
  if (!deps.checks) throw new Error("Connection check isn't set up in this runner.");
  const results = await runChecks(deps.checks());
  const runs = await deps.db.readTableIfExists(jobRuns);
  const prev = runs.filter((r) => r.values.job === "connection-check").sort((a, b) => String(b.values.startedAt).localeCompare(String(a.values.startedAt)))[0];
  let note = "";
  try {
    const sent = await alertOnChange(results, failingFromSummary(String(prev?.values.summary ?? "")), deps.alertMailer ?? deps.mailer, await alertTo(deps.db), process.env.APP_URL);
    if (sent === "sent") note = " Alert emailed.";
  } catch (e) {
    note = ` Couldn't email the alert: ${e instanceof Error ? e.message : String(e)}`;
  }
  // iPhone app digests (roadmap 28) ride on this hourly run, so they need no schedule of their own.
  const { runDigests } = await import("../phone/digest");
  const digest = await runDigests(deps.db).catch((e) => `Phone digests failed: ${e instanceof Error ? e.message : String(e)}`);
  return `${summarize(results)}${note} ${digest}`;
}

export const JOBS = {
  "sync-inventory": {
    title: "Sync Shopify inventory",
    schedule: "Daily, 1:00 AM",
    text: "Stock at both warehouses and 90-day fulfilled sales per SKU, into the Shopify Inventory tab.",
  },
  "daily-report": {
    title: "Daily sales report",
    schedule: "Daily, 4:00 AM",
    text: "Yesterday and last 7 days, retail vs wholesale, top sellers, late orders, low stock. Shown on the home screen and emailed.",
  },
  "weekly-report": {
    title: "Weekly retail report",
    schedule: "Mondays, 6:00 AM",
    text: "Last Monday–Sunday: top 10 retail products, US/EU split, change vs the week before. Emailed.",
  },
  "monthly-report": {
    title: "Monthly report (draft)",
    schedule: "Daily, 4:00 AM, until last month's report exists",
    text: "Builds last month's report as a Draft: retail sales by product with gross profit share, US vs EU, top categories, 12 months vs last year. Add the key takeaways and mark it final on Finance → Monthly report, which emails it.",
  },
  "cs-triage": {
    title: "Customer service triage",
    schedule: "Every 5 min, 6:00 AM–10:55 PM",
    text: "New customer emails (Support, Orders@, spam) become desk tickets with a draft reply and proposed actions. Then My Gmail sorts the rest of the inbox. Nothing is sent.",
  },
  "connection-check": {
    title: "Connection check",
    schedule: "Hourly, at :05",
    text: "Tests every connection (Sheets, Shopify, Claude, Gmail, jobs) and emails the alert address once when one stops working.",
  },
  "phone-digest": {
    title: "iPhone digest notifications",
    schedule: "Hourly, at :05 (with the connection check)",
    text: "Sends each signed-in iPhone its digest at the times its owner picked in the app: what's red in the menu and, first thing, yesterday's sales. Run now sends one to every phone right away, as a test.",
  },
  "sync-wholesale": {
    title: "Wholesale ↔ Shopify customers",
    schedule: "Daily, 4:00 AM",
    text: "Links each shop on the Wholesale tab to its Shopify customer (orders, spend), marks wholesale customers with orders Active Account, and adds wholesale-tagged Shopify customers that aren't on the list.",
  },
  "sales-samples": {
    title: "Sample box tracking",
    schedule: "Daily, 4:00 AM",
    text: "Checks each wholesale sample order in Shopify; when one is delivered, the shop's follow-up email comes due on the Wholesale tab.",
  },
  "marketing-reminder": {
    title: "Marketing week reminder",
    schedule: "Mon and Wed, 4:00 AM",
    text: "Emails everyone with the Marketing role when last week's numbers are waiting: Monday when the week opens, Wednesday (due 4 pm) if still not submitted. Run now sends it any day weeks are waiting.",
  },
  "vat-export": {
    title: "Monthly VAT export",
    schedule: "Daily, 4:00 AM, until last month's CSV is emailed",
    text: "Last month's NL-fulfilled orders with their VAT invoice numbers, as a CSV, emailed to Settings → Monthly VAT export. Run now sends it again.",
  },
  "db-mirror": {
    title: "Copy to the database",
    schedule: "Daily, 4:00 AM",
    text: "Copies every table that still lives in the Google Sheet into the Cloud SQL database (replacing yesterday's copy). Tables already moved to the database are copied the other way, so the Sheet stays a faithful, readable copy.",
  },
  "fulfillment-orders": {
    title: "Fulfillment orders from Shopify",
    schedule: "Daily, 4:00 AM",
    text: "Saves this year's and last year's Shopify orders (subtotal, shipping and duties collected, country, warehouse, shipped) for Finance → Fulfillment costs, so that page opens fast. Read only in Shopify. Sync now on that page runs it too.",
  },
  "import-3pl-invoices": {
    title: "Import warehouse invoices (NL and US)",
    schedule: "Daily, 4:00 AM",
    text: "Reads new 3PL Service Netherlands invoice emails (XML, or the PDF read by Claude, plus the per-order billing files) the US warehouse's weekly Bill.com bills (CSV), and the fulfillment CSVs OTW emails (any column layout) into Finance → Fulfillment costs. A CSV it can't read fails the job (kept in Gmail, listed here) so nothing is dropped. Read only in Gmail.",
  },
  "shiphero-po-sync": {
    title: "ShipHero PO sync",
    schedule: "Daily, 4:00 AM",
    text: "Reads each open PO sent to ShipHero and records US units received, Received lines, and the tracking number on the PO timeline. Read only in ShipHero. With instant receipts on (Settings → Connections), ShipHero also triggers this for one PO the moment it changes; the daily run catches anything missed.",
  },
  "tracking-sync": {
    title: "Package tracking (17TRACK)",
    schedule: "Daily, 4:00 AM (updates also arrive live)",
    text: "Starts following tracking numbers on open POs, then re-reads any number 17TRACK hasn't pushed an update for in 6 hours. Read only in 17TRACK, except registering new numbers.",
  },
  backup: {
    title: "Off-site backup",
    schedule: "4:00 AM, every 14 days",
    text: "Copies every app table into a dated Google Sheet, and Shopify products, customers, orders and inventory into CSV files, in the Shared drive \"Avant HQ backups\". Keeps the newest 12 copies. Read only everywhere else.",
  },
  "wise-sync": {
    title: "Wise payments check",
    schedule: "Daily, 4:00 AM",
    text: "Adds a bill for any 3PL NL invoice that doesn't have one yet, then reads each Wise draft's status: paid ones are marked Paid (a PO deposit or balance also goes on the PO timeline), cancelled ones go back to To pay. Read only in Wise; it never pays anything.",
  },
  royalties: {
    title: "Monthly royalties",
    schedule: "Daily, 4:00 AM (works once per month)",
    text: "After a month ends, works out each license deal's royalty for that month (Finance → Licensing) and adds it to Invoices to pay with the reconciliation. Read only in Shopify.",
  },
  "qb-transactions": {
    title: "QuickBooks transactions",
    schedule: "Daily, 4:00 AM",
    text: "Reads QuickBooks: learns from every categorized transaction (all years, weekly), finds bank and card transactions still in an uncategorized account, and suggests a category for each (past payees first, then Claude). Read only in QuickBooks: categories are written only when someone approves them on Finance → Transactions.",
  },
  morning: {
    title: "Morning run (sync, daily report, wholesale, sample tracking, ShipHero POs, package tracking, 3PL invoices, fulfillment orders, royalties, Wise check, QuickBooks transactions, VAT, monthly report draft, database copy, backup when due)",
    schedule: "Daily, 4:00 AM",
    text: "Runs the sync first so the report's stock numbers are fresh, then syncs the Wholesale tab with Shopify customers, checks sample deliveries and sends last month's VAT export if it hasn't gone yet.",
  },
} as const;
export type JobName = keyof typeof JOBS;

export function isJobName(s: string): s is JobName {
  return s in JOBS;
}

export interface JobDeps {
  db: SheetsDb;
  shopify: () => ShopifyClient;
  mailer: Mailer | null;
  /** The desk's mailbox and Claude, for cs-triage. */
  deskMail?: () => CsMail;
  ask?: AskJson;
  /** File storage (brand logos for donation replies, reply attachments). */
  files?: () => FileStore | null;
  /** Sends error alerts (always on, even when a manual run skips the report email). */
  alertMailer?: Mailer | null;
  checks?: () => CheckDeps;
  /** Where off-site backups go (the Shared drive). */
  backupStore?: () => BackupStore;
  /** ShipHero GraphQL (reads, and PO creation from the PO page only). */
  shiphero?: <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;
  /** Claude reading a PDF (3PL invoices without XML). */
  readPdf?: (system: string, prompt: string, pdf: Buffer) => Promise<unknown>;
  /** Wise (Finance → Invoices & payments): null when no token is pasted. Reads and drafts only. */
  wise?: () => Promise<{ client: import("../wise").WiseClient } | null>;
  /** The po@ mailbox (never support@), for royalty statements. Null until PO_MAIL_FROM is set. */
  poMailer?: Mailer | null;
  /** QuickBooks for Finance → Transactions (tests and demo; the real client otherwise). */
  qb?: () => import("../qb-transactions").QbApi;
  /** 17TRACK (live package tracking): null until the API key is pasted. */
  track17?: () => Promise<import("../track17").Track17Client | null>;
  /**
   * Takes this job's run-at-a-time lock: a release function, or null when another run holds it.
   * Unset (tests, demo) = no lock. If taking the lock itself fails, the job runs anyway.
   */
  lock?: (job: JobName) => Promise<(() => Promise<void>) | null>;
}

/** When the last backup was saved, from the Job Runs log (it can run alone or inside the morning run). */
export async function lastBackupAt(db: SheetsDb): Promise<string | null> {
  const runs = (await db.readTableIfExists(jobRuns)).map((r) => r.values).filter((v) => String(v.summary ?? "").includes(`Saved "Avant HQ backup`));
  return runs.map((v) => String(v.startedAt)).sort().pop() ?? null;
}

async function runOnce(name: Exclude<JobName, "morning">, deps: JobDeps, inMorning = false): Promise<string> {
  switch (name) {
    case "sync-inventory":
      return syncInventory(deps.db, deps.shopify());
    case "daily-report":
      return dailyReportJob(deps.db, deps.shopify(), deps.mailer);
    case "monthly-report":
      return monthlyReportJob(deps.db, deps.shopify());
    case "weekly-report":
      return weeklyReportJob(deps.db, deps.shopify(), deps.mailer);
    case "connection-check":
      return connectionCheck(deps);
    case "phone-digest": {
      const [{ runDigests }, { readDevices }] = await Promise.all([import("../phone/digest"), import("../phone/devices")]);
      const ids = (await readDevices(deps.db)).filter((r) => !r.values.signedOutAt && r.values.pushToken).map((r) => String(r.values.id));
      return runDigests(deps.db, { force: { deviceIds: ids } });
    }
    case "sync-wholesale":
      return syncWholesale(deps.db, deps.shopify());
    case "sales-samples":
      return trackSamples(deps.db, deps.shopify());
    case "marketing-reminder": {
      const [{ todayIso }, { reportTimeZone }] = await Promise.all([import("../forms"), import("../reports")]);
      if (!deps.mailer) return "Email isn't set up (MAIL_FROM), so no reminder was sent.";
      return marketingReminder(deps.db, deps.mailer, todayIso(reportTimeZone()), { force: !inMorning, appUrl: process.env.APP_URL });
    }
    case "vat-export":
      return vatExportJob(deps.db, deps.shopify(), deps.mailer);
    case "db-mirror": {
      const [{ getPool }, { mirrorAll }, { getSheetsOnlyDb }] = await Promise.all([import("../pg"), import("../pg-mirror"), import("../sheets")]);
      return (await mirrorAll(await getPool(), getSheetsOnlyDb())).summary;
    }
    case "backup": {
      if (!deps.backupStore) throw new Error("Backups aren't set up in this runner.");
      const { runBackup } = await import("../backup");
      const { todayIso } = await import("../forms");
      const { reportTimeZone } = await import("../reports");
      let shopify: ShopifyClient | null = null;
      try {
        shopify = deps.shopify();
      } catch {
        shopify = null;
      }
      return runBackup({ db: deps.db, shopify, store: deps.backupStore(), date: todayIso(reportTimeZone()) });
    }
    case "fulfillment-orders": {
      const [{ syncFulfillmentOrders }, { readSettings: rs }] = await Promise.all([import("../fulfillment"), import("../records")]);
      const tag = (await rs(deps.db)).values["vat.tag"] || "NL Fulfillment";
      return syncFulfillmentOrders(deps.db, deps.shopify(), String(tag));
    }
    case "import-3pl-invoices": {
      if (!deps.deskMail) throw new Error("Reading invoices needs the desk mailbox (Gmail).");
      const d = deps.deskMail();
      if (!d.attachmentsOf) throw new Error("This mailbox can't read attachments.");
      const [{ importNlInvoices, importUsBills }, { readSettings: rs }, { claudeConfigured, askClaudePdfJson }] = await Promise.all([import("../fulfillment"), import("../records"), import("../cs/claude")]);
      const settings = (await rs(deps.db)).values;
      const readPdf = deps.readPdf ?? ((await claudeConfigured().catch(() => false)) ? askClaudePdfJson : undefined);
      const mail = { search: (q: string, n: number) => d.search(q, n), thread: (t: string) => d.thread(t), files: (id: string) => d.attachmentsOf!(id) };
      const nl = await importNlInvoices({
        db: deps.db,
        mail,
        readPdf,
        billPayee: settings["wise.nlPayee"] || "3PL Service Netherlands B.V.",
        query: settings["fulfillment.nlQuery"] || "from:(klantmail.snelstart.nl OR 3plnl.com) has:attachment (invoice OR factuur)",
      });
      const us = await importUsBills({ db: deps.db, mail, query: settings["fulfillment.usQuery"] || 'from:hq.bill.com "OTW Shipping" filename:csv' });
      const { importUsFulfillmentCsvs, describeUnknown } = await import("../fulfillment-us-csv");
      const otw = await importUsFulfillmentCsvs({
        db: deps.db,
        mail,
        query: settings["fulfillment.usCsvQuery"] || "filename:(csv OR xlsx) (from:otwshipping.com OR subject:(OTW fulfillment)) -from:hq.bill.com",
        ignore: settings["fulfillment.usCsvIgnore"] ?? "",
      });
      const summary = `NL: ${nl} US: ${us} ${otw.summary}`;
      // A file nobody can read yet fails the job (Settings badge + one alert email) instead of being skipped.
      if (otw.unknown.length) throw new Error(`${summary} ${describeUnknown(otw.unknown)}`);
      return summary;
    }
    case "shiphero-po-sync": {
      const [{ syncShipheroPos }, { todayIso }, { reportTimeZone }] = await Promise.all([import("./shiphero-sync"), import("../forms"), import("../reports")]);
      const gql = deps.shiphero ?? (await import("../shiphero")).shipheroGraphql;
      return syncShipheroPos(deps.db, gql, { by: "Scheduled job", today: todayIso(reportTimeZone()) });
    }
    case "tracking-sync": {
      const [{ trackingSync }, { todayIso }, { reportTimeZone }] = await Promise.all([import("../tracking"), import("../forms"), import("../reports")]);
      return trackingSync(deps.db, deps.track17 ? await deps.track17() : null, todayIso(reportTimeZone()));
    }
    case "wise-sync": {
      const [{ backfillNlBills, refreshFromWise }, { readSettings: rs }] = await Promise.all([import("../bills"), import("../records")]);
      const payee = (await rs(deps.db)).values["wise.nlPayee"] || "3PL Service Netherlands B.V.";
      const added = await backfillNlBills(deps.db, payee);
      const head = added ? `Added ${added} 3PL NL invoice${added === 1 ? "" : "s"} to Invoices to pay.` : "";
      const wise = deps.wise ? await deps.wise() : null;
      if (!wise) return `${head} Wise isn't connected (no API token), so drafts weren't checked.`.trim();
      const checked = await refreshFromWise(deps.db, wise.client, "wise@hq");
      const { sendRoyaltyStatements } = await import("../royalties");
      const sent = await sendRoyaltyStatements(deps.db, deps.poMailer ?? null, (await rs(deps.db)).values);
      return `${head} ${checked} ${sent}`.trim();
    }
    case "royalties": {
      const [{ monthlyRoyalties }, { todayIso }, { reportTimeZone }] = await Promise.all([import("../royalties"), import("../forms"), import("../reports")]);
      return monthlyRoyalties(deps.db, deps.shopify(), todayIso(reportTimeZone()));
    }
    case "qb-transactions": {
      const [{ syncQbTransactions }, { getQbApi }, { readSettings: rs, setSetting }, { todayIso }, { reportTimeZone }, { claudeConfigured }] = await Promise.all([
        import("../qb-transactions"),
        import("../qb-api"),
        import("../records"),
        import("../forms"),
        import("../reports"),
        import("../cs/claude"),
      ]);
      const ask = deps.ask && (process.env.DEMO_DATA === "1" || (await claudeConfigured().catch(() => false))) ? deps.ask : null;
      return syncQbTransactions({
        db: deps.db,
        qb: deps.qb ? deps.qb() : getQbApi(),
        ask,
        settings: (await rs(deps.db)).values,
        today: todayIso(reportTimeZone()),
        saveSetting: async (k, v) => {
          const { values, records } = await rs(deps.db);
          await setSetting(deps.db, "jobs@hq", k, v, values[k] ?? "", records);
        },
      });
    }
    case "cs-triage": {
      if (!deps.deskMail || !deps.ask) throw new Error("Customer service triage needs the desk mailbox and Claude.");
      const { triage } = await import("../cs/triage");
      const summary = await triage({ db: deps.db, shopify: deps.shopify, mail: deps.deskMail, ask: deps.ask, files: deps.files, track17: deps.track17 });
      // Then My Gmail sorts the rest of the same inbox (CS threads stay on the desk).
      const { runMyGmail } = await import("../my-gmail-run");
      const mine = await runMyGmail(deps.db, deps.deskMail(), deps.ask).catch((e) => `My Gmail failed: ${e instanceof Error ? e.message : String(e)}`);
      return `${summary} ${mine}`;
    }
  }
}

/**
 * Runs a job and logs it. Never throws: the result says how it went. `logged` is false when the Job Runs
 * row couldn't be written (then nothing in the app knows the run happened).
 */
export async function runJob(name: JobName, deps: JobDeps, trigger: string): Promise<{ ok: boolean; summary: string; logged: boolean }> {
  const started = new Date();
  let ok = true;
  let logged = false;
  let summary = "";
  // One run at a time per job (cs-triage every 5 minutes can outlast its slot; "Check inbox now" can
  // land on top of a scheduled run). The second one steps aside instead of doubling Claude calls and emails.
  const release = deps.lock ? await deps.lock(name).catch(() => () => Promise.resolve()) : () => Promise.resolve();
  // Nothing ran, so nothing to log or retry.
  if (!release) return { ok: true, summary: `Skipped: "${JOBS[name].title}" is already running.`, logged: true };
  try {
    ({ ok, summary, logged } = await runLogged(name, deps, started, trigger));
  } finally {
    await release().catch(() => undefined);
  }
  return { ok, summary, logged };
}

async function runLogged(name: JobName, deps: JobDeps, started: Date, trigger: string): Promise<{ ok: boolean; summary: string; logged: boolean }> {
  let ok = true;
  let logged = false;
  let summary: string;
  try {
    if (name === "morning") {
      const parts: string[] = [];
      const steps: Exclude<JobName, "morning">[] = ["sync-inventory", "daily-report", "sync-wholesale", "sales-samples", "marketing-reminder"];
      // Only when ShipHero tokens are pasted (a POs-only, read-only check there).
      const { shipheroConfigured } = await import("../shiphero");
      if (deps.shiphero || (await shipheroConfigured().catch(() => false))) steps.push("shiphero-po-sync");
      // After the ShipHero sync, so tracking numbers it just recorded are followed too.
      if (deps.track17 && (await deps.track17().catch(() => null))) steps.push("tracking-sync");
      if (deps.deskMail) steps.push("import-3pl-invoices");
      steps.push("fulfillment-orders");
      // After the invoice import, so new invoices are bills before the Wise check.
      steps.push("royalties", "wise-sync");
      // Only once QuickBooks is connected (reads; suggestions wait for someone to approve them).
      const { qbStatus } = await import("../quickbooks");
      if (deps.qb || (await qbStatus().catch(() => "no-keys")) === "connected") steps.push("qb-transactions");
      if (!(await vatDone(deps.db).catch(() => true))) steps.push("vat-export");
      if (!(await monthlyReportDone(deps.db).catch(() => true))) steps.push("monthly-report");
      // Last, so the copy has this morning's sync and sample updates.
      const { pgAvailable } = await import("../pg");
      if (pgAvailable()) steps.push("db-mirror");
      // Every other week, after everything else (it reads the freshest data).
      const { backupDue } = await import("../backup");
      if (deps.backupStore && backupDue(await lastBackupAt(deps.db).catch(() => null), new Date())) steps.push("backup");
      for (const step of steps) {
        try {
          parts.push(await runOnce(step, deps, true));
        } catch (e) {
          ok = false;
          parts.push(`${JOBS[step].title} failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      summary = parts.join(" ");
    } else {
      summary = await runOnce(name, deps);
    }
  } catch (e) {
    ok = false;
    summary = e instanceof Error ? e.message : String(e);
  }
  // Email once per failure: only when this job's previous run went fine (or it never ran).
  if (!ok && name !== "connection-check" && !(await previouslyFailed(deps.db, name))) {
    try {
      await alertJobFailed(name, summary, deps.alertMailer ?? deps.mailer, await alertTo(deps.db), process.env.APP_URL);
    } catch (e) {
      summary += ` (Alert email failed: ${e instanceof Error ? e.message : String(e)})`;
    }
  }
  try {
    await deps.db.ensureTables([jobRuns]);
    await deps.db.appendRows(jobRuns, [
      {
        startedAt: started.toISOString(),
        job: name,
        trigger,
        status: ok ? "OK" : "Failed",
        seconds: Math.round((Date.now() - started.getTime()) / 100) / 10,
        summary: summary.slice(0, 2000),
      },
    ]);
    logged = true;
  } catch (e) {
    summary += ` (Job Runs log failed: ${e instanceof Error ? e.message : String(e)})`;
  }
  return { ok, summary, logged };
}
