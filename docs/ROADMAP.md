# Roadmap

Each phase replaces an Apps Script menu only after the app version has handled real work.

| Phase | Delivers | Replaces | Status |
| --- | --- | --- | --- |
| 0. Foundation | Schema-checked Sheets layer, IAP sign-in, PO Lines list | – | Done |
| 1. Deploy | Cloud Run + IAP live for Brent, auto-deploy on merge | – | Done (2026-12-10) |
| 2. Clean DB + PO editor | Avant Ops Database sheet, import with totals check, PO editor with Change Log | Master PO Lines, manual edits | Built, awaiting import |
| 3. Reorder | US/NL snapshot with suggested quantities → create Draft PO lines | "Create Draft POs" menu | Planned |
| 4. PO/RFQ PDFs | Pick a PO, preview, download PDF (costs hidden for RFQ) | PO Automations project | Planned |
| 5. Products & COGS | Edit product/vendor data with validation, COGS history, Shopify cost sync | Label Generator COGS menus | Planned |
| 6. Labels | Case labels, unit barcodes, OTW upload file, drawn in-app (no outside barcode APIs) | Label Generator label menus | Planned |
| 2b. Order changes | Customer add/remove/swap/cancel requests as tickets; auto-done in Shopify within guardrails (windows, caps, stock, paid, unfulfilled), approve/undo, reply marked sent | Manual Shopify order edits | Built, awaiting Shopify app setup |
| 7. Scheduled jobs | Inventory/sales refresh and sales emails on Cloud Scheduler | Shopify Daily Automations | Planned |

## Later

- Custom address (for example ops.avantclimbing.com) instead of the default Cloud Run URL. Needs a DNS record and a check that Cloud Run custom domains work with IAP.
- Verify the signed IAP JWT (`x-goog-iap-jwt-assertion`) instead of trusting the email header.

## Data cleanup (parallel, in the sheets)

- Product List: header row is row 2 with an empty row 1; 7 `#DIV/0!` cells; ~20 rows missing barcode, cost or vendor.
- Warehouse addresses live in the old PDF script; enter them in the DB's Settings tab before Phase 4.
- Decide field owners: Shopify owns product names, status and stock; Product MASTER owns cost, vendor, lead time, specs.
