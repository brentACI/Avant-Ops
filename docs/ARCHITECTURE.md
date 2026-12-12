# Architecture

```
Browser ──> Identity-Aware Proxy (Google sign-in, avantclimbing.com only)
              │
              ▼
        Cloud Run: Next.js app (this repo)
              │  runs as its own service account, no key files
              ▼
        Google Sheets API ──> Avant Ops Database (read/write)
                         old Product MASTER + PO Tracker (read only, import)
        Shopify Admin API (GraphQL) ──> stock, orders, unit costs
        Gmail API (domain-wide delegation, send only) ──> report emails

Cloud Scheduler ──> Cloud Run job avant-ops-jobs (same image, `node jobs.cjs <job>`)
                    nightly Shopify sync, daily and weekly reports
```

## Layers

| Path | Role |
| --- | --- |
| `src/schema/db.ts` | The clean DB tables: Products, Vendors, PO Lines, Inventory Inputs, Shopify Inventory, Reports, Notes, COGS History, Settings, Change Log, Job Runs. |
| `src/schema/legacy.ts` | The old sheets' layouts, read only, for the import. |
| `src/lib/po.ts` | PO math (order qty, subtotal, landed cost, expected arrival). Computed, never stored. |
| `src/lib/migrate.ts` | Pure import plan: legacy records → DB records, totals check, cleanup warnings. |
| `src/lib/changelog.ts` | One Change Log row per changed field. |
| `src/lib/records.ts` | Save/create records with Change Log (and COGS History for products); settings with defaults. |
| `src/lib/inventory.ts` | Pure inventory math matching the old Snapshot tabs: ABC, days metrics, suggested orders. |
| `src/lib/kpis.ts` | Home screen KPIs. |
| `src/lib/shopify.ts` | Shopify client (retries, throttle pacing) and the queries ported from the old scripts. |
| `src/lib/reports.ts` | Pure daily/weekly report math and email HTML, same rules as the old scripts. |
| `src/lib/jobs/*` | The scheduled jobs (sync, reports) and `runJob`, which logs every run to the Job Runs tab. |
| `src/lib/track17.ts`, `src/lib/tracking.ts` | 17TRACK client (v2.4, webhook at `/api/tracking/17track` on the connector service) and the Shipment Tracking table: desk tickets and PO shipments. |
| `src/lib/qb-transactions.ts`, `src/lib/qb-api.ts` | Finance → Transactions: QuickBooks history as examples, uncategorized queue, suggestions (history, then Claude), approved category written back (the only QuickBooks write; Purchase and Deposit only). |
| `src/lib/cogs-sync.ts` | COGS vs Shopify unit cost comparison. |
| `src/lib/mail.ts` | Gmail sender (keyless domain-wide delegation). |
| `src/lib/services.ts`, `src/lib/demo-shopify.ts` | Shopify and mail for server code; a pretend store and outbox in demo mode. |
| `scripts/jobs.ts` | Entry point for the Cloud Run job, bundled to `dist/jobs.cjs` by `npm run build:jobs`. |
| `src/lib/memory-sheet.ts`, `src/lib/demo.ts` | In-memory sheet for tests and `npm run dev:demo`. Never used in production. |
| `src/lib/schema.ts` | Pure logic: match headers, parse rows, validate values. Unit tested. |
| `src/lib/sheets.ts` | `SheetsDb`: reads tables, creates tabs, appends rows and updates fields safely. Transport is swappable for tests. |
| `src/lib/user.ts` | Current user from the IAP header; domain check. |
| `src/app/**` | Screens (Next.js App Router, server components). |

## Safety rules for writes

1. Re-read the header row and resolve columns by header text, never by position.
2. Re-read the target row and confirm its identity columns (for PO Lines: the permanent Line ID) still match.
3. Confirm each changed field still holds the value the user saw; otherwise refuse (no silent overwrites).
4. Refuse writes to `readOnly` columns and enum values outside the allowed list.
5. Write all changed cells of the row in one request, then append to the Change Log.
6. Exception: `replaceRows` rewrites a whole table in one request, only for tables the app rebuilds
   from another source (Shopify Inventory). It still re-checks headers and validates every row.

## Known limits

- If someone edits the DB sheet by hand, the app still works (it finds columns by header), but the
  change isn't in the Change Log. Keep people on view access.
- Sign-in: in production the app checks IAP's signed token (`x-goog-iap-jwt-assertion`, src/lib/iap.ts):
  Google's signature, issuer, expiry and this service's audience. The plain email header must agree with it.
  Emergency switch if IAP ever changes its token: set `IAP_JWT=off` on the service (header only, as before).
