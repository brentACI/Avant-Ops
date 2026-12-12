import { Suspense } from "react";
import { io } from "next/cache";
import Link from "next/link";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/user";
import { getDb } from "@/lib/sheets";
import { readSettings } from "@/lib/records";
import { isDemo } from "@/lib/services";
import { qbStatus } from "@/lib/quickbooks";
import { getQbApi } from "@/lib/qb-api";
import { allowedAccounts, readQbTxns, reviewAccountIds, type QbAccount, type QbTxnRow } from "@/lib/qb-transactions";
import { qbHistory } from "@/schema/db";
import { FinanceNav } from "@/components/FinanceNav";
import { SheetError } from "@/components/SheetError";
import { CheckQbButtons, PlaybookForm, TxnDoneList, TxnReview, type TxnView } from "@/components/QbTransactions";

export const metadata: Metadata = { title: "Transactions" };

const TABS = [
  { id: "review", label: "To review", status: "To review" },
  { id: "approved", label: "Approved", status: "Approved" },
  { id: "skipped", label: "Skipped", status: "Skipped" },
  { id: "qb", label: "Done in QuickBooks", status: "Done in QuickBooks" },
] as const;

export default function TransactionsPage({ searchParams }: PageProps<"/finance/transactions">) {
  return (
    <section>
      <h1>Finance</h1>
      <FinanceNav active="/finance/transactions" />
      <Suspense fallback={<p className="muted">Loading transactions…</p>}>
        <Transactions searchParams={searchParams} />
      </Suspense>
    </section>
  );
}

/** The chart of accounts, kept 10 minutes per server. */
let accountsCache: { at: number; value: Promise<QbAccount[]> } | null = null;
function chartOfAccounts(): Promise<QbAccount[]> {
  if (accountsCache && Date.now() - accountsCache.at < 10 * 60_000) return accountsCache.value;
  const value = getQbApi().query<QbAccount>("Account");
  accountsCache = { at: Date.now(), value };
  value.catch(() => (accountsCache = null));
  return value;
}

const view = (r: QbTxnRow): TxnView => ({
  id: r.id,
  date: r.date,
  bankAccount: r.bankAccount,
  payee: r.payee,
  text: r.text,
  amount: r.amount,
  direction: r.direction,
  suggestedAccountId: r.suggestedAccountId,
  suggestedAccount: r.suggestedAccount,
  confidence: r.confidence,
  source: r.source,
  reason: r.reason,
  status: r.status,
  finalAccount: r.finalAccount,
  error: r.error,
  decidedBy: r.decidedBy,
  decidedAt: r.decidedAt,
});

