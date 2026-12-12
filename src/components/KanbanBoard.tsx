"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

export interface KanbanCard {
  id: string;
  title: string;
  /** A small line above the title (the product name, the content type). */
  kicker?: string;
  /** A link next to the kicker (the SKU on product issues). */
  kickerLink?: { text: string; href: string };
  meta: string;
  comments: number;
  chips?: { text: string; tone: "red" | "amber" | "green" | "gray"; title?: string }[];
}
export interface KanbanColumn {
  name: string;
  cards: KanbanCard[];
}

const slug = (s: string) => s.replace(/\W+/g, "-").toLowerCase();

/**
 * A Trello-style board: drag a card to another column, or onto the closing column (Done, Posted). Click
 * anywhere on a card to open it. Moves show at once and are saved in the background; a refused move
 * (the server says why) snaps back. Used by Product issues and Marketing's content flow.
 */
export function KanbanBoard({
  columns,
  canEdit,
  move,
  hrefBase,
  closing,
  hint,
  colClass = "col",
}: {
  columns: KanbanColumn[];
  canEdit: boolean;
  move: (id: string, to: string) => Promise<{ ok: boolean; message?: string }>;
  /** Cards open at `${hrefBase}/<id>`. */
  hrefBase: string;
  /** The drop zone that closes a card ("Done", "Posted"), with a link to the closed ones. */
  closing?: { name: string; count: number; href?: string; linkText: string; help: string };
  hint?: string;
  /** Column class prefix: `${colClass}-${slug(name)}` (the issues board colours by priority). */
  colClass?: string;
}) {
  const router = useRouter();
  const cardHref = (id: string) => `${hrefBase}/${encodeURIComponent(id)}`;
  const [cols, setCols] = useState(columns);
  const [shown, setShown] = useState(columns);
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justClosed, setJustClosed] = useState<string[]>([]);
  // New data from the server (after a save or a reload) replaces the local copy.
  if (columns !== shown) {
    setShown(columns);
    setCols(columns);
  }

  const drop = async (to: string, id: string) => {
    setOver(null);
    const from = cols.find((c) => c.cards.some((x) => x.id === id));
    if (!from || from.name === to) return;
    const card = from.cards.find((x) => x.id === id)!;
    const closingIt = to === closing?.name;
    if (closingIt) setJustClosed((j) => [card.title, ...j].slice(0, 3));
    setCols((cs) => cs.map((c) => (c.name === from.name ? { ...c, cards: c.cards.filter((x) => x.id !== id) } : c.name === to ? { ...c, cards: [...c.cards, card] } : c)));
    const r = await move(id, to).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
    if (!r.ok) {
      setError(r.message ?? "Couldn't move that card.");
      setCols(columns);
      if (closingIt) setJustClosed((j) => j.filter((t) => t !== card.title));
    } else setError(null);
    router.refresh();
  };

  const target = (name: string) =>
    canEdit
      ? {
          onDragOver: (e: React.DragEvent) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (over !== name) setOver(name);
          },
          onDragLeave: () => setOver((o) => (o === name ? null : o)),
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            const id = e.dataTransfer.getData("text/card-id");
            if (id) drop(name, id);
          },
        }
      : {};

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      {canEdit && hint && <p className="muted small">{hint}</p>}
      <div className="board">
        {cols.map((col) => (
          <div key={col.name} className={`board-col ${colClass}-${slug(col.name)}${over === col.name ? " drop-over" : ""}`} {...target(col.name)}>
            <h3>{col.name} <span className="muted">{col.cards.length}</span></h3>
            {col.cards.map((c) => (
              <article
                key={c.id}
                className="issue-card clickable"
                draggable={canEdit}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/card-id", c.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => router.push(cardHref(c.id))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") router.push(cardHref(c.id));
                }}
                tabIndex={0}
                role="link"
                aria-label={c.title}
              >
                {(c.kicker || c.kickerLink) && (
                  <div className="issue-product">
                    {c.kicker ? <strong>{c.kicker}</strong> : null}{" "}
                    {c.kickerLink ? <Link className="plain-link small" href={c.kickerLink.href} onClick={(e) => e.stopPropagation()}>{c.kickerLink.text}</Link> : null}
                  </div>
                )}
                <span className="issue-title">{c.title}</span>
                {c.chips?.length ? (
                  <span className="chips">
                    {c.chips.map((x) => <span key={x.text} className={`chip chip-${x.tone}`} title={x.title}>{x.text}</span>)}
                  </span>
                ) : null}
                {(c.meta || c.comments) ? (
                  <p className="small muted">
                    {c.meta.replace(/^ · /, "")}
                    {c.comments ? `${c.meta ? " · " : ""}💬 ${c.comments}` : ""}
                  </p>
                ) : null}
              </article>
            ))}
          </div>
        ))}
        {canEdit && closing && (
          <div className={`board-col board-done${over === closing.name ? " drop-over" : ""}`} {...target(closing.name)}>
            <h3>{closing.name} {closing.href ? <Link className="plain-link small" href={closing.href}>{closing.count} {closing.linkText}</Link> : null}</h3>
            <p className="muted small">{closing.help}</p>
            {justClosed.map((t) => <p key={t} className="small done-flash">✓ {t}</p>)}
          </div>
        )}
      </div>
    </>
  );
}
