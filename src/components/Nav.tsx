import Link from "next/link";
import { getAppUser } from "@/lib/user";
import type { Permission } from "@/lib/access";

/** The Avant Customer Service Desk (a Claude artifact for now; planned to move into this app). */
const CUSTOMER_SERVICE_URL = "https://claude.ai/artifact/LVgnYXzNTQgbKqYUkWhq11";

const ITEMS: { href: string; label: string; perm: Permission }[] = [
  { href: "/po", label: "POs", perm: "po.view" },
  { href: "/inventory", label: "Inventory", perm: "inventory.view" },
  { href: "/products", label: "Products", perm: "products.view" },
  { href: "/vendors", label: "Vendors", perm: "vendors.view" },
  { href: "/notes", label: "App Notes", perm: "notes.view" },
  { href: "/settings", label: "Settings", perm: "settings.edit" },
  { href: "/admin/users", label: "Users", perm: "users" },
];

/** Top menu: only the areas this person's roles can open. */
export async function Nav() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <nav />;
  return (
    <nav>
      {ITEMS.filter((i) => user.can(i.perm)).map((i) => (
        <Link key={i.href} href={i.href}>{i.label}</Link>
      ))}
      <a href={CUSTOMER_SERVICE_URL} target="_blank" rel="noreferrer">Customer service ↗</a>
    </nav>
  );
}
