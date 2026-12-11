import Link from "next/link";

/** The tabs at the top of Settings. */
export function SettingsTabs({ current }: { current: "general" | "connections" }) {
  return (
    <nav className="page-tabs" aria-label="Settings sections">
      <Link href="/settings" aria-current={current === "general" ? "page" : undefined}>General</Link>
      <Link href="/settings/connections" aria-current={current === "connections" ? "page" : undefined}>Connections</Link>
    </nav>
  );
}
