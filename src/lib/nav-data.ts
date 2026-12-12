/**
 * The menu's items and badge counts for one person (Brent, 2026-12-11: the left menu is the day's to-do
 * list). Plain module, no page APIs: the menu (components/Nav.tsx), the notifications drawer and the
 * iPhone app's digest notifications (src/lib/phone/digest.ts, run by the hourly job) all read it.
 */
import type { Permission } from "@/lib/access";
import { getDb } from "@/lib/sheets";
import { readTickets } from "@/lib/cs/store";
import { loadInventory } from "@/lib/inventory-data";
import { computeKpis } from "@/lib/kpis";
import { todayIso } from "@/lib/forms";
import { contentCards, feedback, jobRuns, marketingWeekly, monthlyReports, notes, productIssues, shops, todos } from "@/schema/db";
import { peekTable } from "@/lib/marketing-content";
import { cardsToApprove, cardsWithChanges } from "@/lib/content";
import { todosDue } from "@/lib/todos";
import { readSuggestions, posWithNew } from "@/lib/po-suggest";
import { readQbTxns, toReview } from "@/lib/qb-transactions";
import { brokenConnections, dueChecklists, failedJobs, paymentsDue, poActions, reportToFinalize, ticketsNeedingYou } from "@/lib/menu-badges";
import { readPoEvents } from "@/lib/po-timeline";
import { billsToDraft, readBills } from "@/lib/bills";
import { canSeeNote } from "@/lib/note-access";
import type { AppUser } from "@/lib/user";
import { peekShopifyGaps } from "@/lib/gap-count";
import { isFollowUpDue } from "@/lib/sales";
import { pendingWeeks } from "@/lib/marketing";
import { reportTimeZone } from "@/lib/reports";
import { readMyGmail } from "@/lib/my-gmail";

export type NavEntry = {
  href: string;
  label: string;
  count?: number;
  countTitle?: string;
  subs: { href: string; label: string; count?: number; countTitle?: string; gray?: boolean }[];
  /** The section's own badge, apart from its submenus' (for the notifications drawer). */
  own?: { count: number; title: string; gray?: boolean };
};

export type NotifRow = { href: string; title: string; count: number; gray?: boolean };

/** Every badge, grouped by menu section, red first: what the notifications drawer lists. */
export function notifications(items: NavEntry[]): { section: string; rows: NotifRow[] }[] {
  const groups = items
    .map((it) => {
      const rows: NotifRow[] = [];
      if (it.own) rows.push({ href: it.href, title: it.own.title, count: it.own.count, gray: it.own.gray });
      for (const s of it.subs) if (s.count) rows.push({ href: s.href, title: s.countTitle ?? `${s.count} in ${s.label}`, count: s.count, gray: s.gray });
      rows.sort((a, b) => Number(!!a.gray) - Number(!!b.gray));
      return { section: it.label, rows };
    })
    .filter((g) => g.rows.length);
  return groups.sort((a, b) => Number(a.rows.every((r) => r.gray)) - Number(b.rows.every((r) => r.gray)));
}

type Badge = "tickets" | "toOrder" | "poActions" | "marketingDue" | "followUps" | "checklists" | SubBadge;

// Vendors lives under Products as a tab. Someone who can see vendors but not products still gets the menu item, pointing at Vendors.
type SubBadge = "asap" | "gaps" | "report" | "payments" | "transactions" | "connections" | "jobs" | "feedback" | "approvals" | "todos";

type Sub = { href: string; label: string; perm: Permission; badge?: SubBadge };
const PRODUCTS_SUBS: Sub[] = [
  { href: "/products", label: "Products", perm: "products.view" },
  { href: "/products/issues", label: "Issues", perm: "products.view", badge: "asap" },
  { href: "/products/notes", label: "Developer Zone", perm: "products.view" },
  { href: "/products/shopify-costs", label: "Gaps", perm: "products.view", badge: "gaps" },
  { href: "/vendors", label: "Vendors", perm: "vendors.view" },
];
// The sidebar shows the open section's pages under it (the pages keep their own tabs too).
const SUBS: Record<string, Sub[]> = {
  "/products": PRODUCTS_SUBS,
  "/marketing": [
    { href: "/marketing", label: "Dashboard", perm: "marketing.view" },
    { href: "/marketing/content", label: "Content flow", perm: "marketing.view", badge: "approvals" },
    { href: "/marketing/ideas", label: "Content ideas", perm: "marketing.view" },
    { href: "/marketing/shots", label: "Shot lists", perm: "marketing.view" },
    { href: "/marketing/todos", label: "To-dos", perm: "marketing.view", badge: "todos" },
    { href: "/marketing/skus", label: "Active SKUs", perm: "marketing.view" },
    { href: "/marketing/links", label: "Quick links", perm: "marketing.view" },
  ],
  "/finance": [
    { href: "/finance", label: "Overview", perm: "finance.view" },
    { href: "/finance/invoices", label: "Invoices & payments", perm: "finance.view", badge: "payments" },
    { href: "/finance/transactions", label: "Transactions", perm: "finance.view", badge: "transactions" },
    { href: "/finance/fulfillment", label: "Fulfillment costs", perm: "finance.view" },
    { href: "/finance/licensing", label: "Licensing", perm: "finance.view" },
    { href: "/finance/monthly-report", label: "Monthly report", perm: "finance.view", badge: "report" },
    { href: "/finance/pl", label: "P&L", perm: "finance.view" },
    { href: "/finance/balance-sheet", label: "Balance sheet", perm: "finance.view" },
  ],
  "/settings": [
    { href: "/settings", label: "General", perm: "settings.edit" },
    { href: "/settings/connections", label: "Connections", perm: "settings.edit", badge: "connections" },
    { href: "/settings/phone", label: "iPhone app", perm: "settings.edit" },
    { href: "/admin/jobs", label: "Scheduled jobs", perm: "jobs.view", badge: "jobs" },
    { href: "/feedback", label: "Feedback", perm: "users", badge: "feedback" },
    { href: "/admin/import", label: "Import data", perm: "import" },
  ],
};

