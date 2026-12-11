/**
 * The scheduled jobs, replacing the old Apps Script time-driven triggers.
 * Each run is recorded in the "Job Runs" tab. They run from:
 * - Cloud Scheduler → Cloud Run job `avant-ops-jobs` (scripts/jobs.ts), on a schedule
 * - the Jobs page (/admin/jobs), "Run now"
 */
import { jobRuns } from "@/schema/db";
import type { SheetsDb } from "../sheets";
import type { Mailer } from "../mail";
import type { ShopifyClient } from "../shopify";
import { syncInventory } from "./sync-inventory";
import { dailyReportJob, weeklyReportJob } from "./report";
import type { CsMail } from "../cs/gmail";
import type { AskJson } from "../cs/claude";

export const JOBS = {
  "sync-inventory": {
    title: "Sync Shopify inventory",
    schedule: "Every night at 1:00 AM",
    text: "Stock at both warehouses and 90-day fulfilled sales per SKU, into the Shopify Inventory tab.",
  },
  "daily-report": {
    title: "Daily sales report",
    schedule: "Every day at 4:00 AM",
    text: "Yesterday and last 7 days, retail vs wholesale, top sellers, late orders, low stock. Shown on the home screen and emailed.",
  },
  "weekly-report": {
    title: "Weekly retail report",
    schedule: "Mondays at 6:00 AM",
    text: "Last Monday–Sunday: top 10 retail products, US/EU split, change vs the week before. Emailed.",
  },
  "cs-triage": {
    title: "Customer service triage",
    schedule: "Every 15 minutes, 6 AM to 10 PM",
    text: "New customer emails (Support, Orders@, spam) become desk tickets with a draft reply and proposed actions. Nothing is sent.",
  },
  morning: {
    title: "Morning run (sync, then daily report)",
    schedule: "Used by the scheduler",
    text: "Runs the sync first so the report's stock numbers are fresh.",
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
}

async function runOnce(name: Exclude<JobName, "morning">, deps: JobDeps): Promise<string> {
  switch (name) {
    case "sync-inventory":
      return syncInventory(deps.db, deps.shopify());
    case "daily-report":
      return dailyReportJob(deps.db, deps.shopify(), deps.mailer);
    case "weekly-report":
      return weeklyReportJob(deps.db, deps.shopify(), deps.mailer);
    case "cs-triage": {
      if (!deps.deskMail || !deps.ask) throw new Error("Customer service triage needs the desk mailbox and Claude.");
      const { triage } = await import("../cs/triage");
      return triage({ db: deps.db, shopify: deps.shopify, mail: deps.deskMail, ask: deps.ask });
    }
  }
}

/** Runs a job and logs it. Never throws: the result says how it went. */
export async function runJob(name: JobName, deps: JobDeps, trigger: string): Promise<{ ok: boolean; summary: string }> {
  const started = new Date();
  let ok = true;
  let summary: string;
  try {
    if (name === "morning") {
      const parts: string[] = [];
      for (const step of ["sync-inventory", "daily-report"] as const) {
        try {
          parts.push(await runOnce(step, deps));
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
  } catch (e) {
    summary += ` (Job Runs log failed: ${e instanceof Error ? e.message : String(e)})`;
  }
  return { ok, summary };
}
