import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getAppUser } from "@/lib/user";
import { pageNavData } from "@/components/Nav";
import { notifications } from "@/lib/nav-data";

export const metadata: Metadata = { title: "To do" };

/**
 * Everything the menu badges count, as one page: the notifications drawer, full screen. The iPhone app's
 * "To do" tab and its digest notifications open here. Red = do today, gray = FYI.
 */
export default function TodayPage() {
  return (
    <section className="today">
      <h1>To do</h1>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Today />
      </Suspense>
    </section>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

async function Today() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <p className="error">Ask an Avant HQ admin to add you.</p>;
  await io();
  const nav = await pageNavData(user);
  const groups = notifications(nav.items);
  if (!groups.length) return <p className="today-clear">Nothing to act on. Time to go climbing.</p>;
  return (
    <>
      <p className="muted small">{nav.total ? `${nav.total} to do today.` : "Nothing red today."} Red = do today. Gray = FYI.</p>
      {groups.map((g) => (
        <section key={g.section} className="notif-group">
          <h2>{g.section}</h2>
          <ul>
            {g.rows.map((r) => (
              <li key={r.href + r.title}>
                <Link href={r.href}>
                  <span className={r.gray ? "nav-badge gray" : "nav-badge"}>{r.count > 99 ? "99+" : r.count}</span>
                  <span>{cap(r.title.replace(/^\d+\s+/, ""))}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
