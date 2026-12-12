/**
 * Roles and what each may do.
 *
 * Access is a matrix: for each role and each area, None, View or Edit. Admins change it on the
 * Users page (stored in the "Role Access" tab); anything not set there uses ROLE_DEFAULTS below.
 * Pages check "<area>.view", server actions "<area>.edit", so hiding a menu item is never the only
 * protection. The Admin role always has full access; Settings, Users & access and Import are admin-only.
 */
import { canonicalRole, ROLES, type Role } from "@/schema/db";

export const ACCESS_LEVELS = ["None", "View", "Edit"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];
const rank = (l: AccessLevel) => ACCESS_LEVELS.indexOf(l);

/** Areas of the app. `levels` lists the choices that make sense for the area. */
export const AREAS = [
  { id: "cs", title: "Customer service desk", levels: ["None", "View", "Edit"], help: "Ticket queue; Edit sends replies and runs approved Shopify actions" },
  { id: "sales", title: "Sales report", levels: ["None", "View"], help: "Daily sales numbers on Home (the daily email)" },
  { id: "po", title: "POs", levels: ["None", "View", "Edit"], help: "PO lines, PO and RFQ documents; Edit creates and changes POs" },
  { id: "inventory", title: "Inventory", levels: ["None", "View", "Edit"], help: "Dashboard; Edit changes pre-books and order multiples" },
  { id: "products", title: "Products", levels: ["None", "View", "Edit"], help: "Product list and pages; Edit includes new products and bulk edit" },
  { id: "costs", title: "Push COGS to Shopify", levels: ["None", "Edit"], help: "Gaps page and pushing unit costs" },
  { id: "labels", title: "Labels & OTW file", levels: ["None", "Edit"], help: "Case labels, unit barcodes, PDFs and the ShipHero upload" },
  { id: "vendors", title: "Vendors", levels: ["None", "View", "Edit"], help: "Vendor list and pages" },
  { id: "notes", title: "Team Notes", levels: ["None", "View", "Edit"], help: "Brand standards, how-tos" },
  { id: "jobs", title: "Scheduled jobs", levels: ["None", "View", "Edit"], help: "Job history; Edit runs jobs now" },
  { id: "outreach", title: "Wholesale (shops)", levels: ["None", "View", "Edit"], help: "Wholesale tab: shops, follow-ups and their Shopify order totals; Edit changes shops and sends sample boxes ($0 orders)" },
  { id: "finance", title: "Finance", levels: ["None", "View", "Edit"], help: "Finance tab: monthly finance checklist, POs to pay, invoices and the VAT export; Edit will approve payments" },
  { id: "marketing", title: "Marketing", levels: ["None", "View", "Edit"], help: "Marketing tab: dashboard with the weekly metrics, active SKU list, quick links (its own retail sales numbers); Edit enters and submits weeks" },
] as const satisfies readonly { id: string; title: string; levels: readonly AccessLevel[]; help: string }[];
export type Area = (typeof AREAS)[number]["id"];

/** Admin-only, never assignable: Settings, Users & access, and the one-time Import. */
export type Permission = "home" | "users" | "import" | "settings.edit" | `${Area}.view` | `${Area}.edit`;