const ITEMS: { href: string; label: string; perm: Permission; badge?: Badge; orPerm?: Permission; orHref?: string }[] = [
  { href: "/customerservice", label: "Customer service", perm: "cs.view", badge: "tickets" },
  { href: "/po", label: "POs", perm: "po.view", badge: "poActions" },
  { href: "/inventory", label: "Inventory", perm: "inventory.view", badge: "toOrder" },
  { href: "/products", label: "Products", perm: "products.view", orPerm: "vendors.view", orHref: "/vendors" },
  { href: "/wholesale", label: "Wholesale", perm: "outreach.view", badge: "followUps" },
  { href: "/marketing", label: "Marketing", perm: "marketing.view", badge: "marketingDue" },
  { href: "/finance", label: "Finance", perm: "finance.view" },
  { href: "/notes", label: "Team Notes", perm: "notes.view", badge: "checklists" },
  { href: "/settings", label: "Settings", perm: "settings.edit" },
  { href: "/admin/users", label: "Users", perm: "users" },
];

const BADGE_TITLE: Record<Badge, string> = {
  tickets: "customer service ticket(s) waiting on you",
  toOrder: "SKUs to order now",
  poActions: "PO(s) with a step to take (confirm, ship, receive, close, or vendor email updates to apply)",
  marketingDue: "marketing week(s) to submit",
  followUps: "shop follow-ups due",
  checklists: "checklist(s) due this month",
  asap: "open Fix ASAP issue(s)",
  gaps: "gap(s) between the app and Shopify (cleanup, not urgent)",
  report: "monthly report to finalize",
  payments: "payment(s) to make: invoices to draft in Wise and PO balances due",
  transactions: "QuickBooks transaction(s) to categorize (not urgent)",
  connections: "connection(s) failing",
  jobs: "scheduled job(s) that failed",
  feedback: "new feedback item(s)",
  approvals: "content card(s) waiting on you (to approve, or changes asked)",
  todos: "marketing to-do(s) due today or late",
};

/** Red = do it today; gray = FYI (Brent, 2026-12-11). A main item adds up only its red counts. */
const GRAY = new Set<Badge>(["gaps", "feedback", "transactions"]);

