import { io } from "next/cache";
import Link from "next/link";
import { getAppUser } from "@/lib/user";
import type { Permission } from "@/lib/access";
import { getDb } from "@/lib/sheets";
import { readTickets } from "@/lib/cs/store";
import { openTickets } from "@/lib/cs/triage";
import { loadInventory } from "@/lib/inventory-data";
import { computeKpis } from "@/lib/kpis";
import { todayIso } from "@/lib/forms";
import { marketingWeekly, shops } from "@/schema/db";
import { isFollowUpDue } from "@/lib/sales";
import { pendingWeeks } from "@/lib/marketing";
import { reportTimeZone } from "@/lib/reports";
import { NavMenu } from "@/components/NavMenu";

type Badge = "tickets" | "toOrder" | "marketingDue" | "followUps";

// Vendors lives under Products as a tab. Someone who can see vendors but not products still gets the menu item, pointing at Vendors.
const ITEMS: { href: string; label: string; perm: Permission; badge?: Badge; orPerm?: Permission; orHref?: string }[] = [
  { href: "/customerservice", label: "Customer service", perm: "cs.view", badge: "tickets" },
  { href: "/po", label: "POs", perm: "po.view" },
  { href: "/inventory", label: "Inventory", perm: "inventory.view", badge: "toOrder" },
  { href: "/products", label: "Products", perm: "products.view", orPerm: "vendors.view", orHref: "/vendors" },
  { href: "/wholesale", label: "Wholesale", perm: "outreach.view", badge: "followUps" },
  { href: "/marketing", label: "Marketing", perm: "marketing.view", badge: "marketingDue" },
  { href: "/finance", label: "Finance", perm: "finance.view" },
  { href: "/notes", label: "Team Notes", perm: "notes.view" },
  { href: "/settings", label: "Settings", perm: "settings.edit" },
  { href: "/admin/users", label: "Users", perm: "users" },
];

const BADGE_TITLE = { tickets: "open customer service tickets", toOrder: "SKUs to order now", marketingDue: "marketing week(s) to submit", followUps: "shop follow-ups due" } as const;

/** Open desk tickets, and SKUs the Inventory page says to order now. A count that can't be read is left off. */
async function counts(can: (p: Permission) => boolean): Promise<Partial<Record<Badge, number>>> {
  const db = getDb();
  const [tickets, toOrder, marketingDue, followUps] = await Promise.all([
    can("cs.view") ? readTickets(db).then((ts) => openTickets(ts).length).catch(() => undefined) : undefined,
    // Ordering is purchasing work, so the count goes to people who can see POs too.
    can("inventory.view") && can("po.view")
      ? (async () => {
          await io(); // today's date
          const d = await loadInventory(db);
          return computeKpis(d.poLines.map((r) => r.values), d.rows, d.products.map((r) => r.values), todayIso(), d.settings).skusToOrder;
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
  ]);
  return { tickets, toOrder, marketingDue, followUps };
}

/** Top menu: only the areas this person's roles can open, with counts on Customer service and Inventory. */
export async function Nav() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <nav />;
  const n = await counts(user.can);
  const items = ITEMS.filter((i) => user.can(i.perm) || (i.orPerm && user.can(i.orPerm)));
  const total = items.reduce((sum, i) => sum + ((i.badge && n[i.badge]) || 0), 0);
  return (
    <NavMenu total={total}>
    <nav id="main-nav">
      {items.map((i) => {
        const c = i.badge ? n[i.badge] : undefined;
        const href = user.can(i.perm) ? i.href : (i.orHref ?? i.href);
        return (
          <Link key={i.href} href={href} className={c ? "has-badge" : undefined}>
            {i.label}
            {c ? (
              <span className="nav-badge" title={`${c} ${BADGE_TITLE[i.badge!]}`} aria-label={`${c} ${BADGE_TITLE[i.badge!]}`}>
                {c > 99 ? "99+" : c}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
    </NavMenu>
  );
}
