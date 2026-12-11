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
        Shopify Admin API (later phases)
```

## Layers

| Path | Role |
| --- | --- |
| `src/schema/db.ts` | The clean DB tables: Products, Vendors, PO Lines, COGS History, Settings, Change Log. |
| `src/schema/legacy.ts` | The old sheets' layouts, read only, for the import. |
| `src/lib/po.ts` | PO math (order qty, subtotal, landed cost, expected arrival). Computed, never stored. |
| `src/lib/migrate.ts` | Pure import plan: legacy records → DB records, totals check, cleanup warnings. |
| `src/lib/changelog.ts` | One Change Log row per changed field. |
| `src/lib/records.ts` | Save/create records with Change Log (and COGS History for products); settings with defaults. |
| `src/lib/inventory.ts` | Pure inventory math matching the old Snapshot tabs: ABC, days metrics, suggested orders. |
| `src/lib/kpis.ts` | Home screen KPIs. |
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

## Known limits

- If someone edits the DB sheet by hand, the app still works (it finds columns by header), but the
  change isn't in the Change Log. Keep people on view access.
- The IAP email header is trusted because Cloud Run only accepts traffic through IAP
  (`--no-allow-unauthenticated --iap`). Verifying the signed `x-goog-iap-jwt-assertion` is on the roadmap.