export const ROLE_DEFAULTS: Record<Exclude<Role, "Admin">, Record<Area, AccessLevel>> = {
  // Purchasing and Product developer merged 2026-12-11; this is the old Purchasing row, which covered both.
  "Purchasing & product": { cs: "Edit", sales: "View", po: "Edit", inventory: "Edit", products: "Edit", costs: "Edit", labels: "Edit", vendors: "Edit", notes: "Edit", jobs: "View", marketing: "None", outreach: "View", finance: "None" },
  "Customer service": { cs: "Edit", sales: "None", po: "None", inventory: "View", products: "None", costs: "None", labels: "None", vendors: "None", notes: "Edit", jobs: "None", marketing: "None", outreach: "None", finance: "None" },
  // Marketing sees sales numbers only in its own weekly report (Brent, 2026-12-11).
  Marketing: { cs: "None", sales: "None", po: "None", inventory: "None", products: "None", costs: "None", labels: "None", vendors: "None", notes: "View", jobs: "None", marketing: "Edit", outreach: "None", finance: "None" },
  // Wholesale shop outreach: the Wholesale tab (shops, follow-ups, sample boxes). No sales report, and no product
  // costs or vendors (Products hides them from anyone without Vendors access, Brent 2026-12-12).
  Sales: { cs: "None", sales: "None", po: "None", inventory: "View", products: "View", costs: "None", labels: "None", vendors: "None", notes: "View", jobs: "None", marketing: "None", outreach: "Edit", finance: "None" },
  // Finance: books, payments and VAT. Sees POs and product costs (what gets paid), not the desk or marketing.
  Finance: { cs: "None", sales: "View", po: "View", inventory: "View", products: "View", costs: "None", labels: "None", vendors: "View", notes: "View", jobs: "None", marketing: "None", outreach: "None", finance: "Edit" },
};

export type AccessMatrix = Record<Exclude<Role, "Admin">, Record<Area, AccessLevel>>;

/** The matrix with saved overrides (role, area, access rows) on top of the defaults. */
export function buildMatrix(rows: Record<string, unknown>[]): AccessMatrix {
  const m = JSON.parse(JSON.stringify(ROLE_DEFAULTS)) as AccessMatrix;
  // Rows saved under an old role name (Purchasing, Product developer) count for the merged role:
  // the better of them wins, and rows saved under the new name win over both.
  const merged = new Map<string, AccessLevel>();
  for (const r of rows) {
    const role = ROLES.includes(r.role as Role) ? null : canonicalRole(r.role);
    const area = AREAS.find((a) => a.id === r.area);
    const level = ACCESS_LEVELS.find((l) => l === r.access);
    if (!role || role === "Admin" || !area || !level || !(area.levels as readonly string[]).includes(level)) continue;
    const k = `${role}|${area.id}`;
    const prev = merged.get(k);
    if (!prev || rank(level) > rank(prev)) merged.set(k, level);
  }
  for (const [k, level] of merged) {
    const [role, area] = k.split("|") as [Exclude<Role, "Admin">, Area];
    m[role][area] = level;
  }
  for (const r of rows) {
    const role = ROLES.find((x) => x === r.role);
    const area = AREAS.find((a) => a.id === r.area);
    const level = ACCESS_LEVELS.find((l) => l === r.access);
    if (!role || role === "Admin" || !area || !level) continue;
    if (!(area.levels as readonly string[]).includes(level)) continue;
    m[role][area.id] = level;
  }
  return m;
}

/** "Purchasing, Customer service" → roles, in ROLES order. Old names map to today's role. */
export function parseRoles(raw: unknown): Role[] {
  const found = new Set(String(raw ?? "").split(/[,;]/).map(canonicalRole).filter((r): r is Role => !!r));
  return ROLES.filter((r) => found.has(r));
}

/** Everything the given roles allow: the best level per area across roles. */
export function permissionsFor(roles: readonly Role[], matrix: AccessMatrix = ROLE_DEFAULTS): Set<Permission> {
  const perms = new Set<Permission>();
  if (!roles.length) return perms;
  perms.add("home");
  if (roles.includes("Admin")) {
    perms.add("users");
    perms.add("import");
    perms.add("settings.edit");
    for (const a of AREAS) {
      perms.add(`${a.id}.view`);
      perms.add(`${a.id}.edit`);
    }
    return perms;
  }
  for (const a of AREAS) {
    const best = roles.map((r) => matrix[r as Exclude<Role, "Admin">][a.id]).reduce((x, y) => (rank(y) > rank(x) ? y : x), "None" as AccessLevel);
    if (rank(best) >= rank("View")) perms.add(`${a.id}.view`);
    if (best === "Edit") {
      perms.add(`${a.id}.view`);
      perms.add(`${a.id}.edit`);
    }
  }
  return perms;
}

