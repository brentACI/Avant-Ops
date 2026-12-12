import { Suspense } from "react";
import Link from "next/link";
import { io } from "next/cache";
import type { Metadata } from "next";
import { getAppUser } from "@/lib/user";
import { pageNavData } from "@/components/Nav";
import { notifications } from "@/lib/nav-notifications";
import { SpeedrunFlag } from "@/components/SpeedrunReturn";

export const metadata: Metadata = { title: "Speedrun" };

/**
 * Speedrun mode (Brent, 2026-12-12): only the red, do-today notifications, one big tile each, nothing
 * else on screen. Each tile opens the page where the work is; a pill there comes back here. When every
 * tile is cleared: time to go climbing.
 */
export default function SpeedrunPage() {
  return (
    <section className="speedrun">
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Board />
      </Suspense>
    </section>
  );
}

const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

async function Board() {
  const user = await getAppUser().catch(() => null);
  if (!user) return <p className="error">Sign in to HQ first.</p>;
  await io(); // live counts
  const { items } = await pageNavData(user);
  const tiles = notifications(items).flatMap((g) => g.rows.filter((r) => !r.gray).map((r) => ({ ...r, section: g.section })));
  if (!tiles.length) {
    return (
      <div className="speedrun-done">
        <SpeedrunFlag done />
        <h1>Time to go climbing.</h1>
        <p className="muted">Nothing red left in HQ.</p>
      </div>
    );
  }
  const left = tiles.reduce((t, x) => t + x.count, 0);
  return (
    <>
      <SpeedrunFlag done={false} />
      <p className="speedrun-head">
        <strong>Speedrun</strong> · {tiles.length} tile{tiles.length === 1 ? "" : "s"}, {left} thing{left === 1 ? "" : "s"} to clear
      </p>
      <div className="speedrun-tiles">
        {tiles.map((t) => (
          <Link key={t.href + t.title} href={t.href} className="speedrun-tile">
            <span className="speedrun-count">{t.count > 99 ? "99+" : t.count}</span>
            <span className="speedrun-title">{cap(t.title.replace(/^\d+\s+/, ""))}</span>
            <span className="speedrun-section">{t.section}</span>
          </Link>
        ))}
      </div>
    </>
  );
}
