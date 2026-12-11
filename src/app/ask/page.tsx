import { Suspense } from "react";
import type { Metadata } from "next";
import { io } from "next/cache";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { todayIso } from "@/lib/forms";
import { reportTimeZone } from "@/lib/reports";
import { claudeClient, ClaudeNotConfiguredError } from "@/lib/cs/claude";
import { answerQuestion, sourcesFor } from "@/lib/ask";

export const metadata: Metadata = { title: "Ask" };

/** Answers from the Question bar (top right). Claude reads only the tables this person's role can open. */
export default function AskPage({ searchParams }: PageProps<"/ask">) {
  return (
    <section className="ask-page">
      <h1>Ask</h1>
      <Suspense fallback={null}>
        <AskBody searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function AskBody({ searchParams }: { searchParams: PageProps<"/ask">["searchParams"] }) {
  const q = (await searchParams).q;
  const question = (typeof q === "string" ? q : "").trim().slice(0, 1000);
  return (
    <>
      <form action="/ask" className="ask-big">
        <input name="q" defaultValue={question} placeholder="Ask about products, POs, inventory, shops…" aria-label="Your question" autoFocus={!question} />
        <button type="submit">Ask</button>
      </form>
      {question ? (
        <Suspense key={question} fallback={<p className="muted ask-thinking">Looking it up… (usually 5–20 seconds)</p>}>
          <Answer question={question} />
        </Suspense>
      ) : (
        <Sources />
      )}
    </>
  );
}

async function Sources() {
  const user = await getCurrentUser();
  if (!user) return null;
  const list = sourcesFor(user);
  return (
    <p className="muted small">
      Claude answers from the data your role can open: {list.length ? list.map((s) => s.table.tab).join(", ") : "nothing yet"}. It can&apos;t change anything.
    </p>
  );
}

async function Answer({ question }: { question: string }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">Sign in first.</p>;
  await io();
  let result;
  try {
    result = await answerQuestion(await claudeClient(), getDb(), user, question, todayIso(reportTimeZone()));
  } catch (e) {
    const msg = e instanceof ClaudeNotConfiguredError ? e.message : `Couldn't get an answer: ${e instanceof Error ? e.message : String(e)}`;
    return <p className="error">{msg}</p>;
  }
  return (
    <div className={`card ask-answer${result.ok ? "" : " fail"}`}>
      <div className="ask-text">{result.answer}</div>
      {result.read.length > 0 && <p className="muted small">Looked at: {result.read.join(", ")}</p>}
    </div>
  );
}
