# OSS fit and benchmark decision — engineering foundation

This is an adoption decision record, not a claim that all current dependencies
are vulnerability-free, legally cleared, or suitable for every future workload.
The authoritative task evidence remains in `docs/ENGINEERING_LEDGER.json`.

## EV-R024 — Open-source reuse

Decision: reuse the existing mature runtime/build components and Node/Windows
capabilities; do not add a dependency merely to satisfy reuse or modularization.

Current examples:

| Capability | Existing choice | Fit assessment |
|---|---|---|
| React/Vite frontend | React 19, Vite | Already integrated and covered by production build; preserves existing UI and avoids a new framework. |
| Express backend | Express 4 | Existing domain routers and middleware contracts; no replacement needed for the verified modularization. |
| Local request throttling | express-rate-limit 8.7.6 | CodeQL-recommended, MIT, Node >=16 and Express >=4.11 compatible; small transitive footprint. Replaces the custom bucket implementation while preserving the three local limits and response contract. |
| Document/report formats | pdfkit, docx, ExcelJS, JSZip | Existing format writers/parsers and reopen/round-trip tests; no measured benefit from introducing parallel writers. |
| Operational storage today | sql.js | Existing persistence and recovery contracts; known scaling limits remain explicit and are not hidden by reuse. |
| Disk-backed candidate | Node built-in SQLite on Node 24 | No native package/install cost; measured synthetic disk candidate exists outside production startup. Not selected as the operational store. |
| Credential protection | Windows CurrentUser DPAPI through .NET | Uses the operating system primitive rather than a new cryptographic implementation; scoped to the supported Windows runtime. |
| SBOM | npm's supported CycloneDX command | Reuses the package manager's supported generator; no extra inventory library. Limitations are recorded in `docs/OSS_INVENTORY.md`. |

License, maintenance, advisory, compatibility, footprint and measured-benefit
checks must precede any future adoption. `docs/OSS_INVENTORY.md` and
`docs/DEPENDENCY_SECURITY.md` retain current metadata and unresolved findings;
this record is not legal clearance or a clean security audit.

DuckDB/Parquet remains only a candidate for future analytical workloads. It has
not been installed or benchmarked in this checkout. No paid service, hosted
provider, autonomous planner, or new orchestration framework is introduced.

## EV-R025 — Library benchmarking

Authoritative benchmark method and historical results are in
`docs/STORAGE_FOUNDATION.md`. A fresh synthetic 100,000-row run was repeated on
2026-12-25, Windows, Node v24.19.0:

| Engine/candidate | Persisted rows | Ingest | Warm filtered query | Peak RSS | Store bytes including WAL | Stream/serialize |
|---|---:|---:|---:|---:|---:|---:|
| Node built-in SQLite disk candidate | 100,000 | 39.411 s | 64.442 ms (10 rows) | 109.586 MiB | 42,664,152 | 0.846 s; 118,210 rows/s |

The run used a unique temporary store, read no customer data or credentials,
and closed and removed the store afterward. It is one warm synthetic run with a
serialization sink, not a live-application, cold-cache, concurrent, disk-export,
or production-scale benchmark. Historical one-million-row results are recorded
in `docs/STORAGE_FOUNDATION.md`; no new million-row run was needed for this
bounded requirement check.

An independent reviewer repeated the 100k fixture on the same runtime: ingest
46.741 s, warm query 87.060 ms, stream 2.053 s (48,712 rows/s), peak RSS
95.805 MiB, with the same 42,664,152 store bytes and all 100,000 rows persisted.
Timing/RSS variance is expected; the independent run also cleaned up its store.

Decision: retain the current operational store and the separate disk candidate;
do not select DuckDB/Parquet or migrate production based on this result. Before
engine selection, benchmark the actual Windows target with representative data,
repeated cold/warm runs, concurrent workloads, interrupted recovery, packaging,
and Parquet/DuckDB measurements under an evidence-based dependency assessment.
