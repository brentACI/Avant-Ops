# Roadmap

Avant HQ (formerly Avant Ops) replaces the Apps Script projects behind Product MASTER, the PO Tracker and the Inventory
Snapshot. Google Sheets stays the database (the "Avant Ops Database" sheet), and this app is the only way to edit it.
Each phase replaces an Apps Script menu or trigger only after the app version has handled real work.

## Where we are (updated 2026-12-11 evening)

The core plan is done and live. Data lives in Cloud SQL (Postgres); the Google Sheet is a mirror. Recent work is listed under "Shipped 2026-12-11 evening" below.

| Phase | Delivers | Replaces | Status |
| --- | --- | --- | --- |
| 0. Foundation | Schema-checked Sheets layer (headers, never positions), IAP sign-in, PO Lines list | – | Done |
| 1. Deploy | Cloud Run + IAP, auto-deploy on every merge to main (Cloud Build) | – | Live 2026-12-10 |
| 2. Clean DB + PO editor | Avant Ops Database sheet, one-time import with totals check, PO editor, Change Log, tab edit warnings; receiving (received counts per warehouse, partly received stays open and only the rest counts as incoming), Close PO (drops out of inventory math, shortfall noted), PO-level status, shipping method and expected-arrival override (logged), lead time always from the product (open lines follow product edits), "Receive all and close" | Master PO Lines, manual edits | Live, import done |
| 3. Inventory + reorder | US/NL inventory dashboard with the old Snapshot ABC math, pre-books and order multiples, suggestions → Draft POs, New PO | Inventory Snapshot tabs, "Create Draft POs" | Live |
| 4. PO / RFQ documents | Branded PO and RFQ laid out like the old script's PDFs (costs hidden on RFQ), Bill To, ship-to slots, PO requirements on their own page, Page N of M | PO Automations PDF menu | Live (Print / Save as PDF) |
| 5. Products & COGS | Product and vendor editing, COGS History, per-product History, COGS vs Shopify check and push, spreadsheet-style bulk edit with "Apply to all", margin column | Label Generator COGS and "Shopify Sync" menus, COG History onEdit | Live |
| 6. Labels | Case labels (4×6 in) and unit barcodes (60×25 mm, with or without origin), drawn in the app; one PDF per label with the old file names; ShipHero OTW upload CSV | Label Generator label menus, "Create OTW Upload" | Live (PDF download in PR "stockout-setting") |
| 7. Shopify + scheduled jobs | Nightly Shopify sync into the DB, daily report on Home and by email, weekly retail email, Scheduled jobs page, Cloud Run job + Cloud Scheduler | Shopify Daily Automations (sync, daily and weekly triggers) | Live; scheduler and the Cloud Build switch in SETUP §8 |
| 10. Customer Service Desk | Desk at /cs (from the artifact), Claude triage job, guardrailed order changes, permissions change log | Customer Service Desk artifact | Live |
| 11. Connections + alerts | Settings → Connections: live status dots, write-only API keys in Secret Manager, hourly check that emails admin@ on breakage; renamed Avant HQ | Manual gcloud secret steps | Live |
| 12. Alert once + menu counts | One email per failure (not hourly); menu badges: open CS tickets, SKUs to order now; Home tiles by role (open tickets for CS; stock tiles need Inventory + POs); Inventory vendor column follows access; CS has no Products access by default | Hourly alerts | Live |
| 10b. Desk attachments + brand assets | Attach files or logos to a desk reply; Settings → Brand assets (web, print, black and white logos, Cloud Storage); donation and logo requests get the logos on their own; sent replies keep their text | Hunting for logo files in Drive | Live |
| 13a. Product issues | Board under Products (was Trello): cards by priority, SKU filter, Done/Reopen, issues on each product page and on Create POs; Trello import | Trello "Product Issue Tracker" | Live |
| 17. Wholesale (shop outreach) | Wholesale tab (was "Sales") + Sales role: synced with Shopify customers every morning (wholesale-tagged customers added, totals, Active Account on first orders), shops list with pipeline counts, filters, follow-ups due badge, log a touch, "Send sample box" ($0 order of the Settings kit, NL tag for EU), sample delivery tracking (delivered → follow-up email due), Shopify order totals, outreach-sheet import. Purchasing and Product developer merged into one role ("Purchasing & product") | Winter 2026 Shop Outreach List sheet | Live |
| 19. Monthly VAT export | NL-fulfilled orders with Shopify VAT invoice numbers, same columns as the old sheet, CSV emailed (Settings → Monthly VAT export, CC for the broker), download any month at /admin/vat. Matches November 2026's sheet (156 orders) plus one edge order | VAT Order Export script | Live |
| Feedback button | Floating + on every page: "Add feature" or "Report bug", saved with the page and who sent it, plus screenshots (pick, paste, or "Capture screen" to drag a box over part of the page) to the Feedback tab; admins triage at /feedback (New, Planned, Done, Won't do). Claude reads the tab when planning the next build | Ideas lost in texts and chat | Live |
| Everyday polish | Column ordering on every list, select-all, settings grouped by category, stockout risk counting units in transit (Settings threshold), vendor website links, SKU links from Home, Sheets read cache + retries | – | Live |
| 28. iPhone app | Native SwiftUI app via TestFlight (built by GitHub Actions): HQ pages in tabs, offline Quick note with camera, share sheet, PDFs in Quick Look, digest notifications at your times, app icon badge; phone sign-in without IAP | Safari home-screen link | Built; needs the Apple account (SETUP §18) |

### Switch-over checklist (Brent)

- [x] Shopify token in Secret Manager (SETUP §6)
- [x] Gmail sending as brent@ (SETUP §7); daily email received
- [x] Cloud Run job + Cloud Scheduler (SETUP §8), then point the Cloud Build trigger at `cloudbuild.yaml`
- [x] Old Apps Script triggers turned off (2026-12-11), old sheets moved to an archive folder as "Old-…"
- [ ] Press "Protect tabs" on /admin/import so new tabs get the edit warning
- [ ] Set 1004-SP1's order multiple to 1
- [ ] Production specifications (2026-12-12): turn on the Slides API once in Cloud Shell: `gcloud services enable slides.googleapis.com --project avant-ops` (Create and Publish need it)
- [ ] 1026: put the spare brush head (1026-SP1) into the Clip Brush deck as a "Spare Parts" slide (BOM letters in the bag, polybag, barcode with origin), then move the SP1 deck to 00 Archive. Spare parts share their family's deck.
- [ ] Add "V1" after "Production Specifications" on the covers that have no number (Tech-Tether, Shoe Tethers, Gear Roll tech pack) before publishing them
- [ ] Marketing (2026-12-12): share the "Avant Marketing Team Meeting Notes" doc with the app's service account as Viewer (for To-dos → Pull from meeting notes), then retire the Trello boards "Content Creation Flow" and "Avant Projects"
- [ ] QuickBooks transactions (2026-12-12): in QuickBooks, Banking → Rules, add two catch-all rules at the bottom (Money out → Uncategorized Expense, Money in → Uncategorized Income, Amount greater than 0, all accounts, "Automatically confirm" on), then Finance → Transactions → "Write rules from history" once and read the rules
- [ ] iPhone app (2026-12-12, docs/SETUP.md §18): Apple Developer Program as Avant Climbing (D-U-N-S), App ID `com.avantclimbing.hq` with Push, the app in App Store Connect, an App Store Connect API key + four GitHub secrets, Run workflow "iOS app", TestFlight internal group, Apple push key in Connections + Key ID/Team ID in Settings, paste `setup-iphone-app.sh` in Cloud Shell
- [ ] Master Production Specifications: confirm the sticker and thank-you card vendor (template uses Anhui Zehong from Flip-Stop V4; five older decks say Jiangsu Huijinxuan)

## Next

### 8. People and roles (live)

So employees can use the app with only what their job needs.

- **Who can sign in:** anyone with an @avantclimbing.com Google account passes IAP (grant
  `domain:avantclimbing.com` the IAP role once). The app then checks the **Users** tab: people
  not on it see "Ask an admin to add you", and nothing else.
- **Roles:** Admin, Purchasing, Product developer, Customer service. A person can have several and gets
  the most access any of them gives.
- **Access matrix** (Users & access page, admins only): areas down the side, roles across the top,
  None / View / Edit in each cell. Areas: Sales report, POs, Inventory, Products, Push COGS to Shopify,
  Labels & OTW file, Vendors, Team Notes, Scheduled jobs. Admins always have full access;
  Settings, Users & access and Import are admin-only. Saved in the "Role Access" tab, every change in the Change Log.
- **Enforced on the server:** each page checks View and every save checks Edit; the menu and Home
  only show what the person can open; forms are read-only without Edit.
- **No lockout:** until the first Admin is added ("setup mode") everyone is an admin, as before.
  `ADMIN_EMAILS` (env var) are always admins.

Rollout checklist:

- [ ] Merge the roles PR, open Users & access, add yourself as Admin (this switches roles on)
- [ ] Add the team with their roles; adjust the matrix
- [ ] In IAP, give `domain:avantclimbing.com` access (so new people don't need a Cloud console change)
- [ ] Share the Customer Service Desk artifact with the team (it's private to Brent today)
- [ ] **Custom domain** (for example ops.avantclimbing.com) so the team gets a clean address instead of
      the run.app URL: a DNS record at the domain host plus a Cloud Run domain mapping or load balancer
      that works with IAP
- [x] Verify the signed IAP JWT (`x-goog-iap-jwt-assertion`) instead of trusting the email header (2026-12-12 audit)
- Admin "View as" (Users & access): preview the app as one person or one role, with a glowing frame and an Exit button.

### 9. Remaining scripts

- **PO PDFs saved to Drive** (as the old PO script did, folder per PO). Needs a Shared Drive the app's
  service account can write to (service accounts have no My Drive storage).
- **VAT Order Export:** see phase 19.
- **3PL NL / OTW invoice import:** see phase 18 (fulfillment cost tracker).
- **GMAIL to SHEETS:** Mantas's personal inbox logger. Not planned for the app; it can keep running as is.

### 10. Customer Service Desk (live)

The desk moved from the Claude artifact into the app (`/cs`, open to every role by default). It looks
and works like the artifact: queue and ticket, draft reply, proposed actions with Approve all / Skip /
Undo, $0 replacement orders, order edits and cancels with guardrails, "Update the plan" with Claude.

- Tickets in the "CS Tickets" tab; every approved step is in the Change Log.
- Triage job `cs-triage` (every 5 minutes) reads Brent's mailbox (the hub: support@ is forwarded
  there) and turns new Support / Orders@ / Primary inbox / spam mail into tickets with Claude and the
  playbook. Replies go out From support@ (`CS_SEND_AS`). Nothing is sent without someone approving it.
- Guardrail settings (admins): auto-approve (off), edit and cancel windows (3 hours), edit cap $75,
  cancel cap none. These match the artifact's last settings, except auto-approve.
- Setup: docs/SETUP.md §9 (Gmail read scope, Shopify write scopes, Claude API key, schedule).
- Next: replies signed by the agent who sends them, once others use the desk; retire the artifact.

### 13. Ops notes and checklists (from the "Avant Operations Master Notes" Google Doc)
Rule: **a checklist about one thing lives on that thing; a checklist about the calendar lives in App
Notes.** Steps the app can check itself (a product is Active in Shopify, a PO exists) tick themselves.

| Checklist in the doc | Goes to |
| --- | --- |
| Monthly inventory ordering: placing + receiving | Checklist on each PO page, tied to PO status. "Check open POs vs Shopify" and "add to the Inventory Tracker" drop out (the app is the record). |
| Product launch (Shopify) | Self-checking launch list on the product page: Active, instructions page live, collections, catalogs. |
| Product development (1026–1031, Friction Clip) | Product data: a stage (Idea → Prototyping → Sampling → Quoting → Production ordered → Launched), quotes table (vendor, date, qty, unit price, tooling, shipping, total), timeline, dated notes and test results; "In development" filter on Products. |
| Monthly finances | Recurring Team Notes checklist (resets on the 1st, due on Home). Pre-filled: NL fulfilled orders × $17.50 accrual, inventory at COGS + open POs, Shopify payout totals. Journal entry how-tos become Notes pages. |
| EU B2B wholesale onboarding | Team Notes checklist + Roelof's VAT rules as a Notes page. Later: VIES check and Tax ID / tax exempt on the customer (needs `write_customers`). |
| Shipping revamp, bank changeover | One-off Notes checklists; shipping archived (done), bank changeover open (Backblaze, Allstate left). |

Phases:
1. Checklists in Team Notes (tick, who, when; monthly reset; "due this month" on Home) and move the doc's notes in. Every note and checklist gets an **Assigned role** dropdown (All, Admin, Purchasing, Product developer, Customer service): your role's items come first, and a due checklist shows on Home for that role. Then archive the Google Doc with a link to Team Notes. **Shipped (#21).** Until phase 2, monthly inventory ordering is a Notes checklist too (Purchasing, monthly).
2. PO placing/receiving checklist on the PO page.
3. Product development data. **First pass in review:** Product Developer Notes, a signed Trello-style feed on each product page (shared by a product's colors and spare parts), with topics (Note, Quote, Timeline, Testing, Sourcing, Decision), edit-your-own, a Product Developer Notes tab, and an import for the doc's 1026–1031 notes. Still to come: a stage field and a structured quotes table.
4. Launch checklist on each Draft product page (steps in Settings → Products, ticks saved on the product with who and when). **Shipped (#47).** Next: the app checks the Shopify steps itself (may need the publications read scope).
5. Automation: Shopify transfer from a PO (transfer scopes already granted), pre-filled finance numbers (payouts read scope), VIES check.

Open: are the product stage names right? Finances checklist Admin-only? (Trello product issues: moved into the app, see 13a.)

### 14. Marketing (new role and tab)

- Submenu (2026-12-11): Dashboard (weekly metrics), Active SKUs (SKU, name, retail, barcode; no costs or vendors), Quick links (Settings → Marketing).
- Polish (2026-12-11): headline bar = rolling 4 submitted weeks (labeled with dates) plus the month bonus line; Active SKUs link to each product page on the store (Shopify onlineStoreUrl, search fallback), tighter table; quick-link icons; Marketing fixes a submitted week with Edit (an "Are you sure?" step, then a pop-up; stays submitted, logged); Reopen removed; week numbers are ISO 8601.

A **Marketing** role and a **Marketing** tab in the top menu. Content creation stays in Trello and media
stays in Air for now; the tab links out to them and replaces the "Avant Weekly Metrics Tracker" sheet
(Google Sheet `1ZVVll3q…`, filled by the Marketing Director every Wednesday by 4 pm for the week before,
then screenshotted to Brent).

**Quick links** (top of the tab): Air (app.air.inc), Google Ads overview, Meta Ads Manager, the
"Content creation flow" Trello board (trello.com/b/67c9ac35caee498f9cdcf2d2). Editable in Settings.
No Shopify link: see access below.

**Access (decided 2026-12-11):** Marketing sees sales numbers **only** in its weekly report, nowhere
else in the app (no Home sales block, no Products/COGS, no Inventory, POs or desk). The Marketing area
is None for every other role except Admin. Outside the app, Brent removes Marketing's "View" access in
Shopify (Settings → Users → staff permissions: Orders, Analytics/Reports, Customers) so the app's
weekly report is their only view of sales.

**Weekly dashboard**, one row per week (Mon–Sun), same columns as the sheet:

| Column in the sheet | Source in the app |
| --- | --- |
| Week #, week start, week end | Auto (calendar) |
| Total retail sales | **Auto, Shopify** (same retail/wholesale split as the daily report) |
| 1st-time customers | **Auto, Shopify** (retail customers whose first order was that week) |
| Average order value | **Auto, Shopify** (retail sales ÷ retail orders). The sheet's example row uses sales ÷ first-time customers; real rows were typed in as AOV, so the app uses true AOV. |
| Emails sent | Auto if campaigns go out through Shopify Email (marketing activities API); otherwise entered |
| Reels, photos posted | Entered by Marketing (later: Meta Graph API) |
| FB + IG reach | Entered by Marketing as two numbers, FB and IG (the sheet adds them in one cell) (later: Meta Graph API) |
| Total ad spend, ROAS average | Entered by Marketing from Google Ads + Meta Ads (later: Google Ads and Meta Marketing APIs) |
| MD role cost | Auto from a Setting (now 1.1 × $3,450 / month ÷ 4 per week) |
| Hardware / shooting gear; talent, contractors and other | Entered by Marketing |
| Total marketing cost, % of retail sales (target < 15%), CAC (target < $15) | Auto (calculated) |
| Monthly bonus: 1% of (month's retail sales − month's marketing cost) | Auto (calculated at month end, over that month's weeks) |

**Weekly task:** each Monday the app opens last week's row with the Shopify numbers filled in. Until
Marketing submits it, the Marketing menu item shows a badge and Home shows "Weekly metrics due Wed
4 pm". On submit the row locks (admins can reopen) and a summary email goes to the recipients in
**Settings → Marketing → Weekly summary recipients** (a list, Brent by default). This replaces the
screenshot text. Targets show green or red.

**Storage:** a "Marketing Weekly" tab in the DB (week start is the identity) holding only the entered
numbers; Shopify numbers are recalculated live (a week that's past is cached). One-time import of the
sheet's history (2025 week 1 onward) so charts start full.

Phases:
1. Marketing role + access area, tab with quick links. **Shipped (#46).**
2. Weekly dashboard with Shopify numbers, entry form, badge, submit email, history import. **Shipped (#46)**,
   with these differences from the plan above: the Shopify numbers are saved on the row (refreshed on
   every save and frozen at submit) rather than recalculated live; emails are entered by hand for now;
   the reminder is the Marketing menu badge only (no Home line yet). First-time customer = a retail
   order that is the customer's first order ever. History before the app: import
   `marketing-weekly-history.json` on /admin/import (retail orders weren't in the sheet, so those are blank).
3. Trends: sales, CAC and % of sales over time, target lines.
4. Later: pull ad spend/ROAS from Google Ads and Meta, reach and post counts from Meta, so the weekly
   entry shrinks to costs only.

Settled 2026-12-11: Trello board above; Marketing sees sales only in its weekly report; summary
recipients are a Setting.

### 15. Claude connector for the desk (added 2026-12-11, built; needs SETUP §12)

Talk to Claude (chat, on desktop or phone) and work through customer service tickets, as in the old desk
artifact. Remote MCP server at `/api/mcp`, added in Claude as a custom connector.
- Tools: list_tickets, get_ticket, edit_draft, answer_questions (optionally "update the plan"),
  run_action, skip_action, approve_all, set_ticket_status, check_inbox_now. Same code and guardrails as the
  desk screen, signed with the person's email. View roles get only the reading tools.
- Sign-in: OAuth 2.1 with dynamic registration and PKCE; Google sign-in, avantclimbing.com accounts only,
  roles re-checked on every call. Stateless signed tokens (key in Secret Manager). Only Claude's own
  redirect addresses are accepted.
- Runs as a second Cloud Run service (`avant-hq-connector`, `MCP_ONLY=1`, no IAP) where only the connector
  paths answer; the IAP header is ignored there.
- Every section (added 2026-12-11, PR "mcp-all-sections"): list_sections, describe_section, find_records and
  get_record read any table the person's role can open (the question bar's tables plus PO events and
  suggestions and the Finance tables); update_record and add_records change products, vendors, Team Notes,
  product issues and comments, wholesale shops and inventory pre-books/multiples through the same code as
  the record screens (src/lib/record-ops.ts: lookups, note locks, issue close dates, case barcodes, lead
  time sync, Change Log). Any active account can connect; each tool checks its own area.
- Later: button workflows through the connector (PO status/receiving, send sample box, log a touch with
  follow-up date, marketing week entry, COGS push).

### 16. Phone-friendly (added and shipped 2026-12-11)

- Shipped: Menu button on phones (closes after each tap), sticky top bar, no sideways page scroll on any screen, tables scroll inside their box with the first column pinned, sub-tabs and filter chips scroll sideways, 16px inputs (no iPhone zoom), bigger tap targets, two-column layouts stack, desk shows the queue or one ticket with "All tickets" back, Add to Home Screen (manifest, icons, full-screen on iPhone).
- Shipped 2026-12-12 (feedback log pass): phone menu on the left and logo on the right; tapping a section opens its pages first; any link closes the menu; menu and drawers lock the page behind and close on a tap outside (dialogs and the Columns picker too); Ask Claude at the bottom of the menu; small "At a glance" tiles; square checklist ticks; sub-tab bars scroll sideways only; tighter page tops and bulk tools only once rows are ticked; table size control (down to 25%) on phones; denser table columns everywhere; bigger "HQ"; clearer secondary buttons and link cards.
- Shipped 2026-12-12: **Notifications bell** in the header (sidebar on computers). The drawer lists every menu badge by section, red first, each linking to its page. Later: list the specific tasks inside each category (a task tracker), and push them as iPhone notifications (28).
- Shipped 2026-12-12: the + feedback form is one box ("Add feature or report bug", type read from the words), sits at the top of a phone screen with its close button, closes on a tap outside, keeps a half-written note, closes right after saving, shrinks big phone screenshots, and posts to /api/feedback so a deploy mid-session can't crash the page. Uploads up to 20 MB pass the proxy (proxyClientMaxBodySize).

1. Mobile layout: every page usable on an iPhone. Menu collapses to a button, tables turn into cards or
   scroll sideways with the first column pinned, the desk shows the queue and a ticket one at a time.
   Start with the desk, Home, Marketing week entry and Inventory.
2. "Add to Home Screen" app (a PWA: icon, full-screen, stays signed in), so it opens like an app. No
   App Store needed.
3. A native iPhone app only if 1–2 fall short (push notifications for new tickets are the likely
   reason; iPhone web apps can get push too, so test that first).

### 17. Wholesale shop outreach (added 2026-12-11)

Replaces the "Winter 2026 Shop Outreach List" sheet (`1ELpDz2-…`, owned by the personal Gmail).
- A **Shops** list: region (US / EU), shop, crag or destination, focus, priority tier, outreach status
  (Cold email sent → Sample box sent → Active, onboarding → Ordering), last touch, next action, buyer,
  emails, phone, website, address, tax / VAT ID and notes. Import the sheet once.
- Total orders and total spent filled from Shopify (the shop's customer record), not typed.
- **"Send sample box" button:** creates a $0 Shopify order like the existing samples under Brent's own
  customer record with the wholesale insert: the sample kit + wholesale insert, 100% discount titled
  `Wholesale Sample - <shop>`, shipped to the shop's address, `NL Fulfillment` tag for EU shops. Kit
  contents and discount title live in Settings. Then the shop moves to "Sample box sent" with today's
  date and a follow-up date.
- A "follow-ups due" count on the menu, like the other badges.
- DECIDED: a new **Sales** role (Edit); Purchasing & product can view.
- **Renamed Wholesale, synced with Shopify (PR "wholesale-tab"):** the tab is "Wholesale"; the morning job links shops to Shopify customers and adds wholesale-tagged customers. Sample boxes must go under the one sample-customer email (Settings → Wholesale) so shops never get Shopify order emails.
- **Shipped (PR "sales-outreach"):** all of the above, plus sample delivery tracking (Brent: when
  Shopify shows the box delivered, the follow-up email comes due). Later: draft the follow-up
  email with Claude, and a sample kit per region.

### 18. Fulfillment cost tracker (added 2026-12-11, large; shipped 2026-12-11, both warehouses)

**Shipped (2026-12-11):** the morning job "Import warehouse invoices" reads, from Brent's mailbox:
- **NL:** 3PL Service Netherlands invoices (UBL XML, or the PDF via Claude) into "Fulfillment Invoice Lines",
  plus the billing detail files attached to them (carrier shipment lists, outbound/storage/inbound preview,
  FedEx DDP cost) into **"Fulfillment Charges"**, one row per charge with the Shopify order number.
- **US:** OTW's weekly Bill.com bill emails; the CSV has every charge of the week by order (setting
  fulfillment.usQuery).
- **US, emailed CSVs (shipped 2026-12-12):** OTW bills on its own platform but will email fulfillment data
  CSVs (no sample yet). The same job reads any CSV/XLSX from otwshipping.com (setting fulfillment.usCsvQuery),
  maps columns by header name (amount or price × qty, order #, date, fee, category, country, invoice #),
  imports each file once and skips charges already in from a Bill.com bill (same order, date, amount). A file
  it can't map fails the job (Settings badge, one alert email) with its sender and headers, and stays in
  Gmail to retry; non-billing files go on fulfillment.usCsvIgnore. When the first real file arrives, check
  the job log's column mapping.

**Finance → Fulfillment costs** (both warehouses, by year): headline **shipping cost deficit** = (shipping +
duties collected − fulfillment cost) ÷ gross sales, cost per order, collected ÷ cost, and **% of shipped orders
with full cost data**; then per warehouse by month, lane (EU / Non-EU DDP; US / International) and country,
and a data gaps card. Rules: costs follow the order's month (3PL bills a month late, FedEx DDP months late);
per-order charges matched by order number; storage, inbound, account fees, invoices without detail and
unknown orders are overhead; shipped orders not billed yet are estimated from their lane's average (month,
else year); non-EU NL orders without DDP charges get the year's average; months with NL invoice totals only
are overhead with no estimates; charges for last year's orders are left out; **import duties on inbound stock
are inventory cost, shown apart and left out** (the old sheet counted them as DDP).

**2026-12-12 pass (Brent's feedback):** orders come from a daily snapshot (job `fulfillment-orders` in the
morning run, plus Sync now on the page) instead of a live Shopify read on every open. KPI cards stack US and
EU side by side to compare (no combined average). "Full cost data" counts only the costs a warehouse bills per
order (detected from the data: a part billed per order for at least a fifth of shipped orders); EU pick &
pack comes only as invoice totals, so it's overhead and no longer drags coverage to 0%.

Replaces the "Avant Fulfillment Costs Tracker" sheet (`1b2WwQ_…`): one dashboard of what fulfillment
really costs against what customers paid, per month, warehouse and destination country.
- **Invoices in:** 3PL NL (shipping and fulfillment fees, DDP customs, DDP broker fees, in EUR), the
  US warehouse (ShipHero / OTW), and any customs broker. Read from the invoice emails (UBL XML, XLSX,
  PDF) with Gmail access, Claude pulling the lines out of PDFs, each line matched to its Shopify order.
  Unmatched lines go to a review list, never guessed.
- **Collected:** shipping and duties charged to the customer, from Shopify.
- **Dashboard:** by month: orders, gross sales, collected shipping and duties, invoiced fulfillment,
  customs and broker fees (EUR and USD at that month's rate), collected ÷ invoiced ratios, orders with
  no cost data yet. By country: cost % of subtotal, net after fulfillment. Same for the US warehouse.
- Built in steps: NL invoices first (the old "3PL NL Invoice Import" script covers part of it), then US,
  then brokers. This is the phase that most needs a real database (phase 22): invoice lines grow
  by thousands a month.

### 19. VAT export, monthly (added 2026-12-11)

Replaces the "VAT Order Export" Apps Script and the "VAT Orders Monthly Report" sheet (`1lVGvk0z…`).
On the 1st, a job builds last month's NL-fulfilled orders with the same columns: invoice number,
invoice date, order number, currency, gross paid, VAT collected, VAT rate, net paid, customer
country, shipping country, B2B?, VAT number; plus a totals row. It emails a CSV to **Settings → VAT
export recipients** (Brent first; add the VAT broker's representative when ready) and keeps a copy
in the app. Check against the November file before switching off the script.
**Shipped (PR "sales-outreach"):** runs in the morning job until last month's file is emailed;
months are Amsterdam time. Checked against November 2026: the same 156 orders, invoice numbers and
amounts, plus #19402 (Nov 1, 2:20 AM Amsterdam) that the old script left out. Then switch off the
"VAT Order Export" Apps Script trigger.

### 20. ShipHero: send POs without typing (added 2026-12-11; first pass shipped)

**Shipped (2026-12-11):** a "Send to ShipHero" button on each PO (asks first) creates the purchase order in
ShipHero for the open US warehouse lines: SKU, US quantity, unit cost, product name, expected weight,
PO number and date, the vendor if a ShipHero vendor has the same name, and the warehouse (Settings → POs →
ShipHero warehouse, or the account's only one). The ShipHero PO id is saved on each line and blocks a
second send. **Light touch (Brent, important):** the only write is `purchase_order_create`; no product,
vendor or inventory data is ever written, and a test fails if any other ShipHero mutation appears.
Not yet: syncing edits/cancels.

**Shipped (2026-12-12): instant receipts.** ShipHero's "PO Update" webhook calls
`/api/shiphero/webhook` on the connector service (public, outside IAP) whenever a PO changes. Every call
must carry ShipHero's HMAC-SHA256 signature (secret saved by Settings → Connections → *Turn on instant
receipts*, which registers the webhook). HQ never trusts the payload's numbers: it re-reads that PO from the
ShipHero API and applies it with the morning sync's code (US units received, Received lines, tracking on the
timeline). Duplicate deliveries are skipped, updates for one PO run one at a time, and a failure answers 503
so ShipHero retries; the morning sync stays as the catch-up. Changes and failures are logged in Job Runs
(ShipHero PO sync, trigger "ShipHero webhook"); the ShipHero status card shows whether instant receipts are on
and healthy. The only ShipHero writes remain `purchase_order_create` plus `webhook_create`/`webhook_delete`
for this one webhook, and the mutation test enforces that list.


When a PO is Ordered (or on a "Send to ShipHero" button), the app creates the matching purchase order
in ShipHero through its API, so the US warehouse expects the stock with no manual entry: vendor,
SKUs, quantities for the US warehouse, expected date. ShipHero's PO number is saved on the PO; edits
and cancels sync. Later: read received quantities back from ShipHero to mark lines Received. Needs a
ShipHero API account (Brent). **Keys:** the access and refresh tokens are stored in Settings →
Connections (2026-12-11); the app renews the access token with the refresh token (it expires about
every 28 days, `POST https://public-api.shiphero.com/auth/refresh`) and saves the new one.

### 21. Monthly directional report (added 2026-12-11)

A monthly PDF like the "Avant Retail Sales Reports" slides (`1c6i2A1d…`), one per month, saved in the
app (and Drive once there's a Shared Drive) and emailed:
- Retail sales by product for the month (units, sales, gross profit share), retail sales by month vs
  last year, US vs EU split, top profit drivers by category (TRS, LRS, multipitch).
- **Key takeaways** drafted by Claude from the numbers (big moves, seasonality vs last year, products
  rising or falling, stock that's slow to sell), which Brent edits before it's final, the way he
  writes them on the slides today.
- Frozen once final, so past months stay as they were.

**Shipped (#110):** Finance → Monthly report. The morning run drafts last month's report on the 1st
(job `monthly-report`, new "Monthly Reports" tab); **Draft with Claude** writes the takeaways, Brent
edits them, **Mark final** freezes the month and emails it to Settings → Automated reports → Monthly
report. Gross profit uses Products COGS; categories come from the `report.categories` setting
(title words or SKU prefixes). Print / Save as PDF from the page. Admins can reopen a final month.
Later: save the PDF to the Shared drive, and stock that's slow to sell in the takeaways prompt.

### 22. A sturdier database (added 2026-12-11)

Google Sheets is fine for today's tables (thousands of rows, a few people), and the app already
guards it: every column through a schema, header and row checks on each write, a read cache. It
gets fragile as the app grows:
- **Limits:** the Sheets API allows a fixed number of reads and writes a minute, and a busy page or job
  can hit it. A spreadsheet tops out at 10 million cells.
- **No transactions:** two writes that must happen together (a ticket and its log line) can half fail.
- **Anyone can edit the sheet by hand**, and a typed-over formula or moved row is only caught on the
  next write.
- **Slow at volume:** reading a whole tab on each page doesn't scale to invoice lines (phase 18) or years
  of orders.

Recommendation: move to **PostgreSQL on Google Cloud SQL** (same project and region as the app) before
phase 18, keeping Google Sheets as a read-only **export** for anyone who wants to look at or chart the
data in a sheet. The move is contained, because all reads and writes already go through `SheetsDb` and
the table schemas: add a Postgres version of that layer, copy each table over, run both side by side
for a week comparing, then switch. Nightly backups come with Cloud SQL. It adds a monthly Cloud SQL cost
and Brent would no longer edit data in the sheet directly (only in the app, or in the export copy).

**Status (2026-12-11):** DECIDED. Cloud SQL instance `avant-hq-db` (PostgreSQL 18, us-west1, database
`avant_hq`) is created, with IAM sign-in for the app's service account only (no passwords in the app),
private connector access, 7-day point-in-time recovery, 14 daily backups and deletion protection.

Steps:
1. **Done:** connection layer (`src/lib/pg.ts`, Cloud SQL Node connector, IAM sign-in), migrations in
   git (`src/db/migrations.ts`, recorded in `schema_migrations`; a test fails when a schema column has
   no migration), and a full copy of every table from the Sheet each morning ("Copy to the database"
   job; Settings → Database shows row counts side by side).
2. Next: compare values, not just counts, then switch reads table by table (small tables first), with
   writes going to both for a week.
3. Then writes go to the database only, and the Sheet becomes the nightly read-only export.

### 23. PO email workflow (added 2026-12-11; first pass shipped)

> **Flag (Brent, 2026-12-11): POs go out from po@, never support@.** Before anyone emails a PO to a
> vendor, a `po@avantclimbing.com` Workspace user exists, is a "Send mail as" alias in Brent's Gmail, and
> is set as `PO_MAIL_FROM` (docs/SETUP.md §13). Built: until `PO_MAIL_FROM` is set, "Email PO to vendor"
> is off, and the app refuses a support@ (or customer service) address for POs. Vendor replies to po@
> are forwarded to Brent's mailbox so the inbox pass still sees them.

**Shipped (2026-12-11):** each PO has a **Timeline** (new "PO Events" tab): Sent, Confirmed, Deposit paid,
Ready, Balance paid, Shipped (tracking), Received, plus dated **notes** with who added them. **Email PO to
vendor** sends the PO as an HTML email from the app's mailbox, signed by the sender, with the reply
checklist (confirm qty and price, ready date, proforma invoice, tracking), and logs Sent. Late steps show
on the PO (no confirmation after 3 days, ready date passed with no shipment). **ShipHero PO sync** (morning
run + "Check ShipHero now", read only, plus instant updates from ShipHero's webhook since 2026-12-12) records
US units received, Received lines, and tracking.
Next: Claude reads vendor replies and proposes timeline and line updates; nudge emails.


Move vendor communication for POs from Alibaba chat to email, where the app can follow it:
1. **Send PO:** emails the PO PDF to the vendor from Brent's address, with a reply-back checklist:
   confirm quantities and price, ready date, payment terms.
2. **Read replies:** like the desk, the app reads vendor replies and Claude pulls out the confirmation,
   ready date and tracking number, then proposes the PO line updates for approval.
3. **PO timeline:** Sent, Confirmed, Deposit paid, Ready, Balance paid, Shipped (tracking), Received.
4. **Nudges:** reminders when a step is late (no confirmation after 3 days, no tracking after the ready
   date), to the vendor or to Brent.

Alibaba has no buyer API for orders, messages or payments, so Alibaba chats stay manual. Keep Trade
Assurance for new or risky vendors. WeChat: personal accounts can't be read by apps; WeCom can, with
setup and a paid archive. Email stays the channel for commitments (prices, dates, tracking).

### 24. Finance tab and role (added 2026-12-11; first pass shipped)

**Shipped (first pass):** a **Finance** role and menu item. Finance role defaults: Finance Edit, and View
on POs, Inventory, Products, Vendors, Sales report and Team Notes (no desk, marketing or wholesale).
- **Overview:** the monthly finance checklist(s) from Team Notes (monthly notes assigned to Finance or
  with a finance title), open POs with their landed total, and the EU VAT export (now open to Finance).
- **Invoices & payments:** ordered, not-yet-received POs per PO (goods, shipping, landed, expected).

**Next:**
- **Invoices from email:** Claude reads invoices that arrive by email (3PL NL monthly fulfillment,
  vendors, freight), saves each as an invoice row (vendor, number, date, amount, currency, due date,
  PDF), and matches it to its PO, or to the month's NL orders for 3PL NL.
- **Wise drafts (shipped 2026-12-12):** Finance → Invoices & payments starts with **Invoices to pay**
  (above POs). Every 3PL NL invoice from email becomes a bill; "Create Wise draft" (or "Draft all in
  Wise") quotes and creates the transfer to a recipient picked from Wise's own saved list, and Brent
  approves and pays it in Wise ("Approve in Wise ↗"). HQ never funds a transfer (no payments endpoint;
  a test guards it). Paid status comes back each morning (job wise-sync) or with "Check Wise now"; a
  paid PO deposit or balance lands on the PO timeline. POs to pay shows the **Next payment** from the
  vendor's terms, now a pick list (100% upfront; 50% deposit, 50% at shipping; 100% at shipping).
  Setup: paste the Wise API token in Settings → Connections, then Settings → Wise payments (environment,
  profile, 3PL NL recipient). Next: vendor invoices from email, batch payments.
- **Paid on the PO (shipped 2026-12-11):** deposit and balance steps on the PO timeline (amount, currency,
  fees); Finance → POs to pay shows Paid and Still owed. Landed cost doesn't include fees yet.
- **P&L tab (QuickBooks Online):** Brent connects QuickBooks once (an Intuit app, Client ID and Secret
  saved in Settings → Connections since 2026-12-11; then a "Connect QuickBooks" button where Brent
  approves the Intuit sign-in, and the app keeps the refresh token in Secret Manager). Finance → P&L shows
  the QuickBooks Profit and Loss report by month and year to date, next to the app's own Shopify sales,
  COGS and marketing cost, so gaps stand out. Finance only; full financial detail is fine there.
- Later: monthly close helpers from the checklist (Shopify payout and fees entry, accrued EU
  fulfillment, inventory value vs books).

### 25. Off-site backup every 2 weeks (added 2026-12-11; built)

**Built:** job "Off-site backup" (Scheduled jobs page, Run now), started by the morning run when the
last one is 14 days old. Writes to the Shared drive "Avant HQ backups" (brent@, app account as Content
manager; found by name). Needs the Drive API on (`gcloud services enable drive.googleapis.com`).

Besides Cloud SQL's own backups (daily, 7-day point-in-time recovery), a scheduled job every other
Monday writes a plain copy anyone can open without the app, into a Google Drive folder Brent owns:
- **App data:** a new dated Google Sheet ("Avant HQ backup 2026-12-14"), one tab per table.
- **Shopify:** products and variants (with cost), customers, orders with line items, inventory by
  location, discounts, as CSV files in the same dated folder (orders get too big for a Sheet over time).
  Uses Shopify bulk operations, read only.
- Keeps the last 12 copies (about 6 months) and deletes older ones; the Jobs page shows the last run,
  and a failure emails the alert address.

### 26. My Gmail (added and shipped 2026-12-11)

Brent's own inbox as a to-do list, owner only (sidebar "My Gmail").
- Every inbox thread is sorted by Claude into Needs you / FYI / Filtered, with a one-line summary, a next step and (Needs you) a draft reply.
- Gmail always wins: archived or deleted in Gmail = done here; a reply kept in the inbox stays a to-do; new mail sorts again. Every app action re-checks the thread first.
- Runs with cs-triage (every 15 min) and Check inbox now. CS desk threads are skipped.
- Auto-archive of Filtered mail (label "HQ filtered") is off by default: Settings → My Gmail.
- Laid out like the Customer Service Desk: queue tabs (Needs you, FYI, Filtered, Done), the email with what's going on, an editable draft with the signature shown, and proposed actions as rows (Send reply / Save as draft, Archive, move to another list, clear from here). Replies are signed with the sender's signature from Users.
- Remind me later (1 day, 1 week, 1 month): archives the thread in Gmail with the label "HQ snoozed" and puts it back in the inbox at 7 AM Pacific that day (the 5-minute check). A Later tab lists snoozed mail with Bring back now. New mail in the thread, or moving it back by hand in Gmail, ends the snooze early.
- Sorting follows Brent's inbox playbook (src/lib/my-gmail-playbook.ts, 2026-12-11), built from a year of his non customer service mail: wholesale shop steps and terms, in-kind donations, athletes and pro deals, newsletter replies he answers himself, vendors and 3PL invoices, and which cold pitches he leaves unanswered.

### PO shipping per PO (shipped 2026-12-11)

- Shipping is entered once per PO (PO page, next to shipping method) and split across its lines by goods subtotal, so each line's landed cost still works. Lines no longer have their own shipping field. Changing a line's quantity or unit cost, or adding lines, re-splits the same total.
- Later: a weighted split (by weight or volume) instead of by subtotal.

### Finance: P&L and Balance sheet (shipped 2026-12-11)

- Finance → P&L: QuickBooks Online profit and loss, last 12 full months by month plus a Total, accrual basis.
  A small net margin chart (Net Income / Total Income by month, dashed line = 12-month margin) sits above the table (shipped 2026-12-12).
- Finance → Balance sheet: QuickBooks balance sheet at each month end for the last 12 months, last column today.
- Home (shipped 2026-12-12): a Finance row in "At a glance", third after Customer service and Marketing, Finance access only: Product sales (gross receipts, QuickBooks Total Income) and net margin (Net Income / sales), for last month and the last 12 months, from the same cached P&L. Sales cards show the change vs the month before and vs the 12 months before.
- Read only, kept 10 minutes per server. While the Intuit app has development keys, the numbers come from a sandbox company and the page says so.
- Categorize bank and card transactions in HQ: shipped 2026-12-12 as Finance → Transactions (phase 34).

### Production documents (shipped 2026-12-11)

Shared drive "Avant Products" → "Production Documents": one folder per SKU family, named by its number. The app's service account is Content manager there; it never renames, moves or deletes.
- Product page card: the family's files with links, which file is the spec sent with POs, missing template folders, and one-click "Create folder" / "Add them".
- Template (Brent): 01 Specs, 02 Design Files (+ ARCHIVE), 03 Vendor Communications & Samples. No Labels folder: labels stay a live generator in HQ. A product with a new family number gets the folder when it's created.
- Spec = newest file with "spec" in its name, 01 Specs first. "Email PO to vendor" exports it to PDF named "<deck> - Rev <last edit date>.pdf" so vendors can tell versions apart, keeps a copy in 01 Specs/Sent as "PO <n> - <file>", and logs it on the PO timeline.
- Version control: keep one live file per thing and save over it (Drive keeps versions; mark the ones sent to factories "Keep forever"); old copies go in ARCHIVE.
- Stale spec warning: a change to a spec field (name, vendor, barcodes, case qty, origin, HS code, weight, dimensions) after the spec's last edit shows on the product page and in the PO email result.
- Next: Claude spec-vs-product check (reads the deck, compares UPC, vendor, materials).

### PO freeze on Ordered (shipped 2026-12-11)

- When a PO line turns Ordered it freezes: Ordered Date, Expected Arrival (at order), Lead Time at Order, Unit Cost at Order (migration 0012). Product lead time and cost changes no longer reach ordered lines; expected arrival counts from the order date with the frozen lead time.
- First Received Date is kept (the last received date still updates), so actual lead time = order date to first delivery.
- Line cards show "Ordered …, expected then …" and "Arrived after N days (X late/early)".
- Next: a lead time report (expected vs actual and average per product) and the weighted shipping split (approximate, from unit weight; no carton data yet).

### Shipped 2026-12-11 evening (PRs 136–151)

- Busy buttons app-wide (spinner, top bar, no double clicks); shift-click range select on Gaps.
- Issues board: priority columns plus Done (closes cards), columns full height for drops; "Fix Soon" renamed "Fix on Next PO"; the PO issue check lists only Fix ASAP and Fix on Next PO.
- Product statuses: Active, Draft, Concept, Internal (warehouse-only SKUs, never flagged), Discontinued.
- Product Developer Notes: "In development" tiles per launch group with progress bar, stage and sort filters, target launch date (click to set), auto-ticks from POs, Shopify and docs. Case barcode is filled in as C-SKU-CaseQty; a PO needs Case Qty.
- Gaps (was Gaps vs Shopify): Product data section (Active products missing vendor, cost, barcode or case qty), then COGS and Shopify sections. Shopify-only fields are never gaps.
- ShipHero product data download (read only) on Import data.
- Menu badges: red = do today, gray = FYI; main items sum red only. Desk tabs use the same badges.
- Marketing: weekly results as the content cadence scorecard (content vs 3 reels / 1 photo / 1 email, reach in K with heat shading, ROAS red under 4, yellow 4–6, green 6+); reminder email to the Marketing role Monday and Wednesday mornings.
- Team Notes checklists repeat Weekly or Monthly on a chosen day; Edit scrolls into view.
- Users & access explains that roles also decide role-based emails and checklists.

### Vendor replies in the inbox pass (shipped 2026-12-11)

One inbox pass (job `cs-triage`) sorts Brent's mailbox: customer service → desk tickets, the rest → My Gmail.
Vendor replies become a third lane in the same pass: mail from a vendor's address or domain that matches an
open PO gets read by Claude, which proposes PO timeline updates (confirmed, ship date, ready, tracking,
payment asks) shown on the PO with one-click Apply; the email still shows in My Gmail tagged with the PO.
Saved in the "PO Suggestions" table (migration 0016); POs with updates waiting count in the POs menu badge.

### Shelved (Brent, 2026-12-11)

- Lead time report (expected vs actual per product) and the weighted shipping split.
- Claude production spec check against product data.
- Marketing reel idea bank fed by CS questions, and the winners pipeline.
- Pulling Meta and Google Ads spend and ROAS automatically.

### 27. Licensing (added 2026-12-11; first pass shipped 2026-12-12)

Brent has a license deal with an inventor for one product. A **Licensing** tab in Finance: link an
inventor (a vendor row, so Wise pays them like any payee) and set a **deal per SKU** at a percentage of
**net sales**, where net sales = collected amount − COGS − discounts. Computing it from each order's
collected amount means retail and wholesale sales work out on their own. Shows royalties owed per
period, statements to send the inventor, and a "Draft Wise payment" like other bills.
**Shipped:** Finance → Licensing: deals (licensor from Vendors, SKU or family, %, dates), royalties by
month, quarter or year (gross, discounts, refunds, collected, COGS, net per SKU), CSV statement, and
"Add royalty to Invoices to pay" (a Royalty bill that becomes a Wise draft). Refunds count on the
order's period; COGS = product COGS, else unit cost.
**Monthly (shipped 2026-12-12):** job `royalties` (morning run) adds last month's Royalty bill per deal
with the reconciliation text; months with nothing owed are saved as Ignored. When Wise shows the bill
paid, the inventor gets ONE email from po@: summary in the body, statement PDF attached (page 1 the
payment, page 2 the reconciliation). "Statement PDF" link on each royalty bill.

### Product notes photos (shipped 2026-12-12)

Notes take photos (several per note, the phone camera works; big photos are shrunk to 2048 px before
upload, stored in FILES_BUCKET under notes/). A note can be just photos. Long notes show a preview with
"Show more"; only the newest 8 notes show, the rest fold under "Show N older notes". **Export (zip)** on
each family's card gives notes.md (oldest first) plus every photo, ready to hand to Claude; Markdown alone too.

### Sales rate for new launches (shipped 2026-12-12)

Reorder math divided 90-day sales by 90, so a product launched 20 days ago looked like a slow seller.
Now the nightly sync gives each SKU a **sales start**: the later of its Target Launch date and its first
real sale (a fulfilled line that isn't a Shopify test order, isn't tagged test or staff, isn't under the
sample customer, and isn't a $0 or 100%-discounted line, so promo and test orders never start the clock).
Under 90 days, daily rate = units shipped since the start ÷ days since the start; ABC tiers use that rate.
Under 7 days (or no real sale yet) the product shows **New, low data** on Inventory, its suggestion is
held ("held (N?)") and it's left out of stockout alerts. After 90 days it's the normal rolling 90 days.
No forecast input: historicals only (Brent). A product with no Target Launch whose first sale in the window
is more than a week in gets one Shopify lookup to tell a slow seller from a new one.
Code: src/lib/launch-sales.ts; Shopify Inventory tab gains Sales Start and Sales Days.

**Contract files (2026-12-12):** each deal holds its signed contract and related papers (upload in
the deal row; Finance only). Later, only if more deals come: contract templates generated in HQ.

### 28. iPhone app (added 2026-12-11; built 2026-12-12, waiting on the Apple account)

Brent definitely wants an iPhone app: **all of HQ** on the phone, in the Apple ecosystem properly (not a
Safari home-screen link), and "crucial to my personal workflow". Notes on the go while prototyping make it
worth it; notifications matter, as a **digest at set times, not a ping per event** (Brent, 2026-12-12).

**Approach (decided 2026-12-11): one codebase.** A native SwiftUI app (`ios/`) whose tabs show the same HQ
pages as a computer, so every HQ feature reaches the phone the day it ships with no app update, plus native
parts where a web page falls short. Built and uploaded to TestFlight by GitHub Actions (no Mac needed);
internal TestFlight only, never the public App Store (no App Review). Setup: docs/SETUP.md §18.

Built 2026-12-12 (first pass):
- **Sign-in without IAP:** the app talks to the connector service (no IAP) and signs in with Google through
  Apple's sign-in sheet (PKCE, one-time code, then a per-phone session token). Every page there needs a signed
  session and then checks roles as usual. Settings → iPhone app lists phones with Sign out (takes effect
  within a minute). Sessions renew monthly while the app is used, so no re-sign-in.
- **Tabs:** Home, To do (new `/today` page: every badge by section, red first), Note, Desk, Settings.
  Pull to refresh, swipe back, links to other sites open in Safari, `confirm()`/`alert()` as iOS alerts.
- **Quick note (native):** product family picker (works offline, cached), topic, text, camera and photo
  library, shrunk to 2048 px like the web form. Saved on the phone first and sent when online (retries are
  safe: HQ adds a note once). Also "Avant HQ note" in the share sheet from Photos, Safari or any app.
- **Digest notifications (Apple push):** each person picks hours (5 AM–10 PM, Pacific), every day or
  weekdays, yesterday's sales in the first one (Sales report access), skip when nothing's red. Sent by the
  hourly connection check (no new schedule). Title "3 to do today", body "Customer service 2 · POs 1", tap
  opens To do; the app icon's red number follows the menu's red count. Apple push key on Connections with a
  green-light check; "Send my digest now" on Settings → iPhone app and in the app.
- **PDFs:** "Print / Save as PDF" in the app lays the page out on Letter paper and opens it in Quick Look
  (zoom out, share, print), which fixes the "PDF renders weird on mobile" feedback inside the app. Label
  PDFs, statements and CSV downloads open in Quick Look too.
- **Home-screen quick actions:** New note, To do, Customer service.
- From tonight's mobile feedback: native tab bar instead of the web menu for the main places, nothing to
  zoom or pan by accident on the native screens, big tap targets, keyboard Done button, no auto-focus.

Next (after Brent has used it):
- Native "capture screen" for the feedback form (whole screen on phones, per feedback BUG-202612120614-isi).
- Speedrun mode (feedback, 2026-12-12) as the To do tab's main view, once built on the web.
- Instant push only for things that can't wait (e.g. a PO email needing a reply), if digests aren't enough.
- A home-screen widget with the red count and today's sales; offline reading of recent pages.
- A nicer address for the app's service (e.g. app.avantclimbing.com) once the custom domain work happens.

### 29. SaaS and Shopify app audit (added 2026-12-11)

Brent: "SaaS creep is real." List every software subscription from the QuickBooks P&L software and
subscription lines (Finance → P&L) and every installed Shopify app with its monthly cost. For each: what
it does, whether HQ already does it or could (an automation here), whether it could be a small separate
app on top of Shopify, or whether it stays. Output: a ranked list by monthly savings and effort, then
build the top picks.

### 30. Production specifications with Claude Cowork (added 2026-12-12; first pass shipped 2026-12-12)

**Shipped (Brent, 2026-12-12):** the master template is the
[Master Production Specifications](https://docs.google.com/presentation/d/1nLResnb35Kq8aTVISYomdFvIleifAGc93hAfDIJ7QR4/edit)
deck at the top of Production Documents (13 slides: cover, revision log, overview, BOM, molding, assembly
detail, packaging, UPC barcodes, logo sticker, thank-you card, approved source, case packing, inspection).
Fields in `{{double braces}}` come from HQ; red `[bracketed]` text is filled in by hand; speaker notes say
what each slide is for. **"Create production specifications"** on a product page's Production documents
card copies it to the family's 01 Specs as "<Product> Production Specifications" and fills it (all of the
family's SKUs and UPCs, case qty and barcode, origin, primary vendor's contact and addresses, author,
date). It only shows, and only works, while the family has no production specifications yet. Needs the
Slides API on (SETUP §15).
**Published versions (shipped 2026-12-12):** the live deck is the working draft; version numbers only go up
when Brent publishes. "Publish V#" (product page card and each product development tile) takes a one-line
change note, stamps the next V and today's date on the cover, adds a Revision Log row, and saves
"<Product> Production Specifications V3.pdf" to the family's 01 Specs/Published in Drive. The first publish
keeps the cover's number (V1 on a new deck, V4 on an older one). PO emails attach the newest published PDF
under that name (vendors see the version in the file and on the cover); the live deck is sent only when
nothing is published yet, and the email result says so. A deck edited after its last publish shows
"edited after V3 was published" on the card and tile. HQ lists every published version with links; the
PDFs live in Drive.
**Production package (shipped 2026-12-12):** PO emails attach one zip per SKU family instead of a bare PDF:
"<Product> Production Specifications V3 - Production Package.zip" with the production specifications PDF,
Barcodes/ (60×25 mm label PDFs to print, plus a 600 dpi PNG of each barcode for printers that want an image)
and Case Labels/ (4×6 in PDFs) for the SKUs on the PO. Standalone products (polybag with insert cards) get the
barcode without origin; spare parts (SKU ending -SP, -SP1…) have no packaging, so they get the one with logo
and origin. "Production package (zip)" on the product card downloads the same for every active SKU in the
family. Spare parts live in their family's deck as a "Spare Parts" slide, not a deck of their own.
**Folder tidy (2026-12-12, one time, applied by Brent):** 98 renames and moves across 23 families brought
Production Documents to the template. Nothing deleted. It ran as the first one-time admin action (below). Decided: **no parts library** (more complicated than it's worth), and the app says
"production specifications", never "spec deck". The plan below is the original review; steps 2 (parts library
and BOM in HQ) and the "Update" half of step 3 are dropped for now.


Brent asked how to automate making the "… Production Specifications" Google Slides decks. Reviewed all 18
current decks in Production Documents (archive folders skipped): 16 production specifications decks, the Snack Pack G2 "Production Updates"
deck and the Gear Roll tech pack.

**What the decks have in common**
- Same plain look: white slides, black title, one idea per slide. Cover = product name, "Production
  Specifications V#", SKU, "Avant Climbing Innovations LLC", contact email, date.
- About 80% of the text is the same few blocks, copied deck to deck:
  - **Molding**: mold file name, material and hardness (Huntsman 80A/85A/95A TPU, 90A rubber, ABS), color
    (RAL 3003 dark red, pure white), "wash after molding". 6 decks.
  - **Packaging contents**, mostly the standard polybag kit: N pieces, 2 mil resealable bag (8×12 or 12×16 cm,
    hang hole), logo sticker, thank-you card facing out, barcode sticker on the opposite side. 8 decks
    word for word. Others: hangcard + zip tie, retail box, per-variant lists (Flip-Stop 2/10/25 pack).
  - **Component spec slides**: logo sticker (1.625×4 in, matte, UV stable), thank-you card (88.9×50.8 mm,
    300gsm), barcode sticker (about 1×2.25 in), 6 cm gourd carabiner with engraved logo, copper crimp
    (ARK-LES 3800S 175AB-6), logo heat shrink. Each repeats the same text in 4–7 decks.
  - **"Approved CN Source" cards**: company, contact, address, phone, email. Yiwu Shuoke's card is pasted into 3 decks and named in 3 more.
  - **Shared sub-assemblies**: "same cord, crimps and heat shrink as TRS Lanyard" (Tech-Tether, Pinch Cinch,
    Friction Clip, Shoe Tethers) plus the same crimp and logo detail slides.
  - **BOM table** (item letter, name, qty) beside a photo with red lettered callouts: TRS, Tech-Tether,
    Clip Brush, spare brush head, Shoe Tethers.
  - **Case pack and labeling**: 25 per case, paper between layers, no polybags, label per PO. 3 recent decks.
  - **UPC per variant**: Flip-Stop variants, Clip Brush colors, Conditions Sensor C/F, carabiner colors.
- Copy and paste is already causing drift, which a template would fix:
  - The sticker and card vendor is Jiangsu Huijinxuan in 5 decks but Anhui Zehong in Flip-Stop V4.
  - The Quick-Fire thank-you card says "split backing" (pasted from the sticker slide).
  - The NF Carabiner deck has a slide titled "Conditions Sensor Assembly".
  - Pinch Cinch shows its UPC where the SKU belongs.
  - No deck has a revision log, so changes go out as a separate "Production Updates" deck (Snack Pack G2).

**What HQ already knows** (Products and Vendors): SKU, name, unit UPC, case qty and case barcode, primary
vendor, subvendors, origin, HS code, weight and dimensions. Vendors also have contact, email, phone, and
addresses in English and Chinese, which is everything on an "Approved CN Source" card. HQ already draws
barcodes (Labels), and the Production documents card already finds the spec and emails it with POs.
**Not in HQ yet:** mold file, material, color, packaging method, the BOM, and the shared parts (sticker,
card, carabiner, crimp…).

**What stays custom** (people make these, Claude can only help): product photos and CAD renders, the
sewing and fold detail photos (the LRS harness is 12 slides of them), pass/fail inspection photos, and
hangcard or box artwork (made in a design tool and named in the deck).

**Recommendation, in order**
1. **One master template deck** in Production Documents (e.g. "00 Templates/Master Production
   Specifications"). Its slides: cover, revision log (new), BOM with photo, molding, sub-assembly, packaging
   per variant, component spec, approved source card, case pack and labeling, inspection pass/fail.
   Fields are written as {{sku}}, {{upc}}, {{caseQty}} etc. Same look as today, so vendors see no change.
2. **Spec fields in HQ** (small, Cloud SQL tables):
   - On the product: mold file, material, color (RAL), packaging method (polybag kit, hangcard, retail box, bulk).
   - **Parts library**: each shared part once, with its spec text, artwork file name and approved vendor
     (a Vendors row). This is the "subvendor drop-in": change the sticker vendor once and every deck made
     after that gets the new source card.
   - **BOM per product**: letter, part or free text, qty or length.
   The Gaps page can flag Active products with no BOM.
3. **"Create production specifications" button** on the product page's Production documents card. HQ copies the master
   with the Slides API (the service account is already Content manager), fills every field, adds one slide
   per BOM part, source and variant, and drops in the barcode images HQ already draws. It saves as
   "<Product> Production Specifications" in 01 Specs. "Update production specifications" refills the fields in the live
   deck and adds a revision log row, so the G2-style separate update deck isn't needed. This part is plain
   code, not Claude, so it gives the same result every time and costs nothing per run. The stale spec
   warning already tells you when to press it.
4. **A Claude Cowork skill ("Avant production specifications")** for the parts that need judgment, working through the
   Avant HQ connector (product, BOM, vendors, notes) and Google Drive:
   - Fill a new product's spec fields and BOM from its product notes export (notes.md plus photos) and
     design files, for Brent to check before saving.
   - **Callout graphics**: draw the red boxes and A–F letters on a product photo to match the BOM, and
     line up the BOM table beside it.
   - Write assembly step text from photos or a voice memo (sewing, crimp, hitch knot) in the house style:
     short lines, bold musts ("MUST MATCH SKU").
   - Write the change list for a new revision (what changed since the deck sent with the last PO) and add
     Chinese next to the key musts when a factory needs it.
   - Check the finished deck for leftover {{fields}}, empty photo boxes and UPCs that don't match the SKU.
     This only checks the deck it just made; it isn't the shelved check of every spec against product data.
5. **Move the existing decks over one family at a time** when each next needs a revision, not all at once.
   Start with the simple molded polybag products (Soft-Cinch, Slide-Cinch, Quick-Fire, Flip-Stop), since
   they're nearly all template. LRS harness and Gear Roll stay mostly hand-made, using the template for the
   cover, source cards and packaging only.

**Not worth automating:** CAD renders and hangcard or box art (keep the design tool, the deck just names
the file and shows a picture), and sewing photos (people take them; Claude only adds the callouts).

### 31. Wholesale moves from Wholesale Gorilla to Shopify B2B (added 2026-12-12; plan only)

Brent: shops must **log in with their shop account and land in a simplified ordering portal**. Nothing is
built or changed in Shopify yet. Brent will show the current Wholesale Gorilla portal; this plan guesses its
shape from Wholesale Gorilla's features (quick order form, tier pricing, net terms, flat-rate wholesale
shipping) and gets corrected after that.

**What's there today (read from Shopify, 2026-12-12):**
- Store on **Basic**, already on **new customer accounts** (so "Sign in with Shop" and email codes already
  work), 0 B2B companies, 5 regular markets (US, EU via NL Fulfillment, International, two DDP markets).
- **54 customers tagged `wg_wholesale`** (1 is a Wholesale Gorilla test record): mostly US, then CA, AU, GB,
  NO, SE, NL, NZ, JP, FR, LU. 52 also carry `net30`. Most are tax exempt. About 30 orders in the last 6 weeks.
- Two price levels: **`wholesale`** (about 40% off retail, e.g. SKU 1016 at $32.50 retail → $19.50 or
  $19.31) and **`wholesale-DDP`** (UK/EU shops, duties paid, priced near retail, shipped from NL).
- Orders come in through the Wholesale Gorilla app with the **manual** payment method (net 30; later paid by
  card on the invoice), "Wholesale Flat Rate" shipping ($20), and the tags `wg_wholesale`, `wholesale`,
  `net30` (plus `NL Fulfillment` / `wholesale-DDP` for UK/EU).
- HQ finds wholesale by the **customer tag** (Settings → `shopify.wholesaleTag`, default `wholesale`): the
  daily report, monthly report, marketing split, Wholesale tab sync and the CS desk "wholesale is never a
  ticket" rule all use it. Checked 2026-12-12: the live setting is `wholesale, wholesale-DDP` and every
  reader splits the comma list, so DDP shops count as wholesale.

**What Shopify B2B gives on Basic (since April 2026, no extra fee; [Help Center](https://help.shopify.com/en/manual/b2b/getting-started/plan-features)):**
companies with locations and contacts, net terms with payment reminders, vaulted cards, ACH (US), quantity
rules (minimum, increment = case packs) and quantity price breaks, PO numbers, draft order → invoice,
easy reorder, the quick order list, the Trade theme and Shopify Flow. Limits: **3 active catalogs** across all
B2B markets, catalogs go to B2B markets (not straight onto a company), no deposits or partial payments, and no
market-specific storefront or checkout (that starts at Advanced). Two levels today fit in 3 catalogs.

**Target setup:**
1. **One company per shop**, one location (its ship-to and bill-to), and the **existing customer record as
   the contact** (same email). Keeping the same customer keeps their order history, their Shop sign-in and
   HQ's links. Tax exempt per location, copied from today's customer flag.
2. **Catalogs:** "Wholesale" (40% off, USD) and "Wholesale DDP" (NL-shipped, duties paid). The third slot
   stays free (e.g. distributors). Fixed prices only where a SKU differs from the percentage. Case-pack
   minimums and increments as quantity rules where Brent wants them.
3. **Net 30** on each location that has `net30` today. Checkout shows "pay later"; Shopify emails the
   invoice and reminders, and the order shows the due date (replaces the manual payment method).
4. **Shipping:** recreate the $20 wholesale flat rate for B2B orders. Check first on a test company that a
   B2B-only rate works on Basic; if not, use free shipping over a minimum for the B2B market.
5. **Shopify Flow** keeps the old tags on B2B orders (`wholesale`, `net30`, and `NL Fulfillment` for EU), so
   ShipHero rules, the NL warehouse, the VAT export, reports and the CS desk keep working unchanged.

**Login and the ordering portal:**
- A "Wholesale login" link (footer and the wholesale insert card) opens the Shopify sign-in with a return
  link to `/pages/wholesale-order`. Shops sign in with Shop or an email code; no passwords.
- **Portal = a page in the current theme**, shown only to signed-in B2B buyers (the theme checks
  `customer.b2b?`): one table of every product in their catalog with photo, SKU, their price, retail price,
  stock (in stock / low / out), case pack and a quantity box (Shopify's quick order list section), "Add all
  to cart", then the normal B2B checkout with net terms. Plus "Reorder" from past orders in their account.
- Signed-in B2B buyers who land on the home page go straight to the portal, and retail popups (newsletter,
  discount bars) are hidden for them. A non-B2B visitor on the portal page sees "Apply for wholesale".
- Options weighed: **theme page (recommended)**: smallest, all native, free. **Headless (Hydrogen)**: full
  control but a second site to run; not needed for ~20 orders a month. **Portal inside HQ**: no, HQ is staff
  only behind Google sign-in and should stay that way; it would also mean rebuilding cart and checkout.

**HQ's part (built after Brent's go):**
- **Applications:** an "Apply for wholesale" form (Shopify Forms or a small public HQ endpoint) lands in a new
  Applications list on the Wholesale tab. **Approve** creates the company, location, contact, catalog,
  net terms and tax status in one click and sends the Shopify invite; Decline sends a polite note. Needs the
  Shopify token to get the companies scopes (Settings → Connections card shows it).
- **HQ owns the tiers** (Brent's "custom solution"): today the tags exist to pick a Wholesale Gorilla price
  list. After the move, each shop's tier (Wholesale, Wholesale DDP, a third slot) is a field on the Wholesale
  tab, and HQ keeps the matching Shopify company and catalog in step with it. The tier prices (percent off
  plus any per-SKU fixed price and case-pack rules) are edited in HQ and pushed to the Shopify price lists,
  so a price change or a shop changing tier is one edit in HQ. Shopify still does the login, cart, checkout
  and net terms; HQ never builds its own checkout.
- Wholesale tab shows each shop's company, catalog, terms and **open invoices with due dates** (overdue =
  red badge on the menu, like the other badges).
- Later, HQ detects wholesale orders by their company (`purchasingEntity`) instead of tags; tags stay until
  then.

**Cutover (about 3 weeks):**
1. Week 1: build catalogs, the portal page on an **unpublished copy of the theme**, Flow tagging and one
   test company (Brent's own second email). Place test orders on terms; check tags, ShipHero, NL tag, VAT
   export, reports.
2. Week 2: **pilot 2 friendly shops** (one US, one DDP). Remove `wg_wholesale` from just those two so
   Wholesale Gorilla stops pricing them (no double discount), make them companies, send the portal link.
3. Week 3: move everyone else in one batch (HQ script from the tags, with a dry-run list first), publish
   the theme, email all shops the new login link. Wholesale Gorilla stays installed but unused for 2 weeks.
4. Week 5: uninstall Wholesale Gorilla once no order has come through it for 2 weeks; open WG net-30
   invoices are still collected as today.

**Rollback:** per shop, delete its company contact and put `wg_wholesale` back; it's on Wholesale Gorilla
again at its next login. The theme rolls back by republishing the old theme. Nothing about past orders
changes either way.

**Cost:** Shopify B2B is included in Basic, no upgrade. Saves the Wholesale Gorilla subscription (amount to
read off the Shopify bill) and the manual net-30 chasing.

**Questions for Brent (when he shows the portal):** what the current portal page shows; whether the two US
prices (e.g. $19.31 vs $19.50) are one tier or two; any order minimum; keep the $20 flat rate; which two shops
pilot; and what the application form should ask.

### 32. Live package tracking with 17TRACK (added and built 2026-12-12)

Brent, 2026-12-12: set it all up; he makes the 17TRACK account and key himself. 17TRACK Tracking API v2.4
(register a number once, 17TRACK detects the carrier and follows it, pushes each change to a webhook).
Nothing changes until the key is pasted.

- **Settings → Connections:** "17TRACK API key" box (tested before saving) and a green-light card with the
  quota left (yellow at 20 or fewer). The 17TRACK section shows the webhook address to paste into 17TRACK
  (on the connector service, which has no IAP; the address carries a secret made from the key).
- **Desk:** when a new email is about shipping (where is it, not arrived, delivered but missing…), triage
  follows the order's tracking numbers from the last 60 days (the orders the email names, else the newest
  two, at most 4) and gives Claude the live status and latest scans, so the draft quotes them. The ticket's
  Order card shows each number's status, last scan and ETA as it changes, with all scans and a link;
  "Get live tracking" for older tickets. "Update the plan" sees the live status too.
- **POs:** a tracking number on the timeline (typed with Shipped, from an applied vendor email, or from
  ShipHero) is followed until the PO is received. The PO page shows "Shipment tracking" with status, last
  scan and ETA, and Follow / Refresh.
- **Updates:** pushes arrive live. Signed pushes are used as is; anything else makes HQ read the number from
  17TRACK itself, and pushes for numbers HQ doesn't follow are ignored. The morning run's "Package tracking"
  step follows new PO numbers and re-reads anything quiet for 6 hours.
- **Quota:** one unit per new number (new accounts get 200 once; paid plans after). HQ never registers a
  number twice and skips emails that aren't about shipping.

Later: move a PO's expected arrival with the carrier ETA; a red PO badge when the carrier says delivered
but nothing is received; ocean freight (container or bill of lading numbers) likely stays a manual ETA.

### 33. Marketing content tools (added and first pass shipped 2026-12-12)

Brent and Mantas ran content on Trello ("Content Creation Flow", plus "Avant Projects" as Mantas's to-do
list). Four new tabs under Marketing replace them. The tables start with the real Trello data (open cards,
the brainstorm and brain dump lists, 11 past shoots with their shot and pack lists, Mantas's priorities and
ongoing to-dos), loaded once from src/data/marketing-seed.json the first time each table is empty.

- **Content flow** (/marketing/content): a board like the product issues board. Columns In progress →
  Needs approval → Approved → Scheduled, with Posted as the drop zone (posted cards live at
  /marketing/content/posted). Cards keep the Trello habits: "REEL | …" titles set the type, media link
  (Air, Omnisend), caption or subject line in details, comments, post date.
- **Approval rule:** whoever sends a card to Needs approval can't approve it; the other collaborator does
  (Mantas → Brent mostly, Brent → Mantas for his emails). Approve, "Ask for changes" (with a note, back to
  In progress) and "Take it back" buttons on each card. Scheduled and Posted need an approval first.
  Post dates under the 2-week lead time show amber; a passed date shows red.
- **Notifications:** Marketing → Content flow gets a red badge (and a bell line) for cards waiting on your
  approval and cards sent back to you with changes.
- **Content ideas** (/marketing/ideas): the old "Content Brainstorming" and "Marketing Brain Dump" lists.
  Quick add, search, type filters, Start (moves it onto the board) and Delete.
- **Shot lists** (/marketing/shots): one page per shoot day, phone first. Shots grouped by scene
  (product + spot, as on the Trello shoot cards), big tick boxes, Hide done, progress bar, paste many lines
  at once, turn a shot into a content card. A Packing list tab per shoot with starters (camera kit, TRS, LRS,
  multipitch, props) built from past Trello pack lists, or copy a past shoot's list. "Untick all" to reuse.
- **To-dos** (/marketing/todos): a scratch pad for quick to-dos with owner, due date and repeats (weekly,
  every 2 weeks, monthly: ticking rolls the date forward, like Mantas's "Marketing Ongoing" cards).
  "Pull from meeting notes" reads the newest meeting's Action Items in the Avant Marketing Team Meeting Notes
  doc (Settings → Marketing → meeting notes doc) and adds one to-do per bullet for the named person, skipping
  struck-through ones and anything already pulled. Pasting the Action Items works too. Red badge when one of
  yours is due today or late.

Brent's to-do: share the meeting notes doc with the app's service account as Viewer, so "Pull from meeting
notes" can read it (until then, paste the Action Items). Then retire the two Trello boards.

Later: pull the meeting notes automatically after each meeting; post dates on a calendar view; link a content
card to its Air asset preview; Trello-style labels if the team misses them.

### 34. QuickBooks transactions: categorize in HQ (added and first pass shipped 2026-12-12)

Brent: a Transactions tab under Finance for all accounts, Claude pre-fills the category, Brent approves or
changes it, like the CS desk. Learn from all past years.

- **Limit:** QuickBooks' API can't read or accept the bank feed's For Review list. So the feed adds every
  transaction to an uncategorized account (two catch-all bank rules with auto-confirm, Brent's to-do above)
  and HQ fixes the category. Which accounts count as uncategorized: Settings → QuickBooks transactions.
- **Learning:** every categorized expense, deposit and bill line since 2015 (Settings, qb.historyFrom) is
  read into "QB Category History", rebuilt weekly; approvals are added at once. A payee (or bank text) that
  went to one account at least 80% of the time is suggested straight from history; the rest go to Claude
  with the chart of accounts, the categorizing rules, the most similar past transactions and HQ hints
  (vendors, Wise bills, PO deposits and balances, royalties, 3PL). "Write rules from history" has Claude
  write the rules (a playbook, like the CS and inbox playbooks) from a summary of all history; Brent edits them.
- **Approving:** Finance → Transactions (gray menu count): category preselected with High/Medium/Low and why;
  Approve, change then Approve, Approve all High, Approve selected, Skip, Ask Claude again; filter by bank or
  card. Approve re-reads the transaction in QuickBooks and changes only the uncategorized lines' account; one
  already categorized in QuickBooks is left alone. HQ's only QuickBooks write (Purchase and Deposit
  updates, a test guards it). Morning run step "QuickBooks transactions" finds and suggests; it never writes.
- **Worth it vs. QuickBooks once a month:** QuickBooks' own suggestions only know payee rules; this learns
  from every year and from HQ (which Wise transfer paid which PO). Most months should be one click
  (Approve all High) plus a few Medium/Low.
- Next: payee (vendor) on transactions without one, split lines, receipts from email, class tracking if used.

### One-time admin actions (convention, Brent 2026-12-12)

Any one-time admin change (a Drive tidy, a data fix, a bulk rename) is **temp-coded, not built into the app**:
a file in src/one-time/ (an `OneTimeAction`: owners, title, summary, every change listed, `run()`), one line in
src/one-time/index.ts. Its owner gets a pop-up anchored under the notifications bell with Apply or "Not now,
don't ask again"; the outcome is saved in their prefs (`oneTime.<id>`) so it never shows again. No new page,
no menu item. Delete the file and its registry line once it has run. First use: the Production Documents tidy.

### Later
- Separate, limited Claude connector (Brent, 2026-12-12): today's connector runs with the app's full service account, which is fine while only Brent uses it. If anyone else ever connects Claude, give them their own connector service with a narrower service account first.
- Concept products without a SKU: placeholder IDs, "No SKU yet", and an "Assign SKU" button that renames the product and carries its notes and issues (only while it has no POs).

- Handoff-friendly mailbox (put off, 2026-12-11): a Claude smart filter on Brent's mailbox that tags
  customer service mail sent to brent@ or orders@ and forwards it to support@. Then the desk reads
  support@ alone (`CS_MAILBOX`), so a helper never touches Brent's personal mail. Until then
  brent@ stays the hub, which is fine for occasional handoffs.

- Product fields that live only in the app (dimensions, customs data), with an optional push to Shopify per field.
- Refine ABC tiers (a dominant lone seller can land in C).

## Data cleanup (parallel, in the sheets)

- ~10 active products missing cost, barcode, vendor or case qty (see the Home tile).
- Stray cells from the old sheets (UPC generator link etc.) should be copied into Team Notes by hand.
- Field owners: Shopify owns product names, status and stock; the app owns cost, vendor, lead time and specs.
