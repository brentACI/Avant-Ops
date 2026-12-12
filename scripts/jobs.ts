/**
 * Entry point for the Cloud Run job `avant-ops-jobs`. Cloud Scheduler starts
 * the job with one argument, the job name, e.g. `node jobs.cjs daily-report`.
 * Bundled by `npm run build:jobs` into dist/jobs.cjs (see Dockerfile).
 */
import { GcsFiles } from "@/lib/files";
import { isJobName, JOBS, runJob } from "@/lib/jobs";
import { GmailMailer } from "@/lib/mail";
import { createDb } from "@/lib/sheets";
import { createShopifyClient } from "@/lib/shopify";
import { GmailDesk } from "@/lib/cs/gmail";
import { askClaudeJson } from "@/lib/cs/claude";
import { checkDeps, getWise, jobLock } from "@/lib/services";
import { poMailbox } from "@/lib/po-mailbox";
import { DriveBackupStore } from "@/lib/backup";

async function main() {
  const asked = process.argv[2] ?? process.env.JOB ?? "";
  // The 4 AM scheduler entry (avant-ops-daily-report) starts the whole morning run: sync, daily report,
  // then wholesale, samples, marketing reminder, ShipHero POs, warehouse invoices, VAT, monthly report,
  // database copy and backup. Before this, only the daily report ran and the rest waited for "Run now".
  const name = asked === "daily-report" ? "morning" : asked;
  if (!isJobName(name)) {
    console.error(`Usage: node jobs.cjs <${Object.keys(JOBS).join("|")}>`);
    process.exit(2);
  }
  const noMail = process.argv.includes("--no-email");
  const { ok, summary, logged } = await runJob(
    name,
    { db: createDb(), shopify: () => createShopifyClient(), mailer: noMail ? null : new GmailMailer(), deskMail: () => new GmailDesk(), ask: askClaudeJson, files: () => (process.env.FILES_BUCKET ? new GcsFiles(process.env.FILES_BUCKET) : null), alertMailer: new GmailMailer(), checks: checkDeps, backupStore: () => new DriveBackupStore(), wise: getWise, poMailer: noMail ? null : poMailbox().ok ? new GmailMailer(poMailbox().address) : null, lock: jobLock() },
    "schedule",
  );
  console.log(JSON.stringify({ severity: ok ? "INFO" : "ERROR", job: name, message: summary }));
  // A failure the app already logged (and emailed once) exits 0: Cloud Run retries a failed execution
  // (--max-retries 1), and re-running the whole morning run would send the daily report and reminders
  // twice. Only a run that couldn't even be logged exits 1, so Cloud Run tries it once more.
  process.exit(ok || logged ? 0 : 1);
}

main();
