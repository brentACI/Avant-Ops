import { Suspense } from "react";
import Link from "next/link";
import { getAppUser } from "@/lib/user";
import type { Permission } from "@/lib/access";

type Tab = "general" | "connections" | "jobs" | "database" | "feedback" | "import";
const TABS: { id: Tab; href: string; label: string; perm?: Permission }[] = [
  { id: "general", href: "/settings", label: "General" },
  { id: "connections", href: "/settings/connections", label: "Connections" },
  { id: "jobs", href: "/admin/jobs", label: "Scheduled jobs", perm: "jobs.view" },
  { id: "database", href: "/admin/database", label: "Database", perm: "settings.edit" },
  { id: "feedback", href: "/feedback", label: "Feedback", perm: "users" },
  { id: "import", href: "/admin/import", label: "Import data", perm: "import" },
];

/** The tabs at the top of Settings (and of the admin pages that live under it), each shown only to roles that can open it. */
export function SettingsTabs({ current }: { current: Tab }) {
  return (
    <Suspense fallback={<nav className="page-tabs" aria-label="Settings sections" />}>
      <Tabs current={current} />
    </Suspense>
  );
}

async function Tabs({ current }: { current: Tab }) {
  const user = await getAppUser().catch(() => null);
  const tabs = TABS.filter((t) => t.id === current || !t.perm || user?.can(t.perm));
  return (
    <nav className="page-tabs" aria-label="Settings sections">
      {tabs.map((t) => (
        <Link key={t.id} href={t.href} aria-current={t.id === current ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
