/**
 * Menu badges (Brent, 2026-12-11): the left menu is the day's to-do list. Red = do this today, gray =
 * FYI. A main item adds up only its red counts; when every red badge is gone, the day's work is done.
 * Pure functions here; Nav.tsx reads the tables and calls them.
 */
import type { CellValue } from "@/schema/types";
import type { Ticket } from "./cs/types";
import { openTickets } from "./cs/triage";
import { eventsFor, lateSteps, milestoneDates, type PoEvent } from "./po-timeline";
import { periodOf, progress } from "./checklist";
import { failingFromSummary } from "./connections";

type Values = Record<string, CellValue>;

export type Tone = "red" | "gray";

/** Open tickets that need someone at the desk: anything not yet acted on. A ticket whose reply has gone out and only waits on the customer doesn't count. */
export function ticketsNeedingYou(tickets: Ticket[]): number {
  return openTickets(tickets).filter((t) => {
    const acts = t.actions ?? [];
    if (!acts.length) return true;
    if ((t.questions ?? []).length > (t.answers ?? []).length) return true;
    return acts.some((a) => !a.undone && a.state !== "done" && a.state !== "skipped");
  }).length;
}

/**
 * POs with a step to take today: no vendor confirmation 3+ days after sending, ready but not shipped,
 * shipped long ago but not received, or fully received and ready to close. Late arrival on its own isn't
 * an action. Balance payments are Finance's (see paymentsDue).
 */
/** POs with a step to take. `suggested` = POs with vendor-email updates waiting for Apply or Dismiss. */
export function poActions(poLines: Values[], events: PoEvent[], today: string, suggested: string[] = []): string[] {
  const byPo = new Map<string, Values[]>();
  for (const l of poLines) {
    const po = String(l.poNumber ?? "").trim();
    if (po) byPo.set(po, [...(byPo.get(po) ?? []), l]);
  }
  const out: string[] = [];
  for (const [po, lines] of byPo) {
    const statuses = lines.map((l) => String(l.status));
    if (statuses.every((s) => s === "Closed" || s === "Canceled")) continue;
    const readyToClose = statuses.includes("Received") && statuses.every((s) => s === "Received" || s === "Closed" || s === "Canceled");
    if (readyToClose || lateSteps(eventsFor(events, po), today).length || suggested.includes(po)) out.push(po);
  }
  return out.sort((a, b) => Number(a) - Number(b));
}

/** POs whose goods are ready (or shipped) and whose balance isn't recorded as paid. */
export function paymentsDue(poLines: Values[], events: PoEvent[]): string[] {
  const open = new Set(poLines.filter((l) => !["Closed", "Canceled", "Draft"].includes(String(l.status))).map((l) => String(l.poNumber)));
  return [...open].filter((po) => {
    const m = milestoneDates(eventsFor(events, po));
    return (m.Ready || m.Shipped) && !m["Balance paid"];
  });
}

/** Repeating checklists in Team Notes with steps left this cycle. One per checklist, however many steps it has. */
export function dueChecklists(notes: Values[], today: string): Values[] {
  return notes.filter((v) => {
    if (v.archivedAt || (v.repeats !== "Monthly" && v.repeats !== "Weekly")) return false;
    const p = progress(String(v.body ?? ""), periodOf(v.repeats, today, v.repeatOn));
    return p.total > 0 && p.done < p.total;
  });
}

/** 1 when last month's report is drafted but not marked final. */
export function reportToFinalize(reports: Values[], today: string): number {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - 1);
  const last = d.toISOString().slice(0, 7);
  return reports.some((r) => r.month === last && r.status === "Draft") ? 1 : 0;
}

const latestByJob = (runs: Values[]) => {
  const m = new Map<string, Values>();
  for (const r of runs) {
    const job = String(r.job ?? "");
    const had = m.get(job);
    if (!had || String(r.startedAt) > String(had.startedAt)) m.set(job, r);
  }
  return m;
};

/** Scheduled jobs whose latest run failed in the last 3 days (older failures are stale news). */
export function failedJobs(runs: Values[], now: Date): string[] {
  const since = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  return [...latestByJob(runs)].filter(([, r]) => r.status === "Failed" && String(r.startedAt) >= since).map(([j]) => j).sort();
}

/** Connections the hourly check last found failing. */
export function brokenConnections(runs: Values[]): string[] {
  const last = latestByJob(runs).get("connection-check");
  return last ? failingFromSummary(String(last.summary ?? "")) : [];
}
