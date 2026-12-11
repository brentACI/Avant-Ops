# Avant Ops

Avant Climbing's internal operations app: purchase orders, reorder planning, product data and labels.

**Google Sheets is the database.** The Product MASTER, Avant PO Tracker and Avant Inventory Snapshot
sheets stay where they are and stay readable by anyone with access. This app replaces the Apps Script
menus that used to read and write them.

## Why this exists

The Apps Scripts found columns by header text and by fixed position, so renaming one header (on
2026-12-10, "Status" became a second "Last Updated") silently broke three automations. This app keeps
one schema for every table (`src/schema/tables.ts`). If a sheet stops matching it, the app refuses to
read or write and shows exactly which header is wrong.

## What's here today

- **PO Lines** (`/po`): every line from Master PO Lines, filtered by status. Read only for now.
- Safe Sheets data layer: header checks, row identity checks before writes, no writes to formula columns.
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
| `npm test` | Unit tests (no network, no real sheets) |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm run build` | Production build |

## Docs

- [docs/SETUP.md](docs/SETUP.md): one-time Google Cloud setup and deployment
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the pieces fit
- [docs/ROADMAP.md](docs/ROADMAP.md): phases and what each replaces
