/**
 * The QuickBooks client Finance → Transactions uses: the real one (quickbooks.ts), or a small made-up
 * company in demo mode (DEMO_DATA=1) so the screen can be tried without QuickBooks.
 */
import { qbGet, qbQueryAll, qbUpdateCategory } from "./quickbooks";
import type { QbAccount, QbApi, QbTxnObj } from "./qb-transactions";

export const realQbApi = (): QbApi => ({
  query: (entity, where) => qbQueryAll(entity, where),
  read: async (entity, id) => {
    if (!/^\d+$/.test(id)) throw new Error("Bad QuickBooks id.");
    const r = await qbGet<Record<string, QbTxnObj>>(`${entity.toLowerCase()}/${id}?minorversion=75`);
    if (!r[entity]) throw new Error(`QuickBooks has no ${entity} ${id}.`);
    return r[entity];
  },
  update: (entity, obj) => qbUpdateCategory(entity, obj),
});

const demo = () => process.env.DEMO_DATA === "1" && process.env.NODE_ENV !== "production";

export function getQbApi(): QbApi {
  return demo() ? demoQbApi() : realQbApi();
}

// ---------- Demo company ----------

const ACC: QbAccount[] = [
  ["1", "Checking", "Bank"],
  ["2", "Amex Business", "Credit Card"],
  ["10", "Uncategorized Expense", "Expense"],
  ["11", "Uncategorized Income", "Income"],
  ["20", "Sales - Retail", "Income"],
  ["21", "Sales - Wholesale", "Income"],
  ["22", "Shopify Payouts Clearing", "Other Current Asset"],
  ["30", "Inventory Asset", "Other Current Asset"],
  ["31", "Product cost", "Cost of Goods Sold"],
  ["32", "Royalties", "Cost of Goods Sold"],
  ["40", "Advertising", "Expense"],
  ["41", "Software & Subscriptions", "Expense"],
  ["42", "Fulfillment and shipping", "Expense"],
  ["43", "Meals", "Expense"],
  ["44", "Travel", "Expense"],
  ["45", "Bank & merchant fees", "Expense"],
  ["46", "Office supplies", "Expense"],
  ["47", "Samples & prototypes", "Expense"],
].map(([Id, Name, AccountType]) => ({ Id, Name, FullyQualifiedName: Name, AccountType, Active: true }));

const acc = (id: string) => ({ value: id, name: ACC.find((a) => a.Id === id)!.Name });

let nextId = 1000;
function purchase(date: string, card: "1" | "2", payee: string, memo: string, amount: number, account: string): QbTxnObj {
  const id = String(nextId++);
  return {
    Id: id,
    SyncToken: "0",
    TxnDate: date,
    TotalAmt: amount,
    PaymentType: card === "2" ? "CreditCard" : "Cash",
    AccountRef: acc(card),
    EntityRef: payee ? { value: `v${id}`, name: payee, type: "Vendor" } : undefined,
    PrivateNote: memo,
    Line: [{ Id: "1", Amount: amount, DetailType: "AccountBasedExpenseLineDetail", AccountBasedExpenseLineDetail: { AccountRef: acc(account) } }],
  };
}
function deposit(date: string, memo: string, amount: number, account: string): QbTxnObj {
  return { Id: String(nextId++), SyncToken: "0", TxnDate: date, TotalAmt: amount, DepositToAccountRef: acc("1"), PrivateNote: memo, Line: [{ Id: "1", Amount: amount, DetailType: "DepositLineDetail", DepositLineDetail: { AccountRef: acc(account) } }] };
}

let state: { purchases: QbTxnObj[]; deposits: QbTxnObj[] } | null = null;

