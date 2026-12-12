import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { getCurrentUser, teamWith } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { BOARD_STAGES, cardChips, cardsToApprove, cardsWithChanges, shortTitle } from "@/lib/content";
import { cardComments, readCards } from "@/lib/marketing-content";
import { shortName } from "@/lib/people";
import { CONTENT_TYPES } from "@/schema/db";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";
import { KanbanBoard, type KanbanColumn } from "@/components/KanbanBoard";
import { PendingButton } from "@/components/PendingButton";
import { createContent, moveContent } from "./actions";

export const metadata: Metadata = { title: "Content flow" };

export default function ContentPage({ searchParams }: PageProps<"/marketing/content">) {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/content" />
      <Suspense fallback={<p className="muted">Loading the board…</p>}>
        <Board searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function Board({ searchParams }: { searchParams: PageProps<"/marketing/content">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sp = await searchParams;
  const type = typeof sp.type === "string" ? sp.type : "";
  let records, comments, team;
  try {
    const db = getDb();
    [records, comments, team] = await Promise.all([readCards(db), cardComments(db), teamWith("marketing.edit")]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  await connection();
  const today = todayIso(reportTimeZone());
  const { names, people } = team;
  const cards = records.map((r) => r.values);
  const counts = new Map<string, number>();
  for (const c of comments) counts.set(String(c.cardId), (counts.get(String(c.cardId)) ?? 0) + 1);
  const shown = cards.filter((c) => !type || c.type === type);
  const posted = cards.filter((c) => c.stage === "Posted").length;
  const canEdit = user.can("marketing.edit");
  const toApprove = cardsToApprove(cards, user);
  const changes = cardsWithChanges(cards, user);
  const others = people.filter((p) => p.email !== user.email).map((p) => p.name.split(/\s+/)[0]);

  const columns: KanbanColumn[] = BOARD_STAGES.map((stage) => ({
    name: stage,
    cards: shown
      .filter((c) => c.stage === stage)
      .sort((a, b) => String(a.postDate || "9999").localeCompare(String(b.postDate || "9999")) || String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")))
      .map((c) => ({
        id: String(c.id),
        title: shortTitle(String(c.title)),
        kicker: String(c.type ?? ""),
        meta: c.owner ? shortName(c.owner, names) : "",
        comments: counts.get(String(c.id)) ?? 0,
        chips: cardChips(c, user, today, names),
      })),
  }));
  const q = (t: string) => (t ? `?type=${encodeURIComponent(t)}` : "");

  return (
    <>
      {canEdit && (toApprove.length > 0 || changes.length > 0) && (
        <p className="card notice">
          {toApprove.length > 0 && <><strong>{toApprove.length} to approve:</strong> {toApprove.map((c, i) => <span key={String(c.id)}>{i ? ", " : ""}<Link className="po-link" href={`/marketing/content/${encodeURIComponent(String(c.id))}`}>{shortTitle(String(c.title))}</Link></span>)}. </>}
          {changes.length > 0 && <><strong>{changes.length} with changes asked:</strong> {changes.map((c, i) => <span key={String(c.id)}>{i ? ", " : ""}<Link className="po-link" href={`/marketing/content/${encodeURIComponent(String(c.id))}`}>{shortTitle(String(c.title))}</Link></span>)}.</>}
        </p>
      )}
      <p className="muted small">
        Ideas wait on the <Link className="po-link" href="/marketing/ideas">Content ideas</Link> tab. Needs approval means the other collaborator
        {others.length ? ` (${others.join(", ")} for you)` : ""} approves: whoever sends a card can&apos;t approve it, and it shows in the approver&apos;s notifications. Give approvals two weeks of lead time before the post date.
      </p>
      <nav className="filters" aria-label="Type">
        <Link href="/marketing/content" className={type ? "" : "active"}>All types</Link>
        {CONTENT_TYPES.filter((t) => cards.some((c) => c.type === t && c.stage !== "Idea" && c.stage !== "Posted")).map((t) => (
          <Link key={t} href={`/marketing/content${q(t)}`} className={t === type ? "active" : ""}>{t}</Link>
        ))}
      </nav>
      {canEdit && (
        <form action={createContent} className="inline-form quick-add">
          <input type="hidden" name="stage" value="In progress" />
          <input name="title" required placeholder='New card, e.g. "REEL | Cache loops 101"' aria-label="New card title" className="grow" />
          <select name="type" aria-label="Type" defaultValue="">
            <option value="">Type from title</option>
            {CONTENT_TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          <input type="date" name="postDate" aria-label="Post date" title="Post date" />
          <PendingButton pendingText="Adding…">Add card</PendingButton>
        </form>
      )}
      <KanbanBoard
        columns={columns}
        canEdit={canEdit}
        move={moveContent}
        hrefBase="/marketing/content"
        colClass="stage"
        hint="Drag a card along as it moves: In progress → Needs approval (the other person approves) → Approved → Scheduled, then onto Posted. Click a card to open it."
        closing={{ name: "Posted", count: posted, href: "/marketing/content/posted", linkText: "posted", help: "Drop a scheduled card here once it's live. It leaves the board." }}
      />
    </>
  );
}
