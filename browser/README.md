# EdgeView local browser worksheet (first slice)

This is a separate static, no-signup, session-only worksheet for reviewing UTF-8 CSV or TSV trade records. It deliberately does not replace the desktop EdgeView application. No user dataset, account, installation ID, hardware fingerprint, analytics event, or API credential is sent anywhere by this worksheet.

## Boundary audit (release candidate a3913529)

- Desktop EdgeView is local-first but is not a browser-only compute engine. Its React client makes requests to the local Express backend; the upload route receives file bytes into local memory, parses data and persists raw rows and reviewed interpretation in local JSON/SQLite. The server rejects non-loopback hosts/origins. Provider/enrichment functionality may have its own network boundary. Hosting the current desktop frontend unchanged as a public static app would not make that API/data flow browser-only.
- This worksheet has a distinct entry, package lock, static output and CI workflow. It does not import the desktop app/store, upload routes, persistence, providers, analytics or account handling. It imports only the desktop's browser-safe pure `server/grouping.ts` for exact financial aggregation and uses [Papa Parse](https://www.papaparse.com/docs) (MIT) for robust CSV parsing. No alternative monetary grouping algorithm is introduced.
- The file picker gives a local File to a dedicated [Web Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API). Parsing, mapping, grouping, filtering and derived CSV generation occur in that worker. The page receives a 50-row projection, counts and local Blob downloads; it retains the original File solely for byte-exact original download. No form submission, fetch, IndexedDB, localStorage, cookies, telemetry or service worker is required. Cancel/clear terminates the worker and clears the working view and file reference. Browser memory management is not secure physical erasure; the original file and downloads are not deleted.
- An explicit reviewed source column, currency and line-vs-repeated-document meaning is required before interpreting amounts. Unknown/non-USD, conflicting and undocumented values remain Needs review. Derived grouping retains source indices; country/importer filters are exact (case-insensitive), products use contains. The export uses the worker's current filtered view token; a draft filter/mapping cannot silently export stale scope.
- The original download remains byte-exact, even if source text includes spreadsheet formulas; the UI warns before using untrusted original data in a spreadsheet. Derived CSV escapes formula-like cells.

## Limits and supported behavior

- UTF-8 CSV/TSV only, 10 MiB maximum, at most 20,000 rows, 160 columns, 500,000 cells, and 16,384 characters per cell. Original unique nonempty headings are mandatory; malformed quoting, inconsistent row widths, binary/invalid UTF-8 and reserved headings are rejected.
- Session-only and volatile. No durable offline persistence, cross-tab synchronization, XLSX/DBF/NVL/DOCX parsing, historical FX conversion, contact enrichment, AI, account sync, dashboard parity, or enterprise capacity guarantee is claimed. The initial HTML, stylesheet and worker bundle must load. Later IndexedDB or OPFS work would need an explicit opt-in, quota/eviction, migration, crash recovery, encrypted-at-rest decision and erase tests; avoid collecting hardware IDs.
- The static origin receives ordinary asset requests, not selected file contents. The operating system, malicious browser extensions, and compromised hosting/script integrity remain separate trust boundaries.

## Build and independently verify

From the repository root:

```sh
cd browser
npm ci --ignore-scripts
npm audit --omit=dev --audit-level=high
npm run typecheck
npm test
npm run build
npx playwright install --with-deps chromium --only-shell
npm run test:browser
```

Only the separate `browser/dist/` static output should be served. Do not serve the desktop repository, datasets, database, logs, credentials or generated exports. A dedicated origin without third-party scripts or a pre-existing service worker is recommended. `public/_headers` provides the required CSP and security headers for hosts supporting that convention; verify equivalent HTTP headers on every asset, including worker responses, on other hosts. A document CSP meta tag is also included as defense in depth. In particular, [connect-src 'none'](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/connect-src) must be enforced for the worker, not just the HTML document. Deployment is not part of this slice.

The Chromium smoke test starts its own static-only loopback server, allows only known GET assets, blocks every other browser request, uses synthetic source data, verifies exact line/header results and filtered export, compares downloaded original bytes, rejects oversized/malformed inputs, and tests clear/cancel and the CSP network block. The dedicated GitHub workflow does not publish artifacts or deploy anything.
