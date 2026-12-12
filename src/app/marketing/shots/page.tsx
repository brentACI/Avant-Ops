import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { readShoots } from "@/lib/marketing-content";
import { progress } from "@/lib/shoots";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";
import { PendingButton } from "@/components/PendingButton";
import { createShoot } from "./actions";

export const metadata: Metadata = { title: "Shot lists" };

export default function ShotsPage() {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/shots" />
      <Suspense fallback={<p className="muted">Loading shoots…</p>}>
        <Shoots />
      </Suspense>
    </section>
  );
}

async function Shoots() {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let data;
  try {
    data = await readShoots(getDb());
  } catch (e) {
    return <SheetError error={e} />;
  }
  await connection();
  const today = todayIso(reportTimeZone());
  const items = data.items.map((r) => r.values);
  const all = data.shoots.map((r) => r.values);
  // Upcoming first (soonest date), then undated idea lists, then past shoots newest first.
  const upcoming = all.filter((s) => s.status !== "Done" && s.date).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const undated = all.filter((s) => s.status !== "Done" && !s.date);
  const past = all.filter((s) => s.status === "Done").sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const withPack = all.filter((s) => items.some((i) => i.shootId === s.id && i.list === "Pack")).sort((a, b) => String(b.date ?? "").localeCompare(String(a.date ?? "")));
  const canEdit = user.can("marketing.edit");

  const row = (s: (typeof all)[number]) => {
    const its = items.filter((i) => i.shootId === s.id);
    const shots = progress(its, "Shot");
    const pack = progress(its, "Pack");
    const late = s.status !== "Done" && s.date && String(s.date) < today;
    return (
      <li key={String(s.id)}>
        <Link href={`/marketing/shots/${encodeURIComponent(String(s.id))}`} className="card shoot-row">
          <span className="shoot-date">{s.date ? String(s.date) : "No date"}</span>
          <span className="shoot-name"><strong>{String(s.name)}</strong>{s.location ? <span className="muted small"> · {String(s.location)}</span> : null}</span>
          <span className="small muted">
            {shots.total ? `${shots.done}/${shots.total} shots` : "No shots yet"}
            {pack.total ? ` · ${pack.done}/${pack.total} packed` : ""}
            {late ? " · date passed, mark it done?" : ""}
          </span>
        </Link>
      </li>
    );
  };

  return (
    <>
      <p className="muted small">Plan a shoot day by scene (a product at a spot, like &ldquo;Hydro Hauler, base &amp; pseudo multipitch&rdquo;), pack for it, and tick it off on your phone at the crag. A shot that&apos;s in the can can go straight to the edit queue as a content card.</p>
      {canEdit && (
        <details className="card new-shoot">
          <summary><strong>+ New shoot</strong></summary>
          <form action={createShoot} className="stack-form">
            <input name="name" required placeholder="Crag or plan, e.g. Donner Summit" aria-label="Shoot name" />
            <div className="form-row">
              <label>Date<input type="date" name="date" /></label>
              <label>Location / spots<input name="location" placeholder="Black Wall + Space Wall" /></label>
              <label>Crew<input name="crew" placeholder="Brent, Mantas" /></label>
            </div>
            {withPack.length > 0 && (
              <label>Start the packing list from
                <select name="copyPackFrom" defaultValue={String(withPack[0].id)}>
                  <option value="">Nothing (empty list)</option>
                  {withPack.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}{s.date ? ` (${s.date})` : ""}</option>)}
                </select>
              </label>
            )}
            <PendingButton pendingText="Creating…">Create shoot</PendingButton>
          </form>
        </details>
      )}
      {upcoming.length > 0 && <><h2>Coming up</h2><ul className="shoot-rows">{upcoming.map(row)}</ul></>}
      {undated.length > 0 && <><h2>Idea lists (no date yet)</h2><ul className="shoot-rows">{undated.map(row)}</ul></>}
      {past.length > 0 && <><h2>Past shoots</h2><ul className="shoot-rows">{past.map(row)}</ul></>}
      {!all.length && <p className="muted">No shoots yet.</p>}
    </>
  );
}
