# Avant Ops

Avant Climbing's internal operations app: purchase orders, reorder planning, product data and labels.

**Google Sheets is the database.** All data lives in one clean spreadsheet, the **Avant Ops Database**
(owned by the avantclimbing.com Workspace): one tab per table, headers in row 1, plain values, no
formulas or scripts. The app is the only writer; people can view, filter and export it. The old
Product MASTER and PO Tracker sheets are read once by the import at `/admin/import` and otherwise left
alone until they're retired.

## Why this exists

The Apps Scripts found columns by header text and by fixed position, so renaming one header (on
2026-12-10, "Status" became a second "Last Updated") silently broke three automations. This app keeps
one schema for every table (`src/schema/db.ts`). If a sheet stops matching it, the app refuses to
read or write and shows exactly which header is wrong.

## What's here today

- **PO Lines** (`/po`): every PO line, filtered by status, with totals calculated by the app.
- **PO editor** (`/po/<number>`): edit status, quantities, costs, lead time, ship method and notes per line,
  or set the whole PO's status. Every save stamps Last Updated / Updated By and is written to the Change Log.
- **New PO** (`/po/new`) and **Add lines**: pick a vendor, enter US/NL/office quantities, get Draft lines with
  the product's current cost, barcodes, lead time and estimated shipping.
- **Printable PO and RFQ** (`/po/<number>/print`): branded document; Print / Save as PDF from the browser.
  The RFQ hides costs.
- **Reorder** (`/reorder`): stock and 90-day sales per warehouse (from the Inventory Sync sheet), open POs,
  and suggested quantities in whole cases; selected lines become one Draft PO per vendor.
- **Products** and **Vendors**: search, edit and create. A COGS change is also written to COGS History.
- **Notes** (`/notes`): brand standards, how-tos and reference info (the stuff that used to sit in stray
  sheet cells), searchable and stored in the DB's Notes tab. The import turns the reference rows under the
  old Product List into a note.
- **Settings**: company details, ship-to addresses, PO terms and reorder rules.
- **Order changes** (`/changes`): customer requests to add, remove or swap products, or cancel an order,
  as tickets. A request that passes every guardrail (set at `/changes/settings`: auto-approve on/off,
  separate edit and cancel windows in hours, optional price caps) is done in Shopify right away and
  Shopify emails the customer; others wait for Approve. Edits can be undone. The reply stays open until
  marked sent. Needs the Shopify app from docs/SETUP.md, section 6.
- **Import** (`/admin/import`): one-time copy from the old sheets with a totals check and a list of
  everything it cleaned up. Runs only into an empty DB.
- Safe Sheets data layer: header checks, row identity checks and conflict checks before writes.
- Google sign-in through Identity-Aware Proxy, limited to avantclimbing.com accounts.

See [docs/ROADMAP.md](docs/ROADMAP.md) for what comes next.

## Run it locally

```bash
npm install
cp .env.example .env.local        # then set DEV_USER_EMAIL
gcloud auth application-default login --scopes=https://www.googleapis.com/auth/spreadsheets,https://www.googleapis.com/auth/cloud-platform
npm run dev                        # http://localhost:3000
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Local dev server |
| `npm run dev:demo` | Local dev server with built-in sample data (no Google access needed) |
| `npm test` | Unit tests (no network, no real sheets) |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm run build` | Production build |

## Docs

- [docs/SETUP.md](docs/SETUP.md): one-time Google Cloud setup and deployment
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the pieces fit
- [docs/ROADMAP.md](docs/ROADMAP.md): phases and what each replaces
