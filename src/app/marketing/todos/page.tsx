import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getDb } from "@/lib/sheets";
import { getCurrentUser, teamWith } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { readTodos } from "@/lib/marketing-content";
import { dueTone, type DueTone } from "@/lib/todos";
import { isMe, personKey, samePerson, shortName } from "@/lib/people";
import { TODO_REPEATS } from "@/schema/db";
import type { CellValue } from "@/schema/types";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";
import { PendingButton } from "@/components/PendingButton";
import { ConfirmButton } from "@/components/ConfirmButton";
import { TodoTick } from "@/components/TodoTick";
import { NoteBody } from "@/components/NoteBody";
import { addTodo, deleteTodo, pullMeetingNotes, saveTodo, tickTodo } from "./actions";

export const metadata: Metadata = { title: "To-dos" };

export default function TodosPage({ searchParams }: PageProps<"/marketing/todos">) {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/todos" />
      <Suspense fallback={<p className="muted">Loading to-dos…</p>}>
        <Todos searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

type Values = Record<string, CellValue>;
const BUCKETS: { tone: DueTone; title: string }[] = [
  { tone: "overdue", title: "Late" },
  { tone: "today", title: "Today" },
  { tone: "soon", title: "This week" },
  { tone: "later", title: "Later" },
  { tone: "none", title: "No date" },
];

async function Todos({ searchParams }: { searchParams: PageProps<"/marketing/todos">["searchParams"] }) {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  const sp = await searchParams;
  let records, team;
  try {
    [records, team] = await Promise.all([readTodos(getDb()), teamWith("marketing.edit")]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  await connection();
  const today = todayIso(reportTimeZone());
  const { names, people } = team;
  const rows = records.map((r) => r.values);
  const open = rows.filter((r) => r.status !== "Done");
  const done = rows.filter((r) => r.status === "Done").sort((a, b) => String(b.doneAt ?? "").localeCompare(String(a.doneAt ?? ""))).slice(0, 30);
  // Everyone who owns something, plus the collaborators, as filter chips.
  // A row's owner may be an email or a first name (from Trello or the meeting notes): match it to a person.
  const ownerKey = (o: unknown) => {
    const p = people.find((x) => samePerson(o, x.email) || samePerson(o, x.name));
    return p ? personKey(p.name) : personKey(o);
  };
  const owners = new Map<string, string>();
  for (const p of people) owners.set(personKey(p.name), p.name.split(/\s+/)[0]);
  for (const r of open) if (r.owner && !owners.has(ownerKey(r.owner))) owners.set(ownerKey(r.owner), shortName(r.owner, names));
  const mine = (r: Values) => isMe(r.owner, user);
  // Mine by default; when nothing is mine, show everyone's instead of an empty page.
  const who = typeof sp.who === "string" ? sp.who : open.some(mine) ? "me" : "all";
  const shown = open.filter((r) => (who === "all" ? true : who === "me" ? mine(r) : who === "none" ? !r.owner : !!r.owner && ownerKey(r.owner) === who));
  const canEdit = user.can("marketing.edit");
  const mineCount = open.filter(mine).length;

  const item = (r: Values) => {
    const id = String(r.id);
    const tone = dueTone(r.due, today);
    return (
      <li key={id} className={`todo tone-${tone}`}>
        <TodoTick id={id} done={r.status === "Done"} label={String(r.text)} tick={tickTodo} disabled={!canEdit} />
        <details className="todo-body">
          <summary>
            <span className="todo-text">{String(r.text)}</span>
            <span className="todo-meta small">
              {r.owner && who !== "me" ? <span className="chip chip-gray">{shortName(r.owner, names)}</span> : null}
              {r.due ? <span className={`chip ${tone === "overdue" ? "chip-red" : tone === "today" ? "chip-amber" : "chip-gray"}`}>{tone === "overdue" ? "Due " : ""}{String(r.due).slice(5).replace("-", "/")}</span> : null}
              {r.repeats ? <span className="chip chip-gray" title={`Repeats ${String(r.repeats).toLowerCase()}`}>↻ {String(r.repeats)}</span> : null}
              {r.notes ? <span className="muted" title="Has notes">📝</span> : null}
            </span>
          </summary>
          {r.notes ? <div className="small"><NoteBody text={String(r.notes)} /></div> : null}
          <p className="small muted">
            {r.source && /^https?:/.test(String(r.source)) ? <a className="plain-link" href={String(r.source)} target="_blank" rel="noreferrer">From Trello</a> : r.source ? String(r.source).replace(/:.*$/, "") : ""}
            {r.doneAt && r.repeats ? ` · last done ${String(r.doneAt).slice(0, 10)}${r.doneBy ? ` by ${shortName(r.doneBy, names)}` : ""}` : ""}
          </p>
          {canEdit && (
            <form action={saveTodo} className="stack-form todo-edit">
              <input type="hidden" name="id" value={id} />
              <input name="text" defaultValue={String(r.text)} required aria-label="To-do" />
              <div className="form-row">
                <label>Owner<OwnerSelect people={people} value={String(r.owner ?? "")} /></label>
                <label>Due<input type="date" name="due" defaultValue={String(r.due ?? "")} /></label>
                <label>Repeats
                  <select name="repeats" defaultValue={String(r.repeats ?? "")}>
                    <option value="">No</option>
                    {TODO_REPEATS.map((x) => <option key={x}>{x}</option>)}
                  </select>
                </label>
              </div>
              <textarea name="notes" rows={2} defaultValue={String(r.notes ?? "")} placeholder="Notes" aria-label="Notes" />
              <span className="row-actions">
                <PendingButton pendingText="Saving…">Save</PendingButton>
                <ConfirmButton action={deleteTodo} fields={{ id }} label="Delete" />
              </span>
            </form>
          )}
        </details>
      </li>
    );
  };

  return (
    <>
      {sp.ok ? <p className="ok card">{String(sp.ok)}</p> : null}
      {sp.error ? <p className="error" role="alert">{String(sp.error)}</p> : null}
      <p className="muted small">The marketing scratch pad: quick to-dos, the ongoing ones that repeat, and the Action Items from the weekly meeting notes. Tick a repeating one and it comes back on its next date.</p>
      {canEdit && (
        <form action={addTodo} className="inline-form quick-add">
          <input name="text" required placeholder="Add a to-do…" aria-label="New to-do" className="grow" />
          <OwnerSelect people={people} value={user.email} />
          <input type="date" name="due" aria-label="Due" title="Due" />
          <select name="repeats" aria-label="Repeats" defaultValue="">
            <option value="">Once</option>
            {TODO_REPEATS.map((x) => <option key={x}>{x}</option>)}
          </select>
          <PendingButton pendingText="Adding…">Add</PendingButton>
        </form>
      )}
      <nav className="filters" aria-label="Whose">
        <Link href="/marketing/todos?who=me" className={who === "me" ? "active" : ""}>Mine ({mineCount})</Link>
        {[...owners].filter(([k]) => !isMe(k, user)).map(([k, label]) => (
          <Link key={k} href={`/marketing/todos?who=${encodeURIComponent(k)}`} className={who === k ? "active" : ""}>{label} ({open.filter((r) => !!r.owner && ownerKey(r.owner) === k).length})</Link>
        ))}
        {open.some((r) => !r.owner) && <Link href="/marketing/todos?who=none" className={who === "none" ? "active" : ""}>No owner ({open.filter((r) => !r.owner).length})</Link>}
        <Link href="/marketing/todos?who=all" className={who === "all" ? "active" : ""}>Everyone ({open.length})</Link>
      </nav>
      {!shown.length && <p className="muted">Nothing open here. 🎉</p>}
      {BUCKETS.map((b) => {
        const xs = shown.filter((r) => dueTone(r.due, today) === b.tone).sort((x, y) => String(x.due ?? "").localeCompare(String(y.due ?? "")) || String(x.createdAt ?? "").localeCompare(String(y.createdAt ?? "")));
        return xs.length ? (
          <section key={b.tone} className="todo-bucket">
            <h3 className={b.tone === "overdue" ? "danger-text" : undefined}>{b.title} <span className="muted small">{xs.length}</span></h3>
            <ul className="todos">{xs.map(item)}</ul>
          </section>
        ) : null;
      })}
      {canEdit && (
        <details className="card meeting-pull">
          <summary><strong>Pull from meeting notes</strong> <span className="muted small">the newest meeting&apos;s Action Items</span></summary>
          <p className="small muted">Reads the team meeting notes doc set in Settings → Marketing and adds each Action Item under the person it&apos;s listed for. Items already pulled are skipped, and struck-through ones are left out. If HQ can&apos;t open the doc, paste the Action Items section here instead.</p>
          <form action={pullMeetingNotes} className="stack-form">
            <textarea name="pasted" rows={4} placeholder={"Optional: paste the Action Items, e.g.\nMantas\n- YouTube Shorts Google Campaign\nBrent\n- Plan the new product shoot"} aria-label="Pasted action items" />
            <PendingButton pendingText="Reading the notes…">Pull action items</PendingButton>
          </form>
        </details>
      )}
      {done.length > 0 && (
        <details className="todo-done">
          <summary className="muted">Done recently ({done.length})</summary>
          <ul className="todos">{done.map(item)}</ul>
        </details>
      )}
    </>
  );
}

function OwnerSelect({ people, value: raw }: { people: { email: string; name: string }[]; value: string }) {
  // "Mantas" (from Trello) selects Mantas's account.
  const value = people.find((p) => p.email === raw || samePerson(raw, p.email) || samePerson(raw, p.name))?.email ?? raw;
  const known = people.some((p) => p.email === value);
  return (
    <select name="owner" defaultValue={value} aria-label="Owner">
      <option value="">No owner</option>
      {people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}
      {value && !known ? <option value={value}>{value}</option> : null}
    </select>
  );
}
