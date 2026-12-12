import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser, teamWith } from "@/lib/user";
import { readCards } from "@/lib/marketing-content";
import { shortName } from "@/lib/people";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";

export const metadata: Metadata = { title: "Posted content" };

export default function PostedPage() {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/content" />
      <p><Link href="/marketing/content" className="back">← Content flow</Link></p>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Posted />
      </Suspense>
    </section>
  );
}

async function Posted() {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let records, team;
  try {
    [records, team] = await Promise.all([readCards(getDb()), teamWith("marketing.edit")]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  const rows = records.map((r) => r.values).filter((c) => c.stage === "Posted").sort((a, b) => String(b.postedAt ?? "").localeCompare(String(a.postedAt ?? "")));
  if (!rows.length) return <p className="muted">Nothing posted from HQ yet. Drop a card on Posted once it&apos;s live.</p>;
  return (
    <div className="table-wrap">
      <table className="grid">
        <thead><tr><th>Posted</th><th>Type</th><th>Content</th><th>Approved by</th><th>Owner</th></tr></thead>
        <tbody>
          {rows.map((c) => (
            <tr key={String(c.id)}>
              <td>{String(c.postedAt ?? "")}</td>
              <td className="small">{String(c.type ?? "")}</td>
              <td className="wrap"><Link className="plain-link" href={`/marketing/content/${encodeURIComponent(String(c.id))}`}>{String(c.title)}</Link></td>
              <td className="small">{shortName(c.approvedBy, team.names)}</td>
              <td className="small">{shortName(c.owner, team.names)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
