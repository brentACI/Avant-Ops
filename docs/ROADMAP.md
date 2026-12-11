# Roadmap

Avant Ops replaces the Apps Script projects behind Product MASTER, the PO Tracker and the Inventory
Snapshot. Google Sheets stays the database (the "Avant Ops Database" sheet), and this app is the only way to edit it.
Each phase replaces an Apps Script menu or trigger only after the app version has handled real work.

## Where we are (2026-12-11)

| Phase | Delivers | Replaces | Status |
| --- | --- | --- | --- |
| 0. Foundation | Schema-checked Sheets layer (headers, never positions), IAP sign-in, PO Lines list | – | Done |
| 1. Deploy | Cloud Run + IAP, auto-deploy on every merge to main (Cloud Build) | – | Live 2026-12-10 |
| 2. Clean DB + PO editor | Avant Ops Database sheet, one-time import with totals check, PO editor, Change Log, tab edit warnings | Master PO Lines, manual edits | Live, import done |
| 3. Inventory + reorder | US/NL inventory dashboard with the old Snapshot ABC math, pre-books and order multiples, suggestions → Draft POs, New PO | Inventory Snapshot tabs, "Create Draft POs" | Live |
| 4. PO / RFQ documents | Branded PO and RFQ (costs hidden on RFQ), Bill To, ship-to slots, PO requirements from Settings | PO Automations PDF menu | Live (Print / Save as PDF) |
| 5. Products & COGS | Product and vendor editing, COGS History, per-product History, COGS vs Shopify check and push, bulk edit, margin column | Label Generator COGS and "Shopify Sync" menus, COG History onEdit | Live |
| 6. Labels | Case labels (4×6 in) and unit barcodes (60×25 mm, with or without origin), drawn in the app; one PDF per label with the old file names; ShipHero OTW upload CSV | Label Generator label menus, "Create OTW Upload" | Live (PDF download in PR "stockout-setting") |
| 7. Shopify + scheduled jobs | Nightly Shopify sync into the DB, daily report on Home and by email, weekly retail email, Scheduled jobs page, Cloud Run job + Cloud Scheduler | Shopify Daily Automations (sync, daily and weekly triggers) | Live; scheduler and the Cloud Build switch in SETUP §8 |
| Everyday polish | Column ordering on every list, select-all, settings grouped by category, stockout risk counting units in transit (Settings threshold), vendor website links, SKU links from Home, Sheets read cache + retries | – | Live / in review |

### Switch-over checklist (Brent)

- [x] Shopify token in Secret Manager (SETUP §6)
- [x] Gmail sending as brent@ (SETUP §7); daily email received
- [ ] Cloud Run job + Cloud Scheduler (SETUP §8), then point the Cloud Build trigger at `cloudbuild.yaml`
- [ ] After a few good nightly runs: delete the old Apps Script triggers (daily, weekly, nightly sync)
- [ ] Press "Protect tabs" on /admin/import so new tabs get the edit warning
- [ ] Set 1004-SP1's order multiple to 1

## Next

### 8. People and roles (next build)

So employees can use the app with only what their job needs.

- **Who can sign in:** anyone with an @avantclimbing.com Google account passes IAP (grant
  `domain:avantclimbing.com` the IAP role once). The app then checks a new **Users** tab: people
  not on it see "Ask an admin to add you", and nothing else.
- **Roles** (a person can have more than one):

  | Role | Can see | Can change |
  | --- | --- | --- |
  | Admin | Everything | Everything, plus Settings, Users, Scheduled jobs, Import |
  | Purchasing | Home, POs, Inventory, Products, Vendors, Notes | POs (create, edit, send), pre-books and order multiples, vendors, product costs and lead times, labels |
  | Product developer | Home, Products, Vendors, Notes, Inventory (read) | Products (all spec fields), vendors, labels, OTW upload, notes |
  | Customer service | Home, Products and Inventory (read), Notes, Customer service desk link | Notes |

- **Users page** (admins): add a person by email, pick roles, deactivate. Every change goes to the Change Log.
- **Enforced on the server:** each page and every server action checks the role, not just the menu.
  The menu only shows what the person can open.
- **Bootstrap:** `ADMIN_EMAILS` (env var) are always admins, so Brent can't lock himself out.

### 9. Remaining scripts

- **PO PDFs saved to Drive** (as the old PO script did, folder per PO). Needs a Shared Drive the app's
  service account can write to (service accounts have no My Drive storage).
- **VAT Order Export** (monthly): paid orders tagged "NL Fulfillment" from last month (Amsterdam time),
  invoice numbers from order events, 12 columns, totals row, emailed as a spreadsheet. New Settings
  recipient.
- **3PL NL / OTW invoice import:** reads invoice emails (UBL XML, XLSX) and computes fulfillment
  cost and margin per order. Needs Gmail read access through domain-wide delegation, so it's a
  bigger, separate step.
- **GMAIL to SHEETS:** Mantas's personal inbox logger. Not planned for the app; it can keep running as is.

### 10. Customer Service Desk

The Avant Customer Service Desk is a separate Claude artifact (tickets in its own database, Shopify
through the connector), built in its own project. The app links to it from the menu today.

- **Now:** keep it separate. The app's "Customer service ↗" link opens the desk.
- **Later, when roles are live:** give the Customer service role a Home tile with open ticket counts
  and a deep link, and a product's page a link to its tickets.
- **Option to decide later:** move tickets into the app (a Tickets tab in the DB, the same roles and
  Change Log) once the desk's workflow has settled. Order changes, refunds and replies stay in the desk
  until then. Nothing in the desk changes from this project.

### Later

- Product fields that live only in the app (dimensions, customs data), with an optional push to Shopify per field.
- Refine ABC tiers (a dominant lone seller can land in C).
- Custom address (for example ops.avantclimbing.com). Needs a DNS record and a check that custom domains work with IAP.
- Verify the signed IAP JWT (`x-goog-iap-jwt-assertion`) instead of trusting the email header (do this with phase 8).
- Transfer ownership of the three old sheets from the personal Gmail account to Workspace, then archive them.

## Data cleanup (parallel, in the sheets)

- ~10 active products missing cost, barcode, vendor or case qty (see the Home tile).
- Stray cells from the old sheets (UPC generator link etc.) should be copied into App Notes by hand.
- Field owners: Shopify owns product names, status and stock; the app owns cost, vendor, lead time and specs.
