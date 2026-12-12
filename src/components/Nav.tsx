import { io } from "next/cache";
import { getAppUser } from "@/lib/user";
import type { Permission } from "@/lib/access";
import { getDb } from "@/lib/sheets";
import { readTickets } from "@/lib/cs/store";
import { openTickets } from "@/lib/cs/triage";
import { loadInventory } from "@/lib/inventory-data";
import { computeKpis } from "@/lib/kpis";
import { todayIso } from "@/lib/forms";
import { marketingWeekly, productIssues, shops } from "@/schema/db";
import { peekShopifyGaps } from "@/lib/gap-count";
import { isFollowUpDue } from "@/lib/sales";
import { pendingWeeks } from "@/lib/marketing";
import { reportTimeZone } from "@/lib/reports";
import { NavMenu, type NavEntry } from "@/components/NavMenu";
import { readMyGmail } from "@/lib/my-gmail";
import { myGmailOwner } from "@/lib/my-gmail-owner";

type Badge = "tickets" | "toOrder" | "overduePos" | "marketingDue" | "followUps" | SubBadge;

// Vendors lives under Products as a tab. Someone who can see vendors but not products still gets the menu item, pointing at Vendors.
type SubBadge = "asap" | "gaps";
type Sub = { href: string; label: string; perm: Permission; badge?: SubBadge };
const PRODUCTS_SUBS: Sub[] = [
  { href: "/products", label: "Products", perm: "products.view" },
  { href: "/products/issues", label: "Issues", perm: "products.view", badge: "asap" },
  { href: "/products/notes", label: "Product Developer Notes", perm: "products.view" },
  { href: "/products/shopify-costs", label: "Gaps vs Shopify", perm: "products.view", badge: "gaps" },
  { href: "/vendors", label: "Vendors", perm: "vendors.view" },
];
// The sidebar shows the open section's pages under it (the pages keep their own tabs too).
const SUBS: Record<string, Sub[]> = {
  "/products": PRODUCTS_SUBS,
  "/marketing": [
    { href: "/marketing", label: "Dashboard", perm: "marketing.view" },
    { href: "/marketing/skus", label: "Active SKUs", perm: "marketing.view" },
    { href: "/marketing/links", label: "Quick links", perm: "marketing.view" },
  ],
  "/finance": [
    { href: "/finance", label: "Overview", perm: "finance.view" },
    { href: "/finance/invoices", label: "Invoices & payments", perm: "finance.view" },
    { href: "/finance/fulfillment", label: "Fulfillment costs", perm: "finance.view" },
    { href: "/finance/monthly-report", label: "Monthly report", perm: "finance.view" },
    { href: "/finance/pl", label: "P&L", perm: "finance.view" },
    { href: "/finance/balance-sheet", label: "Balance sheet", perm: "finance.view" },
  ],
  "/settings": [
    { href: "/settings", label: "General", perm: "settings.edit" },
    { href: "/settings/connections", label: "Connections", perm: "settings.edit" },
    { href: "/admin/jobs", label: "Scheduled jobs", perm: "jobs.view" },
    { href: "/feedback", label: "Feedback", perm: "users" },
    { href: "/admin/import", label: "Import data", perm: "import" },
  ],
};

const ITEMS: { href: string; label: string; perm: Permission; badge?: Badge; orPerm?: Permission; orHref?: string }[] = [
  { href: "/customerservice", label: "Customer service", perm: "cs.view", badge: "tickets" },
  { href: "/po", label: "POs", perm: "po.view", badge: "overduePos" },
  { href: "/inventory", label: "Inventory", perm: "inventory.view", badge: "toOrder" },
  { href: "/products", label: "Products", perm: "products.view", orPerm: "vendors.view", orHref: "/vendors" },
  { href: "/wholesale", label: "Wholesale", perm: "outreach.view", badge: "followUps" },
  { href: "/marketing", label: "Marketing", perm: "marketing.view", badge: "marketingDue" },
  { href: "/finance", label: "Finance", perm: "finance.view" },
  { href: "/notes", label: "Team Notes", perm: "notes.view" },
  { href: "/settings", label: "Settings", perm: "settings.edit" },
  { href: "/admin/users", label: "Users", perm: "users" },
];

