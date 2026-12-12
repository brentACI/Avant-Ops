"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

export interface ShootLine {
  id: string;
  text: string;
  kind: string | null;
  done: boolean;
  doneBy: string;
  cardId: string;
}
export interface ShootGroup {
  name: string;
  lines: ShootLine[];
}

/**
 * One list of a shoot day (the shots by scene, or the packing list by kit), made for a phone at the crag:
 * big tap targets, the tick shows at once and saves in the background, "Hide done" leaves only what's
 * left. Each line's ⋯ opens its extras: make a content card from a shot, or delete the line.
 */
export function ShootChecklist({
  shootId,
  list,
  groups,
  canEdit,
  tick,
  addLines,
  deleteLine,
  toCard,
}: {
  shootId: string;
  list: "Shot" | "Pack";
  groups: ShootGroup[];
  canEdit: boolean;
  tick: (id: string, done: boolean) => Promise<{ ok: boolean; message?: string }>;
  addLines: (form: FormData) => Promise<void>;
  deleteLine: (form: FormData) => Promise<void>;
  toCard?: (form: FormData) => Promise<void>;
}) {
  const [flip, setFlip] = useState<Record<string, boolean>>({});
  const [hideDone, setHideDone] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();
  const isDone = (l: ShootLine) => flip[l.id] ?? l.done;
  const total = groups.reduce((n, g) => n + g.lines.length, 0);
  const done = groups.reduce((n, g) => n + g.lines.filter(isDone).length, 0);

  const toggle = (l: ShootLine) => {
    if (!canEdit) return;
    const next = !isDone(l);
    setFlip((f) => ({ ...f, [l.id]: next }));
    start(async () => {
      const r = await tick(l.id, next).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
      if (!r.ok) {
        setError(r.message ?? "Couldn't save that tick.");
        setFlip((f) => ({ ...f, [l.id]: !next }));
      } else setError(null);
    });
  };
  const run = (action: (f: FormData) => Promise<void>, id: string) =>
    start(async () => {
      const f = new FormData();
      f.set("id", id);
      await action(f);
      setOpen(null);
    });

  return (
    <div className="shoot-list">
      <div className="shoot-list-head">
        <strong>{done} of {total} {list === "Shot" ? "shots" : "packed"}</strong>
        <progress max={total || 1} value={done} aria-label={`${done} of ${total} done`} />
        <label className="small"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Hide done</label>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {groups.map((g) => {
        const lines = g.lines.filter((l) => !hideDone || !isDone(l));
        const gDone = g.lines.filter(isDone).length;
        return (
          <section key={g.name} className="shoot-group">
            <h3>
              {g.name} <span className="muted small">{gDone}/{g.lines.length}</span>
            </h3>
            {lines.length === 0 && g.lines.length > 0 ? <p className="muted small">All done ✓</p> : null}
            <ul className="shoot-lines">
              {lines.map((l) => (
                <li key={l.id} className={isDone(l) ? "done" : ""}>
                  <button type="button" className="shoot-tick" aria-pressed={isDone(l)} onClick={() => toggle(l)} disabled={!canEdit}>
                    <span className="box" aria-hidden>{isDone(l) ? "✓" : ""}</span>
                    <span className="shoot-text">
                      {l.kind ? <span className="shot-kind">{l.kind}</span> : null}
                      {l.text}
                      {isDone(l) && l.doneBy && flip[l.id] === undefined ? <span className="muted small"> · {l.doneBy}</span> : null}
                    </span>
                  </button>
                  {l.cardId ? <Link className="plain-link small card-link" href={`/marketing/content/${encodeURIComponent(l.cardId)}`}>card</Link> : null}
                  {canEdit && (
                    <button type="button" className="line-more" aria-label={`More for ${l.text}`} aria-expanded={open === l.id} onClick={() => setOpen((o) => (o === l.id ? null : l.id))}>⋯</button>
                  )}
                  {open === l.id && (
                    <span className="line-actions">
                      {toCard && !l.cardId && <button type="button" className="secondary" onClick={() => run(toCard, l.id)}>→ Content card (edit queue)</button>}
                      <button type="button" className="danger" onClick={() => run(deleteLine, l.id)}>Delete line</button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {canEdit && (adding === g.name ? (
              <form action={async (f) => { await addLines(f); setAdding(null); }} className="add-lines">
                <input type="hidden" name="shootId" value={shootId} />
                <input type="hidden" name="list" value={list} />
                <input type="hidden" name="group" value={g.name} />
                <textarea name="text" required rows={2} autoFocus placeholder={list === "Shot" ? "REEL | What it shows (one per line)" : "Item (one per line)"} aria-label={`Add to ${g.name}`} />
                <span className="row-actions"><button type="submit">Add</button><button type="button" className="secondary" onClick={() => setAdding(null)}>Cancel</button></span>
              </form>
            ) : (
              <button type="button" className="link-button small" onClick={() => setAdding(g.name)}>+ Add to {g.name}</button>
            ))}
          </section>
        );
      })}
    </div>
  );
}
