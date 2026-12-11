import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { readSettings } from "@/lib/records";
import { linkIcon, parseLinks } from "@/lib/marketing";
import { SheetError } from "@/components/SheetError";
import { MarketingNav } from "@/components/MarketingNav";

export const metadata: Metadata = { title: "Quick links · Marketing" };

export default function MarketingLinksPage() {
  return (
    <section>
      <h1>Marketing</h1>
      <MarketingNav active="/marketing/links" />
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Links />
      </Suspense>
    </section>
  );
}

async function Links() {
  const user = await getCurrentUser("marketing.view");
  if (!user) return <p className="error">You don&apos;t have access to this page. Ask an Avant HQ admin to give you a role that includes it.</p>;
  let links;
  try {
    links = parseLinks((await readSettings(getDb())).values["marketing.links"] ?? "");
  } catch (e) {
    return <SheetError error={e} />;
  }
  const edit = user.can("settings.edit") ? (
    <p className="small muted">
      Change these in <Link href="/settings#marketing" className="plain-link">Settings → Marketing</Link> (one &quot;Label | https://…&quot; per line).
    </p>
  ) : null;
  if (!links.length) return <>{<p className="muted">No quick links yet.</p>}{edit}</>;
  return (
    <>
      <ul className="cards">
        {links.map((l) => (
          <li key={l.url}>
            <a href={l.url} target="_blank" rel="noopener noreferrer">
              <strong><span className="link-icon" aria-hidden="true">{linkIcon(l.url)}</span>{l.label} ↗</strong>
              <span>{new URL(l.url).hostname.replace(/^www\./, "")}</span>
            </a>
          </li>
        ))}
      </ul>
      {edit}
    </>
  );
}