const BADGE_TITLE = { tickets: "open customer service tickets", toOrder: "SKUs to order now", overduePos: "overdue POs (past their expected date)", marketingDue: "marketing week(s) to submit", followUps: "shop follow-ups due", asap: "open Fix ASAP issue(s)", gaps: "gap(s) between the app and Shopify" } as const;

/** Open desk tickets, and SKUs the Inventory page says to order now. A count that can't be read is left off. */
async function counts(can: (p: Permission) => boolean): Promise<Partial<Record<Badge, number>>> {
  const db = getDb();
  const [tickets, po, marketingDue, followUps, asap, gaps] = await Promise.all([
    can("cs.view") ? readTickets(db).then((ts) => openTickets(ts).length).catch(() => undefined) : undefined,
    // Overdue POs need action from anyone who sees POs; SKUs to order go to people who see Inventory too.
    can("po.view")
      ? (async () => {
          await io(); // today's date
          const d = await loadInventory(db);
          const k = computeKpis(d.poLines.map((r) => r.values), d.rows, d.products.map((r) => r.values), todayIso(), d.settings);
          return { toOrder: can("inventory.view") ? k.skusToOrder : undefined, overduePos: k.overduePos.length };
        })().catch(() => undefined)
      : undefined,
    // Weeks Marketing still has to submit (last week from Monday on), for people who enter them.
    can("marketing.edit")
      ? (async () => {
          await io(); // today's date
          const rows = (await db.readTableIfExists(marketingWeekly)).map((r) => r.values);
          return pendingWeeks(rows, todayIso(reportTimeZone())).length;
        })().catch(() => undefined)
      : undefined,
    // Shops whose follow-up date has come, for people who work the outreach list.
    can("outreach.edit")
      ? (async () => {
          await io(); // today's date
          const rows = await db.readTableIfExists(shops);
          return rows.filter((r) => isFollowUpDue(r.values, todayIso(reportTimeZone()))).length;
        })().catch(() => undefined)
      : undefined,
    // Same counts as the Products tabs show: open Fix ASAP issues, and the last known Shopify gap count (never waits on Shopify).
    can("products.view")
      ? db.readTableIfExists(productIssues).then((rows) => rows.filter((r) => r.values.priority === "Fix ASAP" && r.values.status !== "Done").length).catch(() => undefined)
      : undefined,
    can("products.view") ? peekShopifyGaps().catch(() => undefined) : undefined,
  ]);
  return { tickets, toOrder: po?.toOrder, overduePos: po?.overduePos, marketingDue, followUps, asap, gaps };
}

/** Main menu (a sidebar on computers, a Menu button on phones): only the areas this person's roles can open, with counts (open tickets, overdue POs, SKUs to order, weeks and follow-ups due). */
export async function Nav() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <nav />;
  const n = await counts(user.can);
  const items = ITEMS.filter((i) => user.can(i.perm) || (i.orPerm && user.can(i.orPerm)));
  const total = items.reduce((sum, i) => sum + ((i.badge && n[i.badge]) || 0), 0);
  const entries: NavEntry[] = items.map((i) => {
    const c = i.badge ? n[i.badge] : undefined;
    return {
      href: user.can(i.perm) ? i.href : (i.orHref ?? i.href),
      label: i.label,
      count: c || undefined,
      countTitle: c ? `${c} ${BADGE_TITLE[i.badge!]}` : undefined,
      subs: (SUBS[i.href] ?? [])
        .filter((x) => user.can(x.perm))
        .map(({ href, label, badge }) => {
          const sc = badge ? n[badge] : undefined;
          return { href, label, count: sc || undefined, countTitle: sc ? `${sc} ${BADGE_TITLE[badge!]}` : undefined };
        }),
    };
  });
  // My Gmail: only the mailbox owner sees it, first, with the emails that need them.
  if (await myGmailOwner().catch(() => null)) {
    const needs = await readMyGmail(getDb())
      .then((xs) => xs.filter((x) => x.status === "open" && x.bucket === "Needs you").length)
      .catch(() => 0);
    entries.unshift({ href: "/my-gmail", label: "My Gmail", count: needs || undefined, countTitle: needs ? `${needs} email(s) that need you` : undefined, subs: [] });
    return <NavMenu total={total + needs} items={entries} />;
  }
  return <NavMenu total={total} items={entries} />;
}
