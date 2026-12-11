/**
 * Wholesale ↔ Shopify customers (Brent, 2026-12-11): keeps the Wholesale tab in step with Shopify.
 * - Shops already linked (or matched by email) get their Shopify customer id, order count and spend.
 * - A shop that has placed orders as a wholesale customer moves to "Active Account".
 * - Shopify customers with a wholesale tag (Settings → Shopify) who aren't on the list yet are added.
 * Runs in the morning job, and from "Sync with Shopify" on the Wholesale tab.
 */
import { shops } from "@/schema/db";
import type { CellValue, SheetRecord } from "@/schema/types";

type Values = Record<string, CellValue>;
import type { SheetsDb } from "../sheets";
import { customerTagQuery, paginate, type ShopifyClient } from "../shopify";
import { createRecords, readSettings, saveRecordEdits } from "../records";
import { reportTimeZone } from "../reports";
import { todayIso } from "../forms";
import { slugify } from "../migrate";
import { addNote, EU_COUNTRIES, SETTLED_STATUSES } from "../sales";

export const WHOLESALE_SYNC_BY = "Wholesale sync (job)";

export interface WholesaleCustomer {
  id: string;
  email: string | null;
  displayName: string;
  phone: string | null;
  numberOfOrders: string | number;
  amountSpent: { amount: string };
  defaultAddress: {
    company: string | null;
    address1: string | null;
    address2: string | null;
    city: string | null;
    provinceCode: string | null;
    zip: string | null;
    country: string | null;
    countryCodeV2: string | null;
    phone: string | null;
  } | null;
}

const FIELDS = "id email displayName phone numberOfOrders amountSpent { amount } defaultAddress { company address1 address2 city provinceCode zip country countryCodeV2 phone }";

/** Every Shopify customer with any of the wholesale tags. */
export async function wholesaleCustomers(shop: ShopifyClient, tags: string): Promise<WholesaleCustomer[]> {
  const query = customerTagQuery(tags);
  if (!query) return [];
  return paginate<WholesaleCustomer, { customers: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: WholesaleCustomer[] } }>(
    shop,
    `query WholesaleCustomers($cursor: String, $query: String!) { customers(first: 100, after: $cursor, query: $query) { pageInfo { hasNextPage endCursor } nodes { ${FIELDS} } } }`,
    { query },
    (d) => d.customers,
  );
}

/** Customers by email, 20 addresses per search. Keyed by lowercased email. */
async function customersByEmails(shop: ShopifyClient, emails: string[]): Promise<Map<string, WholesaleCustomer>> {
  const out = new Map<string, WholesaleCustomer>();
  for (let i = 0; i < emails.length; i += 20) {
    const batch = emails.slice(i, i + 20);
    const d = await shop.graphql<{ customers: { nodes: WholesaleCustomer[] } }>(
      `query ShopEmailLookup($q: String!) { customers(first: 50, query: $q) { nodes { ${FIELDS} } } }`,
      { q: batch.map((e) => `email:${JSON.stringify(e)}`).join(" OR ") },
    );
    for (const c of d.customers.nodes) if (c.email) out.set(c.email.toLowerCase(), c);
  }
  return out;
}

export const shopEmails = (v: Values) =>
  [v.email, v.billingEmail].flatMap((e) => String(e ?? "").toLowerCase().split(/[,;\s]+/)).filter((e) => e.includes("@"));

const money = (c: WholesaleCustomer) => Math.round(Number(c.amountSpent?.amount ?? 0) * 100) / 100;
const orders = (c: WholesaleCustomer) => Number(c.numberOfOrders ?? 0) || 0;

function regionOf(cc: string | null | undefined): string {
  if (!cc) return "";
  if (cc === "US") return "US";
  return EU_COUNTRIES.has(cc) ? "EU" : "Intl (Non-EU)";
}

