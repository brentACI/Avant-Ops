import { SettingsTabs } from "@/components/SettingsTabs";
import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readFeedback } from "@/lib/feedback";
import { SheetError } from "@/components/SheetError";
import { FeedbackStatusForm } from "@/components/FeedbackStatusForm";

export const metadata: Metadata = { title: "Feedback" };

const VIEWS = { open: "Open", bugs: "Bugs", features: "Features", done: "Done", all: "All" } as const;
type View = keyof typeof VIEWS;

export default function FeedbackPage(props: PageProps<"/feedback">) {
  return (
    <section>
      <h1>Settings</h1>
      <SettingsTabs current="feedback" />
      <h2>Feedback</h2>
      <p className="muted">
        Feature ideas and bug reports from the + button in the corner of every page. They&apos;re kept in the Feedback tab of the
        database, so Claude can read them when you plan the next build.
      </p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <List searchParams={props.searchParams} />
      </Suspense>
    </section>
  );
}

async function List({ searchParams }: { searchParams: PageProps<"/feedback">["searchParams"] }) {
  const user = await getCurrentUser("users");
  if (!user) return <p className="error">Only admins can see the feedback list. Anyone can add to it with the + button.</p>;
  const sp = await searchParams;
  const view: View = typeof sp.view === "string" && sp.view in VIEWS ? (sp.view as View) : "open";
  let items;
  try {
    items = await readFeedback(getDb());
  } catch (e) {
    return <SheetError error={e} />;
  }
  const isOpen = (s: string) => s === "New" || s === "Planned";
  const shown = items.filter((i) =>
    view === "all" ? true : view === "done" ? !isOpen(i.status) : isOpen(i.status) && (view === "open" || (view === "bugs" ? i.kind === "Bug" : i.kind === "Feature")),
  );
  return (
    <>
      <nav className="filters" aria-label="Show">
        {(Object.keys(VIEWS) as View[]).map((v) => (
          <Link key={v} href={v === "open" ? "/feedback" : `/feedback?view=${v}`} className={v === view ? "active" : undefined}>
            {VIEWS[v]}
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="muted">Nothing here yet.</p>
      ) : (
        <ul className="fb-list">
          {shown.map((i) => (
            <li key={i.id} className="card">
              <div className="fb-head">
                <span className={i.kind === "Bug" ? "pill pill-canceled" : "pill"}>{i.kind}</span>
                <span className="small muted">
                  {i.id} · {i.by} · {i.at.slice(0, 16).replace("T", " ")} UTC
                  {i.page && (
                    <>
                      {" · "}
                      <Link href={i.page} className="plain-link">
                        {i.page}
                      </Link>
                    </>
                  )}
                </span>
              </div>
              <p className="fb-text">{i.text}</p>
              {i.files.length > 0 && (
                <div className="fb-shots">
                  {i.files.map((f) => (
                    <a key={f} href={`/files/${f.split("/").map(encodeURIComponent).join("/")}`} target="_blank" rel="noreferrer" title="Open full size">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/files/${f.split("/").map(encodeURIComponent).join("/")}`} alt={`Screenshot for ${i.id}`} loading="lazy" />
                    </a>
                  ))}
                </div>
              )}
              <FeedbackStatusForm id={i.id} status={i.status} note={i.note} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