function seed() {
  const purchases: QbTxnObj[] = [];
  const deposits: QbTxnObj[] = [];
  const months = ["2025-01", "2025-03", "2025-05", "2025-07", "2025-09", "2025-11", "2026-01", "2026-03", "2026-05", "2026-07", "2026-09"];
  for (const m of months) {
    purchases.push(purchase(`${m}-03`, "2", "Facebook Ads", "FACEBK *ADS 650-5434800 CA", 1180 + months.indexOf(m) * 40, "40"));
    purchases.push(purchase(`${m}-04`, "2", "Google", "GOOGLE *ADS4821930", 620, "40"));
    purchases.push(purchase(`${m}-05`, "2", "Shopify", "SHOPIFY* 214566771", 399, "41"));
    purchases.push(purchase(`${m}-06`, "2", "Klaviyo", "KLAVIYO INC. SOFTWARE", 150, "41"));
    purchases.push(purchase(`${m}-11`, "1", "OTW Shipping", "BILL.COM OTW SHIPPING", 2100, "42"));
    purchases.push(purchase(`${m}-14`, "1", "Wise", "WISE US INC 3PL SERVICE NETHERLANDS", 1650, "42"));
    deposits.push(deposit(`${m}-08`, "SHOPIFY TRANSFER ST-X3K2", 18400, "22"));
  }
  purchases.push(purchase("2025-04-19", "2", "Blue Bottle Coffee", "SQ *BLUE BOTTLE OAKLAND", 18.5, "43"));
  purchases.push(purchase("2025-10-02", "2", "Blue Bottle Coffee", "SQ *BLUE BOTTLE OAKLAND", 22.1, "43"));
  purchases.push(purchase("2026-02-12", "1", "Wise", "WISE US INC NINGBO OUTDOOR CO", 8400, "30"));
  purchases.push(purchase("2026-06-12", "1", "Wise", "WISE US INC NINGBO OUTDOOR CO", 9100, "30"));
  purchases.push(purchase("2026-04-01", "1", "Wise", "WISE US INC J. MARSH ROYALTY", 412, "32"));
  // Uncategorized: what's waiting in the demo.
  purchases.push(purchase("2026-11-03", "2", "Facebook Ads", "FACEBK *ADS 650-5434800 CA", 1420, "10"));
  purchases.push(purchase("2026-11-05", "2", "Shopify", "SHOPIFY* 214566771", 399, "10"));
  purchases.push(purchase("2026-11-06", "2", "Klaviyo", "KLAVIYO INC. SOFTWARE", 150, "10"));
  purchases.push(purchase("2026-11-11", "1", "OTW Shipping", "BILL.COM OTW SHIPPING", 2240, "10"));
  purchases.push(purchase("2026-11-14", "1", "", "WISE US INC 3PL SERVICE NETHERLANDS", 1712.4, "10"));
  purchases.push(purchase("2026-11-18", "1", "", "WISE US INC NINGBO OUTDOOR CO", 7350, "10"));
  purchases.push(purchase("2026-11-20", "2", "", "SQ *BLUE BOTTLE OAKLAND", 16.75, "10"));
  purchases.push(purchase("2026-11-22", "2", "", "UNITED 0162345678 HOUSTON TX", 486.3, "10"));
  purchases.push(purchase("2026-11-24", "2", "", "FIGMA MONTHLY SAN FRANCISCO", 45, "10"));
  purchases.push(purchase("2026-11-27", "2", "", "PRINTFUL INC CHARLOTTE NC", 233.18, "10"));
  deposits.push(deposit("2026-11-08", "SHOPIFY TRANSFER ST-Y7P1", 21150.32, "11"));
  deposits.push(deposit("2026-11-21", "REMOTE DEPOSIT VERTICAL WORLD", 1890, "11"));
  return { purchases, deposits };
}

/** Reset the demo company (tests). */
export function resetDemoQb() {
  nextId = 1000;
  state = null;
}

export function demoQbApi(): QbApi {
  state ??= seed();
  const s = state;
  const list = (e: string) => (e === "Purchase" ? s.purchases : e === "Deposit" ? s.deposits : []);
  const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  return {
    query: async <T,>(entity: string, where = "") => {
      if (entity === "Account") return clone(ACC) as T[];
      const from = where.match(/TxnDate >= '([\d-]+)'/)?.[1] ?? "";
      return clone(list(entity).filter((t) => String(t.TxnDate) >= from)) as T[];
    },
    read: async (entity, id) => {
      const t = list(entity).find((x) => x.Id === id);
      if (!t) throw new Error(`No ${entity} ${id} in the demo company.`);
      return clone(t);
    },
    update: async (entity, obj) => {
      const l = list(entity);
      const i = l.findIndex((x) => x.Id === obj.Id);
      if (i < 0) throw new Error("Not found.");
      if (l[i].SyncToken !== obj.SyncToken) throw new Error("Stale Object Error: someone changed it in QuickBooks.");
      l[i] = { ...clone(obj), SyncToken: String(Number(obj.SyncToken) + 1) };
      return clone(l[i]);
    },
  };
}
