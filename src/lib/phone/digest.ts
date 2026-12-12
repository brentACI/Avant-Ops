/**
 * Digest notifications for the iPhone app (roadmap 28; Brent, 2026-12-12: "more as a daily digest or
 * cadence setup rather than push"). No ping per event: at the times each person picks, their phone gets
 * one notification with what's red in the menu (what to do today) and, in the first one of the day,
 * yesterday's sales. The app icon's badge is the red count.
 *
 * The hourly connection check (at :05) sends the digests that are due, so there's no new schedule to set
 * up. Each phone remembers the last hour it was sent, so an hour never sends twice.
 */
import { phoneDevices } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import type { SheetsDb } from "@/lib/sheets";
import type { AppUser } from "@/lib/user";
import type { DailyReport } from "@/lib/reports";
import { notifications, type NavData } from "@/lib/nav-data";
import type { PushMessage, PushResult, Sender } from "./apns";

export const PREF_KEY = "phone.digest";

export interface DigestPrefs {
  /** Digests on at all. */
  on: boolean;
  /** Hours of the day (business time zone, 0–23) to send at. */
  hours: number[];
  days: "every" | "weekdays";
  /** Yesterday's sales in the day's first digest (needs the Sales report area). */
  sales: boolean;
  /** Don't send when nothing is red (the sales line still sends the first one). */
  skipEmpty: boolean;
}

export const DEFAULT_PREFS: DigestPrefs = { on: true, hours: [7], days: "every", sales: true, skipEmpty: false };

export function parsePrefs(raw: unknown): DigestPrefs {
  let v: Partial<DigestPrefs> = {};
  try {
    v = typeof raw === "string" && raw ? JSON.parse(raw) : typeof raw === "object" && raw ? (raw as Partial<DigestPrefs>) : {};
  } catch {
    v = {};
  }
  const hours = Array.isArray(v.hours) ? [...new Set(v.hours.map(Number).filter((h) => Number.isInteger(h) && h >= 0 && h <= 23))].sort((a, b) => a - b) : DEFAULT_PREFS.hours;
  return {
    on: typeof v.on === "boolean" ? v.on : DEFAULT_PREFS.on,
    hours: hours.slice(0, 12),
    days: v.days === "weekdays" ? "weekdays" : "every",
    sales: typeof v.sales === "boolean" ? v.sales : DEFAULT_PREFS.sales,
    skipEmpty: typeof v.skipEmpty === "boolean" ? v.skipEmpty : DEFAULT_PREFS.skipEmpty,
  };
}

/** The hour slot `now` falls in, in the business time zone: date, hour, weekday (0 = Sunday). */
export function slotOf(now: Date, timeZone: string): { date: string; hour: number; weekday: number; key: string } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour) % 24;
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(String(parts.weekday));
  return { date, hour, weekday, key: `${date} ${String(hour).padStart(2, "0")}` };
}

/** True when this person's digest is due in this slot and this phone hasn't had it yet. */
export function isDue(p: DigestPrefs, slot: ReturnType<typeof slotOf>, lastDigest: CellValue | undefined): boolean {
  if (!p.on || !p.hours.includes(slot.hour)) return false;
  if (p.days === "weekdays" && (slot.weekday === 0 || slot.weekday === 6)) return false;
  return String(lastDigest ?? "") !== slot.key;
}