/** Every count this person's roles can see. A count that can't be read is left off. */
async function counts(user: AppUser, now: Date): Promise<Partial<Record<Badge, number>>> {
  const can = user.can;
  const db = getDb();
  const today = todayIso(reportTimeZone(), now);
  const safe = <T,>(on: boolean, f: () => Promise<T>) => (on ? f().catch(() => undefined) : Promise.resolve(undefined));
  const [tickets, po, marketingDue, followUps, asap, gaps, checklists, finance, admin, content] = await Promise.all([
    safe(can("cs.view"), async () => ticketsNeedingYou(await readTickets(db))),
    safe(can("po.view"), async () => {
      const [d, events, suggested] = await Promise.all([loadInventory(db), readPoEvents(db), readSuggestions(db).then(posWithNew).catch(() => [] as string[])]);
      const lines = d.poLines.map((r) => r.values);
      const k = computeKpis(lines, d.rows, d.products.map((r) => r.values), todayIso(), d.settings);
      return { toOrder: can("inventory.view") ? k.skusToOrder : undefined, poActions: poActions(lines, events, today, suggested).length, payments: paymentsDue(lines, events).length };
    }),
    safe(can("marketing.edit"), async () => pendingWeeks((await db.readTableIfExists(marketingWeekly)).map((r) => r.values), today).length),
    safe(can("outreach.edit"), async () => (await db.readTableIfExists(shops)).filter((r) => isFollowUpDue(r.values, today)).length),
    safe(can("products.view"), async () => (await db.readTableIfExists(productIssues)).filter((r) => r.values.priority === "Fix ASAP" && r.values.status !== "Done").length),
    safe(can("products.view"), () => peekShopifyGaps()),
    safe(can("notes.view"), async () => dueChecklists((await db.readTableIfExists(notes)).filter((r) => canSeeNote(user, r.values)).map((r) => r.values), today).length),
    safe(can("finance.view"), async () => ({
      report: reportToFinalize((await db.readTableIfExists(monthlyReports)).map((r) => r.values), today),
      bills: billsToDraft(await readBills(db).catch(() => [])).length,
      transactions: toReview(await readQbTxns(db).catch(() => [])).length,
    })),
    safe(can("settings.edit") || can("jobs.view") || can("users"), async () => {
      const [runs, fb] = await Promise.all([db.readTableIfExists(jobRuns), can("users") ? db.readTableIfExists(feedback) : Promise.resolve([])]);
      const rv = runs.map((r) => r.values);
      return {
        connections: can("settings.edit") ? brokenConnections(rv).length : undefined,
        jobs: can("jobs.view") ? failedJobs(rv, now).length : undefined,
        feedback: fb.filter((r) => r.values.status === "New").length,
      };
    }),
    // Marketing content: cards the other collaborator sent for approval (or sent back with changes), and my due to-dos.
    safe(can("marketing.edit"), async () => {
      const [cards, todoRows] = await Promise.all([peekTable(db, contentCards), peekTable(db, todos)]);
      return { approvals: cardsToApprove(cards, user).length + cardsWithChanges(cards, user).length, todos: todosDue(todoRows, user, today).length };
    }),
  ]);
  return {
    tickets, marketingDue, followUps, asap, gaps, checklists,
    toOrder: po?.toOrder, poActions: po?.poActions, payments: can("finance.view") ? (po?.payments ?? 0) + (finance?.bills ?? 0) || undefined : undefined,
    report: finance?.report, transactions: finance?.transactions, connections: admin?.connections, jobs: admin?.jobs, feedback: admin?.feedback,
    approvals: content?.approvals, todos: content?.todos,
  };
}

export type NavData = { total: number; items: NavEntry[] };

/** The menu items and badge counts this person sees. Also served to the menu's own refresh (app/nav-actions.ts). */
export async function navData(user: AppUser, opts: { ownsGmail: boolean; now?: Date }): Promise<NavData> {
  const n = await counts(user, opts.now ?? new Date());
  const items = ITEMS.filter((i) => user.can(i.perm) || (i.orPerm && user.can(i.orPerm)));
  const badge = (b: Badge | undefined) => {
    const c = b ? n[b] : undefined;
    return c ? { count: c, countTitle: `${c} ${BADGE_TITLE[b!]}`, gray: GRAY.has(b!) || undefined } : {};
  };
  const entries: NavEntry[] = items.map((i) => {
    const subs = (SUBS[i.href] ?? []).filter((x) => user.can(x.perm));
    // The main item shows its own red count plus its submenus' red counts; gray counts stay on the submenu.
    const red = [i.badge, ...subs.map((x) => x.badge)].reduce((sum, b) => sum + (b && !GRAY.has(b) ? (n[b] ?? 0) : 0), 0);
    const titles = [i.badge, ...subs.map((x) => x.badge)].filter((b): b is Badge => !!b && !GRAY.has(b) && !!n[b]).map((b) => `${n[b]} ${BADGE_TITLE[b]}`);
    return {
      href: user.can(i.perm) ? i.href : (i.orHref ?? i.href),
      label: i.label,
      count: red || undefined,
      countTitle: red ? titles.join(", ") : undefined,
      subs: subs.map(({ href, label, badge: b }) => ({ href, label, ...badge(b) })),
      // The section's own count (not its submenus'), for the notifications drawer.
      own: i.badge && n[i.badge] ? { count: n[i.badge]!, title: `${n[i.badge]} ${BADGE_TITLE[i.badge]}`, gray: GRAY.has(i.badge) || undefined } : undefined,
    };
  });
  const total = entries.reduce((sum, e) => sum + (e.count ?? 0), 0);
  // My Gmail: only the mailbox owner sees it, first, with the emails that need them.
  if (opts.ownsGmail) {
    const needs = await readMyGmail(getDb())
      .then((xs) => xs.filter((x) => x.status === "open" && x.bucket === "Needs you").length)
      .catch(() => 0);
    entries.unshift({ href: "/my-gmail", label: "My Gmail", count: needs || undefined, countTitle: needs ? `${needs} email(s) that need you` : undefined, subs: [], own: needs ? { count: needs, title: `${needs} email(s) that need you` } : undefined });
    return { total: total + needs, items: entries };
  }
  return { total, items: entries };
}
