# Roadmap

Each phase replaces an Apps Script menu only after the app version has handled real work.

| Phase | Delivers | Replaces | Status |
| --- | --- | --- | --- |
| 0. Foundation | Schema-checked Sheets layer, IAP sign-in, PO Lines list | – | Done |
| 1. Deploy | Cloud Run + IAP live for Brent, auto-deploy on merge | – | Done (2026-12-10) |
| 2. Clean DB + PO editor | Avant Ops Database sheet, import with totals check, PO editor with Change Log | Master PO Lines, manual edits | Live (2026-12-10), import pending |
| 3. Inventory + Reorder | US/NL inventory dashboard with the old Snapshot ABC logic, home KPIs, suggestions → Draft POs; New PO | Inventory Snapshot tabs, "Create Draft POs" menu | Live |
| 4. PO/RFQ PDFs | Branded printable PO and RFQ, Save as PDF (costs hidden for RFQ) | PO Automations project | Built |
| 5. Products & COGS | Edit/create products and vendors, COGS history, per-product History, COGS vs Shopify check and push | Label Generator COGS and "Shopify Sync" menus, COG History onEdit | Built (push needs the Shopify token, SETUP §6) |
| 6. Labels | Case labels, unit barcodes, OTW upload file, drawn in-app (no outside barcode APIs) | Label Generator label menus | Built: /labels (case 4×6 in, unit 60×25 mm with or without origin) and the ShipHero OTW upload CSV, from the Products list or a product page |
| 7. Scheduled jobs | Nightly Shopify sync into the DB, daily sales report (home screen + email), weekly retail email, Jobs page, Cloud Run job + Cloud Scheduler | Shopify Daily Automations (sync, daily and weekly triggers) | Built (needs SETUP §6–8) |
| 8. Remaining scripts | PO PDFs saved to Drive; VAT Order Export, 3PL NL Invoice Import, GMAIL to SHEETS | Those Apps Script projects | Next |

## Later

- Custom address (for example ops.avantclimbing.com) instead of the default Cloud Run URL. Needs a DNS record and a check that Cloud Run custom domains work with IAP.
- Verify the signed IAP JWT (`x-goog-iap-jwt-assertion`) instead of trusting the email header.

## Data cleanup (parallel, in the sheets)

- Product List: header row is row 2 with an empty row 1; 7 `#DIV/0!` cells; ~20 rows missing barcode, cost or vendor.
- Warehouse addresses live in the old PDF script; enter them on the app's Settings page before sending POs.
- Product List's "Color Suffix Standards" table becomes a Note on import. Other stray cells (e.g. the UPC generator link) should be copied into Notes by hand.
- Decide field owners: Shopify owns product names, status and stock; Product MASTER owns cost, vendor, lead time, specs.