const usd0 = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** "Yesterday: $1,234 retail (12 orders), $560 wholesale (2)". */
export function salesLine(r: DailyReport, today: string): string {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  const yest = d.toISOString().slice(0, 10);
  const when = r.date === yest ? "Yesterday" : new Date(`${r.date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const n = (k: number) => `${k} order${k === 1 ? "" : "s"}`;
  const ws = r.wholesale.yesterday ? `, ${usd0(r.wholesale.yesterday)} wholesale (${r.wholesale.yesterdayOrders})` : "";
  return `${when}: ${usd0(r.retail.yesterday)} retail (${n(r.retail.yesterdayOrders)})${ws}`;
}

/**
 * The notification for one person, or null when there's nothing to send. `sales` is the sales line
 * (only in the day's first digest, only for people who can see the sales report).
 */
export function composeDigest(nav: NavData, opts: { sales?: string | null; skipEmpty: boolean }): PushMessage | null {
  const groups = notifications(nav.items)
    .map((g) => ({ section: g.section, red: g.rows.filter((r) => !r.gray) }))
    .filter((g) => g.red.length);
  const total = nav.total;
  if (!total && !opts.sales && opts.skipEmpty) return null;
  const lines: string[] = [];
  if (opts.sales) lines.push(opts.sales);
  if (total) {
    lines.push(groups.map((g) => `${g.section} ${g.red.reduce((s, r) => s + r.count, 0)}`).join(" · "));
  } else {
    lines.push("Nothing red in HQ. Time to go climbing.");
  }
  return {
    title: total ? `${total} to do today` : "All clear",
    body: lines.join("\n"),
    badge: total,
    path: total ? "/today" : "/",
    collapseId: "digest",
  };
}

type Values = Record<string, CellValue>;

export interface DigestDeps {
  db: SheetsDb;
  now: Date;
  timeZone: string;
  /** null when push isn't set up yet (the run says why). */
  sender: Sender | null;
  /** Why the sender is null. */
  notReady?: string;
  userFor: (email: string) => Promise<AppUser | null>;
  navFor: (user: AppUser) => Promise<NavData>;
  prefsFor: (email: string) => Promise<DigestPrefs>;
  latestReport: () => Promise<DailyReport | null>;
  /** Send even if not due (Send a test now). */
  force?: { deviceIds: string[] };
}

/** Sends every digest that's due now. Returns a one-line summary for the Job Runs log. */
export async function sendDigests(d: DigestDeps): Promise<string> {
  const rows = (await d.db.readTableIfExists(phoneDevices)).filter((r) => !r.values.signedOutAt && r.values.pushToken);
  if (!rows.length) return "No phones with notifications on.";
  const slot = slotOf(d.now, d.timeZone);
  const byEmail = new Map<string, typeof rows>();
  for (const r of rows) {
    if (d.force && !d.force.deviceIds.includes(String(r.values.id))) continue;
    const e = String(r.values.email).toLowerCase();
    byEmail.set(e, [...(byEmail.get(e) ?? []), r]);
  }
  let sent = 0;
  let skipped = 0;
  const problems: string[] = [];
  let report: DailyReport | null | undefined;
  for (const [email, phones] of byEmail) {
    const prefs = await d.prefsFor(email);
    const due = d.force ? phones : phones.filter((r) => isDue(prefs, slot, r.values.lastDigest));
    if (!due.length) continue;
    if (!d.sender) {
      problems.push(d.notReady ?? "Push isn't set up.");
      break;
    }
    const user = await d.userFor(email);
    if (!user?.can("home")) continue;
    const nav = await d.navFor(user);
    // The day's first digest carries yesterday's sales.
    const first = !!d.force || prefs.hours[0] === slot.hour;
    let sales: string | null = null;
    if (prefs.sales && first && user.can("sales.view")) {
      report ??= await d.latestReport().catch(() => null);
      sales = report ? salesLine(report, slot.date) : null;
    }
    const msg = composeDigest(nav, { sales, skipEmpty: prefs.skipEmpty && !d.force });
    for (const r of due) {
      const v: Values = r.values;
      if (!msg) {
        skipped++;
        await d.db.updateFields(phoneDevices, r, { lastDigest: slot.key }).catch(() => undefined);
        continue;
      }
      const res: PushResult = await d.sender(v.pushEnv === "sandbox" ? "sandbox" : "production", String(v.pushToken), msg);
      if (res.ok) {
        sent++;
        await d.db.updateFields(phoneDevices, r, { lastDigest: slot.key, pushError: null }).catch(() => undefined);
      } else {
        problems.push(`${email} (${v.name || v.id}): ${res.reason}`);
        await d.db.updateFields(phoneDevices, r, { lastDigest: slot.key, pushError: res.reason.slice(0, 200), ...(res.gone ? { pushToken: null } : {}) }).catch(() => undefined);
      }
    }
  }
  const head = `Phone digests: ${sent} sent${skipped ? `, ${skipped} skipped (nothing to do)` : ""}.`;
  return problems.length ? `${head} Problems: ${problems.join("; ")}` : head;
}

/** The real wiring (app routes and the jobs runner): Settings, Secret Manager, Users, the menu counts. */
export async function runDigests(db: SheetsDb, opts: { now?: Date; force?: { deviceIds: string[] } } = {}): Promise<string> {
  const [{ readSettings }, { apnsConfig, apnsSender }, { userForEmail }, { navData }, { readPref }, { latestDailyReport }, { reportTimeZone }, mail] = await Promise.all([
    import("@/lib/records"),
    import("./apns"),
    import("@/lib/user"),
    import("@/lib/nav-data"),
    import("@/lib/prefs"),
    import("@/lib/jobs/report"),
    import("@/lib/reports"),
    import("@/lib/my-gmail").then(async (m) => ({ isOwner: m.isOwner, mailbox: await import("@/lib/services").then((s) => s.getDeskMail().mailbox).catch(() => "") })),
  ]);
  const now = opts.now ?? new Date();
  const settingsValues = (await readSettings(db)).values;
  const cfg = await apnsConfig(settingsValues);
  const sender = typeof cfg === "string" ? null : apnsSender(cfg, now.getTime());
  try {
    return await sendDigests({
      db,
      now,
      timeZone: reportTimeZone(),
      sender: sender?.send ?? null,
      notReady: typeof cfg === "string" ? cfg : undefined,
      userFor: userForEmail,
      navFor: (u) => navData(u, { ownsGmail: !!mail.mailbox && mail.isOwner(u.email, mail.mailbox), now }),
      prefsFor: async (e) => parsePrefs(await readPref(db, e, PREF_KEY).catch(() => null)),
      latestReport: () => latestDailyReport(db),
      force: opts.force,
    });
  } finally {
    sender?.close();
  }
}
