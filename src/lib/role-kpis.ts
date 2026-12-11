/**
 * Home tiles for the desk, Marketing and Wholesale. Pure: the page reads the data and checks access
 * (each group shows only to people who can open that tab anyway).
 */
import type { CellValue } from "@/schema/types";
import type { Ticket } from "./cs/types";
import { NEEDS_OWNER_FLAG } from "./cs/types";
import { openTickets } from "./cs/triage";
import { dueDate, pendingWeeks, rollingWeeks, shortDate, TARGET_CAC, TARGET_PCT, TARGET_ROAS } from "./marketing";
import { isFollowUpDue, SETTLED_STATUSES } from "./sales";

type Values = Record<string, CellValue>;

export interface Tile {
  label: string;
  value: string;
  note: string;
  href: string;
  /** alert = needs doing, good = on target, none = neutral. */
  tone?: "alert" | "good";
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const daysBetween = (fromIso: string, now: Date) => Math.floor((now.getTime() - Date.parse(fromIso)) / 86_400_000);

export function deskTiles(all: Ticket[], now: Date): Tile[] {
  const open = openTickets(all);
  const needsOwner = open.filter((t) => t.flags?.includes(NEEDS_OWNER_FLAG));
  const ready = open.filter((t) => !t.flags?.includes(NEEDS_OWNER_FLAG) && !(t.questions?.length) && t.actions?.some((a) => a.state === "pending"));
  const ages = open.map((t) => (t.receivedAt ? daysBetween(t.receivedAt, now) : NaN)).filter(Number.isFinite);
  const oldest = ages.length ? Math.max(...ages) : null;
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const closed = all.filter((t) => t.status === "done" && t.closedAt && Date.parse(t.closedAt) >= weekAgo).length;
  const high = open.filter((t) => t.priority === "high").length;
  return [
    {
      label: "Open tickets",
      value: String(open.length),
      note: open.length ? `${high} high priority` : "Inbox zero",
      href: "/customerservice",
      tone: open.length ? "alert" : "good",
    },
    {
      label: "Ready to approve",
      value: String(ready.length),
      note: ready.length ? "Draft and actions ready, no open questions" : "Nothing waiting",
      href: "/customerservice",
      tone: ready.length ? "alert" : "good",
    },
    {
      label: "Waiting on Brent",
      value: String(needsOwner.length),
      note: needsOwner.length ? "Flagged for his answer" : "None flagged",
      href: "/customerservice",
      tone: needsOwner.length ? "alert" : "good",
    },
    {
      label: "Oldest open ticket",
      value: oldest == null ? "–" : plural(oldest, "day"),
      note: oldest == null ? "No open tickets" : "Since the customer wrote",
      href: "/customerservice",
      tone: oldest == null || oldest < 2 ? "good" : "alert",
    },
    { label: "Closed, last 7 days", value: String(closed), note: "Tickets done", href: "/customerservice" },
  ];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export function marketingTiles(rows: Values[], mdCostNow: number, today: string, overdue: (week: string) => boolean): Tile[] {
  const pending = pendingWeeks(rows, today);
  const late = pending.filter(overdue);
  const r = rollingWeeks(rows, mdCostNow);
  const span = r ? `Last ${plural(r.weeks, "submitted week")}` : "No weeks submitted yet";
  return [
    {
      label: "Weekly results",
      value: pending.length ? `${pending.length} to submit` : "Submitted",
      note: pending.length
        ? `${late.length ? "Overdue: " : "Due "}Wed ${shortDate(dueDate(pending[pending.length - 1]))}, 4 pm`
        : "Next due Wednesday, 4 pm",
      href: "/marketing",
      tone: late.length ? "alert" : pending.length ? undefined : "good",
    },
    {
      label: "Ad ROAS",
      value: r?.roas != null ? r.roas.toFixed(1) : "–",
      note: `${span} · target ${TARGET_ROAS}+`,
      href: "/marketing",
      tone: r?.roas == null ? undefined : r.roas >= TARGET_ROAS ? "good" : "alert",
    },
    {
      label: "Marketing cost, % of sales",
      value: r?.pctOfSales != null ? pct(r.pctOfSales) : "–",
      note: `${span} · target under ${pct(TARGET_PCT)}`,
      href: "/marketing",
      tone: r?.pctOfSales == null ? undefined : r.pctOfSales < TARGET_PCT ? "good" : "alert",
    },
    {
      label: "Cost per new customer",
      value: r?.cac != null ? `$${r.cac.toFixed(2)}` : "–",
      note: `${span} · target under $${TARGET_CAC}`,
      href: "/marketing",
      tone: r?.cac == null ? undefined : r.cac < TARGET_CAC ? "good" : "alert",
    },
  ];
}

export function wholesaleTiles(shops: Values[], today: string): Tile[] {
  const active = shops.filter((s) => s.status === "Active Account");
  const spend = active.reduce((t, s) => t + (Number(s.totalSpent) || 0), 0);
  const due = shops.filter((s) => isFollowUpDue(s, today));
  const working = shops.filter((s) => !SETTLED_STATUSES.has(String(s.status ?? "")) && s.status !== "Not Contacted");
  const samplesOut = shops.filter((s) => s.sampleSent && !s.sampleDelivered && !SETTLED_STATUSES.has(String(s.status ?? "")));
  const warm = shops.filter((s) => s.status === "Interested - Warm" || s.status === "Onboarding");
  return [
    {
      label: "Follow-ups due",
      value: String(due.length),
      note: due.length ? due.slice(0, 4).map((s) => String(s.name)).join(", ") + (due.length > 4 ? ` +${due.length - 4}` : "") : "All caught up",
      href: "/wholesale",
      tone: due.length ? "alert" : "good",
    },
    {
      label: "Active accounts",
      value: String(active.length),
      note: `$${Math.round(spend).toLocaleString("en-US")} total spent`,
      href: "/wholesale",
    },
    { label: "Leads being worked", value: String(working.length), note: `${warm.length} warm or onboarding`, href: "/wholesale" },
    { label: "Sample boxes on the way", value: String(samplesOut.length), note: "Sent, not yet delivered", href: "/wholesale" },
  ];
}
