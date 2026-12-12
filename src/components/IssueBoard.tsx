"use client";

import { useMemo } from "react";
import { moveIssue } from "@/app/products/issues/actions";
import { KanbanBoard, type KanbanColumn } from "./KanbanBoard";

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

/**
 * The open-issues board: drag a card to another priority column, or onto Done. Click anywhere on a
 * card to open it. Moves show at once and are saved in the background (KanbanBoard).
 */
export function IssueBoard({ columns, canEdit, doneCount = 0, doneHref }: { columns: BoardColumn[]; canEdit: boolean; doneCount?: number; doneHref?: string }) {
  // Memoized: the board resets its local copy whenever this array changes identity.
  const cols: KanbanColumn[] = useMemo(() => columns.map((col) => ({
    name: col.name,
    cards: col.cards.map((c) => ({
      id: c.id,
      title: c.title,
      kicker: c.skuName || c.sku,
      kickerLink: { text: c.sku, href: `/products/${encodeURIComponent(c.sku)}` },
      meta: c.meta,
      comments: c.comments,
    })),
  })), [columns]);
  return (
    <KanbanBoard
      columns={cols}
      canEdit={canEdit}
      move={moveIssue}
      hrefBase="/products/issues"
      colClass="prio"
      hint="Drag a card to change its priority, or onto Done to close it. Click a card to open it."
      closing={{ name: "Done", count: doneCount, href: doneHref, linkText: "closed", help: "Drop a card here to close it. It leaves the board right away." }}
    />
  );
}
