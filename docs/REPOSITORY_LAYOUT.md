# Repository organization

EdgeView keeps executable entry points, current orientation documents and
historical snapshots in distinct locations so packaging and future maintenance
do not confuse them.

## Top-level layout

| Path | Purpose |
|---|---|
| `server.ts`, `server/`, `shared/` | Node/Express entrypoint, domain routers, storage, V1 engine, bounded providers and shared domain contracts. |
| `server/routes/` | Domain Express Routers for health, files, companies, settings, research, runtime, exports, logs, reports, countries and uploads. |
| `src/`, `public/`, `index.html` | React browser application, public assets and Vite entry document. |
| `scripts/` | Build, launch, packaging, backup, QA and documented manual maintenance commands. |
| `docs/` | Current requirements, execution guides, ledger, architecture references and operational notes. |
| `docs/audits/` | Historical point-in-time audit and verification snapshots, preserved for traceability only. |
| `assets/` | Source branding assets such as the Windows icon. |
| `.github/` | CI workflow definitions. |
| Root config/launcher files | `package.json`, lockfile, TypeScript/Vite/ESLint config, `Dockerfile`, `EdgeView.bat`, `metadata.json`, `.env.example`, `LICENSE`, ignore files. |
| Root durable docs | `README.md`, `AGENTS.md`, `EDGEVIEW_ARCHITECTURE.md`, `EDGEVIEW_OPERATIONS.md`. |

## Authority and history

- `docs/ENGINEERING_LEDGER.json` is the sole authoritative engineering task and
  verification ledger.
- `docs/audits/` files are historical snapshots, not competing task authorities.
- `docs/LEGACY_ARCHIVE_MANIFEST.md` and `docs/RETIRED_PROVIDER_SOURCE.json`
  describe retired pre-V1 material. Archived legacy code is never restored into
  active source paths.
- `docs/HISTORICAL_CONTEXT.md` records the durable recovery trail and authority
  boundaries without replacing the ledger.
- `docs/requirements-tracker.html` is local review notes only; it is not a
  second ledger.

## Generated and excluded paths

Runtime data, credentials, caches and generated artifacts are not tracked source:
`dist/`, `node_modules/`, `data/`, `uploads/`, `logs/`, `backups/`, `snapshots/`,
`.test-cache/`, `.npm-cache/`, `.archive/`, `config.json`, `.env*` (except the
blank `.env.example`), `edgeview.db*` and `edgeview_db.json`. Packaging excludes
sensitive/runtime paths and `server/tests/`; it includes the durable root docs,
source/config entry files and the documentation tree under `docs/` (including
historical snapshots).
