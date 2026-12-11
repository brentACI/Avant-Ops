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

const ITEMS: { href: string; label: string; perm: Permission; badge?: "tickets" | "toOrder" }[] = [
  { href: "/cs", label: "Customer service", perm: "cs.view", badge: "tickets" },
  { href: "/po", label: "POs", perm: "po.view" },
  { href: "/inventory", label: "Inventory", perm: "inventory.view", badge: "toOrder" },
  { href: "/products", label: "Products", perm: "products.view" },
  { href: "/vendors", label: "Vendors", perm: "vendors.view" },
  { href: "/notes", label: "App Notes", perm: "notes.view" },
  { href: "/settings", label: "Settings", perm: "settings.edit" },
  { href: "/admin/users", label: "Users", perm: "users" },
];

const BADGE_TITLE = { tickets: "open customer service tickets", toOrder: "SKUs to order now" } as const;

/** Open desk tickets, and SKUs the Inventory page says to order now. A count that can't be read is left off. */
async function counts(can: (p: Permission) => boolean): Promise<Partial<Record<"tickets" | "toOrder", number>>> {
  const db = getDb();
  const [tickets, toOrder] = await Promise.all([
    can("cs.view") ? readTickets(db).then((ts) => openTickets(ts).length).catch(() => undefined) : undefined,
    // Ordering is purchasing work, so the count goes to people who can see POs too.
    can("inventory.view") && can("po.view")
      ? (async () => {
          await io(); // today's date
          const d = await loadInventory(db);
          return computeKpis(d.poLines.map((r) => r.values), d.rows, d.products.map((r) => r.values), todayIso(), d.settings).skusToOrder;
        })().catch(() => undefined)
      : undefined,
  ]);
  return { tickets, toOrder };
}

/** Top menu: only the areas this person's roles can open, with counts on Customer service and Inventory. */
export async function Nav() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <nav />;
  const n = await counts(user.can);
  return (
    <nav>
      {ITEMS.filter((i) => user.can(i.perm)).map((i) => {
        const c = i.badge ? n[i.badge] : undefined;
        return (
          <Link key={i.href} href={i.href} className={c ? "has-badge" : undefined}>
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
  );
}
