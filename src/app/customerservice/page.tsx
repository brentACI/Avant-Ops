import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import { IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from "next/font/google";
import { CsDesk } from "@/components/CsDesk";
import { loadDesk } from "./actions";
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
      </Suspense>
      <CsDesk initial={data} />
    </>
  );
}

/** Cold sales pitches the desk labeled and archived this week, so a wrong call is easy to spot. */
