import Link from "next/link";
import { getAppUser } from "@/lib/user";
import type { Permission } from "@/lib/access";

const ITEMS: { href: string; label: string; perm: Permission }[] = [
  { href: "/cs", label: "Customer service", perm: "cs.view" },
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
    </nav>
  );
}
