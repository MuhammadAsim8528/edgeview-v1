# Windows release candidate verification, 2026-12-20

Base commit 92d8030. Node 24.19.0 and npm 11.17.0 on Windows. All fixture data was synthetic. The release uses the included production build on loopback without a sign-in. Provider-backed enrichment requires credentials.

| Acceptance condition | Runtime implementation | Verification |
| --- | --- | --- |
| Preserve imported product lines, reject oversize text without partial persistence | server/routes/upload.ts, server/parsers.ts, server/text_parse_budget.ts | text_parse_budget.test.ts (17,432 rows), excel_parser_security.test.ts, release-smoke.mjs |
| Merge formatting aliases within a country, keep different parties, days and conflicting shipment references separate | shared/grouping.ts, server/company_identity.ts, FileViewer.tsx, server.ts | deduplication_regression.test.ts and the grouped upload in release-smoke.mjs |
| Keep country and company filters scoped to the file | server.ts and server/stats_router.ts | release-smoke.mjs (Niger and Nigeria, Alpha and Alpha Trading) |
| Verify contact claims and retain evidence through failure | server/v1_engine.ts, server/v1_identity.ts, server/job_manager.ts, server/contact_projection.ts | test:v1 including identity, contact, immutable run, blob and persistence checks |
| Deliver all selected rows and readable reports | safeFetch.ts, export_manager.ts, pdf_report.ts | export_paging_client.test.ts, contact_directory_export.test.ts (PDF text and CSV contents), release-smoke.mjs |
| Serve static assets locally and recover safely | server.ts, sqlite.ts, sqlite_persistence.ts, EdgeView.bat | release-smoke.mjs, backup-runtime.test.mjs, build-recovery.test.mjs, package-preservation.test.mjs, package-launch-check.test.mjs |

Shipment references are compared by field. Missing and present references remain separate. Without a reference, grouping requires a date and both parties. Equal reported totals retain the existing repeated-invoice convention. Ambiguous line values still require source review. Raw view preserves the lines.

The existing ExcelJS integration is retained with unzipper pinned to 0.12.5. Full and production npm audits reported six moderate findings through ExcelJS, glob and uuid. npm proposed a breaking ExcelJS downgrade. No forced downgrade was applied. Recheck advisories before wider distribution.

A local 100-request smoke at concurrency 12 recorded zero failures, 39 ms p95 and RSS from 119.4 to 122.8 MB on an empty isolated server. This measures health, companies and runtime state only. Live provider quality, interactive browser behavior and large warehouse capacity are outside this measurement.

For updates, stop EdgeView, run the documented backup procedure and retain the prior ZIP. Extract to a fresh writable folder, verify the manifest before first launch and keep runtime data outside the distribution. Restore a matching backup if rolling back. Never unpack over a running installation.

Chromium acceptance check on the production build: import three CSV lines for Alpha Co. in PK, Pakistan and AE, verify two shipments and the grouped footer count, turn grouping off and confirm the individual Rice line. In Contacts choose All companies and search for "Alpha Co, Pakistan". Only the Pakistan importer should appear. The default Researched filter excludes newly imported companies until a run exists.
