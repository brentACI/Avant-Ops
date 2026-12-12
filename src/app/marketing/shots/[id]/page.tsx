import { shortName } from "@/lib/people";
import { Suspense } from "react";
import Link from "next/link";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readShoots } from "@/lib/marketing-content";
import { groupItems, PACK_TEMPLATES, parseShot, progress } from "@/lib/shoots";
import { SHOOT_STATUSES } from "@/schema/db";
import { SheetError } from "@/components/SheetError";
import { NoteBody } from "@/components/NoteBody";
import { PendingButton } from "@/components/PendingButton";
import { ShootChecklist, type ShootGroup } from "@/components/ShootChecklist";
import { addPackTemplate, addShootItems, deleteShootItem, resetList, saveShoot, shotToCard, tickShootItem } from "../actions";

export default function ShootPage({ params, searchParams }: PageProps<"/marketing/shots/[id]">) {
  return (
    <section>
      <p><Link href="/marketing/shots" className="back">← Shot lists</Link></p>
      <Suspense fallback={<p className="muted">Loading shoot…</p>}>
        <Shoot params={params} searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Shoot({ params, searchParams }: { params: PageProps<"/marketing/shots/[id]">["params"]; searchParams: PageProps<"/marketing/shots/[id]">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const id = decodeURIComponent((await params).id);
  const tab = (await searchParams).tab === "pack" ? "pack" : "shots";
  let data;
  try {
    data = await readShoots(getDb());
  } catch (e) {
    return <SheetError error={e} />;
  }
  const shoot = data.shoots.find((r) => r.values.id === id)?.values;
  if (!shoot) return <p className="error">No shoot {id}.</p>;
  const items = data.items.map((r) => r.values).filter((i) => i.shootId === id);
  const canEdit = user.can("marketing.edit");
  const list = tab === "pack" ? "Pack" : "Shot";
  const groups: ShootGroup[] = groupItems(items, list).map((g) => ({
    name: g.name,
    lines: g.items.map((i) => {
      const p = list === "Shot" ? parseShot(String(i.text)) : { kind: null, title: String(i.text), place: null };
      return { id: String(i.id), text: p.place ? `${p.place} · ${p.title}` : p.title, kind: p.kind, done: !!i.doneAt, doneBy: /trello/i.test(String(i.doneBy ?? "")) ? "" : shortName(i.doneBy), cardId: String(i.cardId ?? "") };
    }),
  }));
  const shots = progress(items, "Shot");
  const pack = progress(items, "Pack");
  const base = `/marketing/shots/${encodeURIComponent(id)}`;

  return (
    <>
      <div className="page-head">
        <h1>{String(shoot.name)}</h1>
      </div>
      <p className="muted small">
        {shoot.date ? String(shoot.date) : "No date yet"}
        {shoot.location ? ` · ${shoot.location}` : ""}
        {shoot.crew ? ` · ${shoot.crew}` : ""} · {String(shoot.status)}
        {shoot.source ? <> · <a className="plain-link" href={String(shoot.source)} target="_blank" rel="noreferrer">Trello card</a></> : null}
      </p>
      {shoot.notes ? <div className="card small"><NoteBody text={String(shoot.notes)} /></div> : null}

      <nav className="subnav shoot-tabs" aria-label="Lists">
        <Link href={base} className={tab === "shots" ? "active" : ""} aria-current={tab === "shots" ? "page" : undefined}>Shots {shots.total ? `${shots.done}/${shots.total}` : ""}</Link>
        <Link href={`${base}?tab=pack`} className={tab === "pack" ? "active" : ""} aria-current={tab === "pack" ? "page" : undefined}>Packing list {pack.total ? `${pack.done}/${pack.total}` : ""}</Link>
      </nav>

      <ShootChecklist
        key={tab}
        shootId={id}
        list={list}
        groups={groups}
        canEdit={canEdit}
        tick={tickShootItem}
        addLines={addShootItems}
        deleteLine={deleteShootItem}
        toCard={list === "Shot" ? shotToCard : undefined}
      />

      {canEdit && (
        <div className="card shoot-tools">
          <form action={addShootItems} className="stack-form">
            <input type="hidden" name="shootId" value={id} />
            <input type="hidden" name="list" value={list} />
            <h3>{list === "Shot" ? "Add a scene" : "Add a kit or bag"}</h3>
            <input name="group" required placeholder={list === "Shot" ? "Scene: product + spot, e.g. Tech-Tether (pseudo multipitch)" : "Kit, e.g. Camera & audio"} aria-label="Scene or kit name" />
            <textarea name="text" required rows={3} placeholder={list === "Shot" ? "One shot per line:\nREEL | Why is there a swivel?\nPHOTOS | On the harness" : "One item per line"} aria-label="Lines" />
            <PendingButton pendingText="Adding…">Add</PendingButton>
          </form>
          {list === "Pack" && (
            <form action={addPackTemplate} className="inline-form">
              <input type="hidden" name="shootId" value={id} />
              <select name="template" aria-label="Packing list starter" defaultValue="camera">
                {Object.entries(PACK_TEMPLATES).map(([k, t]) => <option key={k} value={k}>{t.group} ({t.items.length})</option>)}
              </select>
              <PendingButton pendingText="Adding…" className="secondary">Add starter list</PendingButton>
            </form>
          )}
          {(list === "Pack" ? pack.done : shots.done) > 0 && (
            <form action={resetList} className="inline-form">
              <input type="hidden" name="shootId" value={id} />
              <input type="hidden" name="list" value={list} />
              <PendingButton pendingText="Unticking…" className="secondary">Untick the whole {list === "Pack" ? "packing list" : "shot list"}</PendingButton>
            </form>
          )}
        </div>
      )}

      {canEdit && (
        <details className="edit-note">
          <summary className="button secondary">Edit shoot</summary>
          <form action={saveShoot} className="card stack-form">
            <input type="hidden" name="id" value={id} />
            <label>Name<input name="name" defaultValue={String(shoot.name)} required /></label>
            <div className="form-row">
              <label>Date<input type="date" name="date" defaultValue={String(shoot.date ?? "")} /></label>
              <label>Location<input name="location" defaultValue={String(shoot.location ?? "")} /></label>
              <label>Crew<input name="crew" defaultValue={String(shoot.crew ?? "")} /></label>
              <label>Status
                <select name="status" defaultValue={String(shoot.status)}>{SHOOT_STATUSES.map((s) => <option key={s}>{s}</option>)}</select>
              </label>
            </div>
            <label>Notes (framing, outfits, call time…)<textarea name="notes" rows={3} defaultValue={String(shoot.notes ?? "")} /></label>
            <PendingButton pendingText="Saving…">Save</PendingButton>
          </form>
        </details>
      )}
    </>
  );
}
