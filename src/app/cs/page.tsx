import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from "next/font/google";
import { CsDesk } from "@/components/CsDesk";
import { loadDesk } from "./actions";
import { getDb } from "@/lib/sheets";
import { readTickets } from "@/lib/cs/store";
import { PITCH_FLAG } from "@/lib/cs/triage";
import "./desk.css";

export const metadata: Metadata = { title: "Customer Service Desk" };

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--cs-font" });
const plexCond = IBM_Plex_Sans_Condensed({ subsets: ["latin"], weight: ["600", "700"], variable: "--cs-font-cond" });

export default function CsPage() {
  return (
    <div className={`${plex.variable} ${plexCond.variable} csdesk-host`}>
      <Suspense fallback={<p className="muted">Loading tickets…</p>}>
        <Desk />
      </Suspense>
    </div>
  );
}

async function Desk() {
  await connection(); // tickets are live data: always render at request time
  const data = await loadDesk();
  if ("error" in data) return <p className="error">{data.error}</p>;
  return (
    <>
      <Suspense fallback={null}>
        <PitchNote />
      </Suspense>
      <CsDesk initial={data} />
    </>
  );
}

/** Cold sales pitches the desk labeled and archived this week, so a wrong call is easy to spot. */
async function pitchesThisWeek(): Promise<number> {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const ts = await readTickets(getDb()).catch(() => []);
  return ts.filter((t) => (t.flags ?? []).includes(PITCH_FLAG) && String(t.receivedAt ?? "") >= since).length;
}

async function PitchNote() {
  const n = await pitchesThisWeek();
  if (!n) return null;
  return (
    <p className="pitch-note">
      {n} cold sales pitch{n === 1 ? "" : "es"} archived in the last 7 days.{" "}
      <a href="https://mail.google.com/mail/#search/label%3Acold-pitch" target="_blank" rel="noreferrer">Skim them in Gmail</a> (label &ldquo;Cold pitch&rdquo;); move one back to the inbox if it was real.
    </p>
  );
}