export function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? "").split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
}

export interface UserRow {
  email: string;
  roles: Role[];
  active: boolean;
}

/**
 * Roles for a signed-in Avant account.
 * - ADMIN_EMAILS are always Admin.
 * - With an empty Users tab and no ADMIN_EMAILS ("setup mode"), everyone is Admin, so the very first
 *   sign-in can set roles up. Once the tab has any row, it never falls open again: a missing or
 *   deactivated admin row means no admin (ADMIN_EMAILS, set on deploy, keeps Brent in), not everyone.
 * - Otherwise: the person's active row, or no roles at all.
 */
export function resolveRoles(email: string, rows: UserRow[], admins = adminEmails()): { roles: Role[]; setupMode: boolean } {
  const e = email.toLowerCase();
  const setupMode = rows.length === 0 && admins.length === 0;
  if (setupMode) return { roles: ["Admin"], setupMode };
  const row = rows.find((r) => r.email.toLowerCase() === e && r.active);
  const roles = new Set<Role>(row?.roles ?? []);
  if (admins.includes(e)) roles.add("Admin");
  return { roles: ROLES.filter((r) => roles.has(r)), setupMode };
}

/** "View as" (admins): the cookie that holds who an admin is previewing the app as. */
export const VIEW_AS_COOKIE = "avant_view_as";

export interface ViewAs {
  kind: "role" | "user";
  /** A role name, or a person's email. */
  value: string;
  /** What the frame's banner says. */
  label: string;
}

/** Reads the cookie value ("role:Purchasing" or "user:pat@avantclimbing.com"). Unknown values are ignored. */
export function parseViewAs(raw: string | undefined | null, rows: UserRow[], names: Record<string, string> = {}): ViewAs | null {
  if (!raw) return null;
  const i = raw.indexOf(":");
  const kind = raw.slice(0, i);
  const value = raw.slice(i + 1).trim();
  if (kind === "role") {
    const role = canonicalRole(value);
    return role ? { kind, value: role, label: `the ${role} role` } : null;
  }
  if (kind === "user") {
    const row = rows.find((r) => r.email.toLowerCase() === value.toLowerCase());
    return row ? { kind, value: row.email.toLowerCase(), label: names[row.email.toLowerCase()] || row.email } : null;
  }
  return null;
}

/** The roles someone being previewed has: one role, or the person's active roles (none if inactive). */
export function viewAsRoles(v: ViewAs, rows: UserRow[], admins = adminEmails()): Role[] {
  if (v.kind === "role") return [v.value as Role];
  const row = rows.find((r) => r.email.toLowerCase() === v.value && r.active);
  const roles = new Set<Role>(row?.roles ?? []);
  if (admins.includes(v.value)) roles.add("Admin");
  return ROLES.filter((r) => roles.has(r));
}

/**
 * Product costs and vendors (Brent, 2026-12-12: Sales must not see COGS or vendors on Products).
 * Shown only to roles that can open Vendors (Purchasing & product, Finance, Admin), the same rule
 * Inventory already used for its vendor column.
 */
export const PRODUCT_COST_FIELDS = ["primaryVendor", "subvendors", "unitCost", "shippingCostEstimate", "cogs", "vendorCostNotes", "moldFee"] as const;
export function seesProductCosts(user: { can(p: Permission): boolean }): boolean {
  return user.can("vendors.view");
}
/** A product's values with the cost and vendor fields emptied, for someone who may not see them. */
export function maskProductCosts<T extends Record<string, unknown>>(values: T): T {
  const out: Record<string, unknown> = { ...values };
  for (const k of PRODUCT_COST_FIELDS) if (k in out) out[k] = null;
  return out as T;
}
