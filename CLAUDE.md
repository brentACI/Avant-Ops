# Avant HQ (formerly Avant Ops)

Internal team app for Avant Climbing. Google Sheets is the database; this app is the interface.
Read README.md first, then docs/ARCHITECTURE.md.

@AGENTS.md

## Rules for working in this repo

- **Never address a sheet column by letter or position.** All reads and writes go through a
  `TableSchema` in `src/schema/db.ts` (the clean DB) or `src/schema/legacy.ts` (old sheets, read only) and `SheetsDb` in `src/lib/sheets.ts`. That's the whole
  point of the app: the old Apps Scripts broke whenever a header or column moved.
- If a sheet header changes on purpose, change `header` in `src/schema/db.ts` in the same PR.
  Never change a column `key`; code depends on it.
- Columns computed by sheet formulas are `readOnly: true`. Never write to them.
- Every write must use `SheetsDb.updateField` (or a new method built the same way): re-check headers,
  re-check the row's identity, then write one range.
- The sheets hold live business data. Tests use the in-memory `FakeSheet` transport (tests/sheets.test.ts),
  never the real sheets.
- Keep the UI plain and fast: server components, no client state unless a screen needs it.
- Before opening a PR: `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`.
- docs/ROADMAP.md is the plan. Update it when a phase ships.
