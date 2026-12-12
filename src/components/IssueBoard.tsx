"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { moveIssue } from "@/app/products/issues/actions";

export interface BoardCard {
  id: string;
  title: string;
  sku: string;
  skuName: string;
  meta: string;
  comments: number;
}
export interface BoardColumn {
  name: string;
  cards: BoardCard[];
}

const slug = (s: string) => s.replace(/\W+/g, "-").toLowerCase();

/**
 * The open-issues board: drag a card to another priority column, or onto Done. Click anywhere on a
 * card to open it. Moves show at once and are saved in the background.
 */
export function IssueBoard({ columns, canEdit, doneCount = 0, doneHref }: { columns: BoardColumn[]; canEdit: boolean; doneCount?: number; doneHref?: string }) {
  const router = useRouter();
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
    if (to === "Done") setJustClosed((j) => [card.title, ...j].slice(0, 3));
    setCols((cs) => cs.map((c) => (c.name === from.name ? { ...c, cards: c.cards.filter((x) => x.id !== id) } : c.name === to ? { ...c, cards: [...c.cards, card] } : c)));
    const r = await moveIssue(id, to).catch((e: unknown) => ({ ok: false, message: e instanceof Error ? e.message : String(e) }));
    if (!r.ok) {
      setError(r.message ?? "Couldn't move that card.");
      setCols(columns);
      if (to === "Done") setJustClosed((j) => j.filter((t) => t !== card.title));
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
            const id = e.dataTransfer.getData("text/issue-id");
            if (id) drop(name, id);
          },
        }
      : {};

  return (
    <>
      {error && <p className="error">{error}</p>}
      {canEdit && <p className="muted small">Drag a card to change its priority, or onto Done to close it. Click a card to open it.</p>}
      <div className="board">
        {cols.map((col) => (
          <div key={col.name} className={`board-col prio-${slug(col.name)}${over === col.name ? " drop-over" : ""}`} {...target(col.name)}>
            <h3>{col.name} <span className="muted">{col.cards.length}</span></h3>
            {col.cards.map((c) => (
              <article
                key={c.id}
                className="issue-card clickable"
                draggable={canEdit}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/issue-id", c.id);
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => router.push(`/products/issues/${encodeURIComponent(c.id)}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") router.push(`/products/issues/${encodeURIComponent(c.id)}`);
                }}
                tabIndex={0}
                role="link"
                aria-label={c.title}
              >
                <div className="issue-product">
                  <strong>{c.skuName || c.sku}</strong>{" "}
                  <Link className="plain-link small" href={`/products/${encodeURIComponent(c.sku)}`} onClick={(e) => e.stopPropagation()}>{c.sku}</Link>
                </div>
                <span className="issue-title">{c.title}</span>
                <p className="small muted">
                  {c.meta.replace(/^ · /, "")}
                  {c.comments ? ` · 💬 ${c.comments}` : ""}
                </p>
              </article>
            ))}
          </div>
        ))}
        {canEdit && (
          <div className={`board-col board-done${over === "Done" ? " drop-over" : ""}`} {...target("Done")}>
            <h3>Done {doneHref ? <Link className="plain-link small" href={doneHref}>{doneCount} closed</Link> : null}</h3>
            <p className="muted small">Drop a card here to close it. It leaves the board right away.</p>
            {justClosed.map((t) => <p key={t} className="small done-flash">✓ {t}</p>)}
          </div>
        )}
      </div>
    </>
  );
}
