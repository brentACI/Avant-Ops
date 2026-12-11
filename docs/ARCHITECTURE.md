# Architecture

```
Browser ──> Identity-Aware Proxy (Google sign-in, avantclimbing.com only)
              │
              ▼
        Cloud Run: Next.js app (this repo)
              │  runs as its own service account, no key files
              ▼
        Google Sheets API ──> Product MASTER, Avant PO Tracker, Avant Inventory Snapshot
        Shopify Admin API (later phases)
```

## Layers

| Path | Role |
| --- | --- |
| `src/schema/tables.ts` | Every table the app touches: spreadsheet, tab, header row, columns, identity. |
| `src/lib/schema.ts` | Pure logic: match headers, parse rows, validate values. Unit tested. |
| `src/lib/sheets.ts` | `SheetsDb`: reads tables and writes single fields safely. Transport is swappable for tests. |
| `src/lib/user.ts` | Current user from the IAP header; domain check. |
| `src/app/**` | Screens (Next.js App Router, server components). |

## Safety rules for writes

1. Re-read the header row and resolve columns by header text, never by position.
2. Re-read the target row and confirm its identity columns (for PO Lines: PO # and SKU) still match.
   Rows move when the old "Create Draft POs" script inserts lines at the top.
3. Refuse writes to `readOnly` (formula) columns and enum values outside the allowed list.
4. Write exactly one range.

## Known limits

- Concurrent edits: two people editing the same cell is last-write-wins, as in the sheet itself.
- The IAP email header is trusted because Cloud Run only accepts traffic through IAP
  (`--no-allow-unauthenticated --iap`). Verifying the signed `x-goog-iap-jwt-assertion` is on the roadmap.
