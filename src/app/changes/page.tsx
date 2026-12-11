import { Suspense } from "react";
import Link from "next/link";
import { getDb } from "@/lib/sheets";
import { getCurrentUser } from "@/lib/user";
import { shopifyConfigured } from "@/lib/shopify";
import { SheetError } from "@/components/SheetError";
import { ensureOrderChangeTables, listTickets, loadGuardrailSettings, type Ticket } from "@/lib/order-changes/service";
import type { GuardrailSettings } from "@/lib/order-changes/guardrails";
import { GuardrailSummary } from "@/components/GuardrailSummary";

export const metadata = { title: "Order changes" };

const TABS = [
  { key: "open", label: "Open" },
  { key: "approval", label: "Needs approval" },
  { key: "reply", label: "Reply to send" },
  { key: "done", label: "Done" },
  { key: "all", label: "All" },
];

function matches(t: Ticket, tab: string): boolean {
  switch (tab) {
    case "open": return t.status === "Open";
    case "approval": return t.status === "Open" && ["Suggested", "Failed", "Check Shopify"].includes(t.actionStatus);
    case "reply": return t.status === "Open" && t.replyStatus === "To send";
    case "done": return t.status === "Done";
    default: return true;
  }
}

export default function OrderChangesPage({ searchParams }: PageProps<"/changes">) {
  return (
    <section>
      <div className="page-head">
        <h1>Order changes</h1>
        <Link href="/changes/new" className="button">New request</Link>
      </div>
      <p className="muted">
        Customer requests to add, remove or swap products, or cancel an order. Requests that pass every guardrail are
        done in Shopify right away; the rest wait here for approval. The reply stays open until you mark it sent.
      </p>
      <Suspense fallback={<p className="muted">Loading from the Avant Ops DB…</p>}>
        <TicketList searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

async function TicketList({ searchParams }: { searchParams: PageProps<"/changes">["searchParams"] }) {
  const user = await getCurrentUser();
  if (!user) return <p className="error">You need an Avant Climbing Google account to view this.</p>;
  const params = await searchParams;
  const tab = typeof params.tab === "string" ? params.tab : "open";

  let tickets: Ticket[];
  let settings: GuardrailSettings;
  try {
    const db = getDb();
    await ensureOrderChangeTables(db);
    [tickets, settings] = await Promise.all([listTickets(db), loadGuardrailSettings(db)]);
  } catch (error) {
    return <SheetError error={error} />;
  }
  const shown = tickets.filter((t) => matches(t, tab)).reverse();

  return (
    <>
      {!shopifyConfigured() && (
        <p className="error">Shopify isn&apos;t connected yet, so new requests can&apos;t be checked. See docs/SETUP.md, &quot;Shopify&quot;.</p>
      )}
      <GuardrailSummary s={settings} />
      <nav className="filters">
        {TABS.map((t) => (
          <Link key={t.key} href={`/changes?tab=${t.key}`} className={t.key === tab ? "active" : ""}>
            {t.label} ({tickets.filter((x) => matches(x, t.key)).length})
          </Link>
        ))}
      </nav>
      {shown.length === 0 ? (
        <p className="muted">Nothing here.</p>
      ) : (
        <table className="grid">
          <thead>
            <tr>
              <th>Ticket</th><th>Created</th><th>Order</th><th>Customer</th><th>Change</th><th>Action</th><th>Reply</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => {
              const v = t.record.values;
              return (
                <tr key={t.ticketId}>
                  <td><Link href={`/changes/${encodeURIComponent(t.ticketId)}`} className="po-link">{t.ticketId}</Link></td>
                  <td>{String(v.createdAt ?? "").slice(0, 16).replace("T", " ")}</td>
                  <td>{t.orderNumber}</td>
                  <td>{String(v.customerName ?? v.customerEmail ?? "")}</td>
                  <td className="wrap">{String(v.suggestedAction ?? "")}</td>
                  <td><span className={`pill pill-${t.actionStatus.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{t.actionStatus}</span></td>
                  <td>{t.replyStatus}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}