async function Transactions({ searchParams }: { searchParams: PageProps<"/finance/transactions">["searchParams"] }) {
  const user = await getCurrentUser("finance.view");
  if (!user) return <p className="error">Your role doesn&apos;t include Finance. Ask an Avant HQ admin.</p>;
  await io(); // live QuickBooks data, and the accounts cache reads the clock
  const canEdit = user.can("finance.edit");
  const sp = await searchParams;
  const tab = TABS.find((t) => t.id === sp.show) ?? TABS[0];
  const acct = typeof sp.account === "string" ? sp.account : "";
  const status = isDemo() ? "connected" : await qbStatus().catch(() => "not-connected" as const);
  if (status !== "connected") {
    return (
      <p className="notice">
        QuickBooks isn&apos;t connected yet. Connect it on <Link href="/settings/connections">Settings → Connections</Link>, then come back here.
      </p>
    );
  }
  const db = getDb();
  let rows: QbTxnRow[], settings: Record<string, string>, historyCount: number;
  try {
    [rows, { values: settings }, historyCount] = await Promise.all([readQbTxns(db), readSettings(db), db.readTableIfExists(qbHistory).then((h) => h.length)]);
  } catch (e) {
    return <SheetError error={e} />;
  }
  let accounts: QbAccount[] = [];
  let accountsError = "";
  try {
    accounts = await chartOfAccounts();
  } catch (e) {
    accountsError = e instanceof Error ? e.message : String(e);
  }
  const allowed = allowedAccounts(accounts, reviewAccountIds(accounts, settings["qb.reviewAccounts"] ?? ""));
  const banks = [...new Set(rows.map((r) => r.bankAccount).filter(Boolean))].sort();
  const counts = Object.fromEntries(TABS.map((t) => [t.id, rows.filter((r) => r.status === t.status).length]));
  const shown = rows
    .filter((r) => r.status === tab.status && (!acct || r.bankAccount === acct))
    .sort((a, b) => (tab.id === "review" ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)));
  const href = (show: string, account = acct) => `/finance/transactions?${new URLSearchParams({ ...(show !== "review" ? { show } : {}), ...(account ? { account } : {}) })}`;
  const total = shown.reduce((t, r) => t + (r.direction === "Out" ? -r.amount : r.amount), 0);
  return (
    <>
      <p className="muted">
        Bank and card transactions in QuickBooks that still sit in an uncategorized account ({settings["qb.reviewAccounts"]}). HQ suggests a category from your past years
        {historyCount ? ` (${historyCount.toLocaleString("en-US")} categorized lines learned)` : ""} and Claude; nothing changes in QuickBooks until you approve. Checked every morning.
      </p>
      {canEdit && <CheckQbButtons />}
      {accountsError && <p className="error">Couldn&apos;t read the chart of accounts from QuickBooks: {accountsError}</p>}
      <nav className="subnav small-tabs" aria-label="Transaction lists">
        {TABS.map((t) => (
          <Link key={t.id} href={href(t.id)} className={t.id === tab.id ? "active" : ""} aria-current={t.id === tab.id ? "page" : undefined}>
            {t.label} ({counts[t.id]})
          </Link>
        ))}
      </nav>
      {banks.length > 1 && (
        <p className="small">
          Account:{" "}
          <Link href={href(tab.id, "")} className={!acct ? "strong" : ""}>
            All
          </Link>
          {banks.map((b) => (
            <span key={b}>
              {" · "}
              <Link href={href(tab.id, b)} className={acct === b ? "strong" : ""}>
                {b}
              </Link>
            </span>
          ))}
          {shown.length > 0 && <span className="muted"> · {shown.length} shown, net {total < 0 ? "−" : "+"}${Math.abs(total).toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>}
        </p>
      )}
      {tab.id === "review" ? (
        <TxnReview rows={shown.map(view)} accounts={allowed.map((a) => ({ id: a.Id, name: a.FullyQualifiedName || a.Name, type: a.AccountType ?? "" }))} canEdit={canEdit} />
      ) : (
        <TxnDoneList rows={shown.map(view)} kind={tab.status} canEdit={canEdit} />
      )}
      <details className="qb-rules">
        <summary>Rules Claude follows{settings["qb.playbook"]?.trim() ? "" : " (none yet)"}</summary>
        <p className="small muted">Written from your categorized history, then yours to edit. Payees that always went to one account don&apos;t need a rule: HQ matches those itself.</p>
        <PlaybookForm text={settings["qb.playbook"] ?? ""} canEdit={canEdit} />
      </details>
      <details className="small">
        <summary>Why not the bank feed&apos;s For Review list?</summary>
        <p>
          QuickBooks doesn&apos;t let apps read or accept its bank feed (For Review). So HQ works one step later: the feed adds each transaction to an uncategorized account, and HQ fixes the category.
          One-time setup in QuickBooks: Banking → Rules → New rule, &quot;Money out&quot;, all bank and card accounts, Amount greater than 0, category Uncategorized Expense, and turn on
          &quot;Automatically confirm transactions this rule applies to&quot;. Then the same for &quot;Money in&quot; with Uncategorized Income. Keep any rules you already trust above these two.
        </p>
      </details>
    </>
  );
}