/** A new Wholesale-tab shop from a tagged Shopify customer. */
export function shopFromCustomer(c: WholesaleCustomer, id: string, today: string): Values {
  const a = c.defaultAddress;
  const n = orders(c);
  return {
    id,
    name: a?.company?.trim() || c.displayName || c.email || "Shopify customer",
    region: regionOf(a?.countryCodeV2),
    status: n > 0 ? "Active Account" : "Onboarding",
    buyer: a?.company?.trim() && c.displayName !== a.company ? c.displayName : "",
    email: c.email ?? "",
    phone: c.phone || a?.phone || "",
    street: [a?.address1, a?.address2].filter(Boolean).join(", "),
    city: a?.city ?? "",
    state: a?.provinceCode ?? "",
    postalCode: a?.zip ?? "",
    country: a?.country ?? "",
    shopifyCustomerId: c.id,
    totalOrders: n,
    totalSpent: money(c),
    shopifyCheckedAt: new Date().toISOString(),
    notes: `${today} Added from Shopify (wholesale-tagged customer).`,
    updatedAt: today,
    updatedBy: WHOLESALE_SYNC_BY,
  };
}

export async function syncWholesale(db: SheetsDb, shop: ShopifyClient, by = WHOLESALE_SYNC_BY): Promise<string> {
  await db.ensureTables([shops]);
  const { values: settings } = await readSettings(db);
  const tagged = await wholesaleCustomers(shop, settings["shopify.wholesaleTag"] ?? "wholesale");
  const rows = await db.readTable(shops);
  const today = todayIso(reportTimeZone());
  const now = new Date().toISOString();

  const byId = new Map(tagged.map((c) => [c.id, c]));
  const byEmail = new Map(tagged.filter((c) => c.email).map((c) => [c.email!.toLowerCase(), c]));
  const used = new Set<string>();
  const match = new Map<SheetRecord, { c: WholesaleCustomer; wholesale: boolean }>();
  for (const r of rows) {
    const c = byId.get(String(r.values.shopifyCustomerId ?? "")) ?? shopEmails(r.values).map((e) => byEmail.get(e)).find(Boolean);
    if (c) {
      match.set(r, { c, wholesale: true });
      used.add(c.id);
    }
  }
  // Shops not (yet) tagged wholesale in Shopify: look their emails up so order totals still show.
  const rest = rows.filter((r) => !match.has(r));
  const lookups = await customersByEmails(shop, [...new Set(rest.flatMap((r) => shopEmails(r.values)))]);
  for (const r of rest) {
    const c = shopEmails(r.values).map((e) => lookups.get(e)).find(Boolean);
    if (c) match.set(r, { c, wholesale: false });
  }

  const edits: { record: SheetRecord; changes: Record<string, CellValue> }[] = [];
  let activated = 0;
  for (const r of rows) {
    const m = match.get(r);
    if (!m) continue;
    const changes: Record<string, CellValue> = { shopifyCustomerId: m.c.id, totalOrders: orders(m.c), totalSpent: money(m.c), shopifyCheckedAt: now };
    const status = String(r.values.status ?? "");
    if (m.wholesale && orders(m.c) > 0 && status !== "Active Account" && !SETTLED_STATUSES.has(status)) {
      Object.assign(changes, {
        status: "Active Account",
        notes: addNote(r.values.notes, `${today} Shopify: wholesale customer with ${orders(m.c)} order${orders(m.c) === 1 ? "" : "s"}, so marked Active Account.`),
        updatedAt: today,
        updatedBy: by,
      });
      activated++;
    }
    edits.push({ record: r, changes });
  }
  const { changed, warning } = await saveRecordEdits(db, by, shops, edits, "Shopify customers");

  const taken = new Set(rows.map((r) => String(r.values.id)));
  const added = tagged
    .filter((c) => !used.has(c.id))
    .map((c) => {
      const base = slugify(c.defaultAddress?.company || c.displayName || c.email || "") || "shop";
      let id = base;
      for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
      taken.add(id);
      return shopFromCustomer(c, id, today);
    });
  if (added.length) await createRecords(db, by, shops, added);

  const parts = [
    `${tagged.length} wholesale customer${tagged.length === 1 ? "" : "s"} in Shopify`,
    `${match.size} of ${rows.length} shop${rows.length === 1 ? "" : "s"} linked`,
    `${changed} updated`,
  ];
  if (activated) parts.push(`${activated} marked Active Account`);
  if (added.length) parts.push(`${added.length} added from Shopify (${added.slice(0, 5).map((a) => a.name).join(", ")}${added.length > 5 ? ", …" : ""})`);
  return parts.join(", ") + "." + (warning ? ` ${warning}` : "");
}
