# Canonical engineering ledger

`docs/ENGINEERING_LEDGER.json` is the sole authoritative engineering task and
verification ledger. Traceability reports and tracker notes are derived or local
review aids, never a second ledger.

## Schema version 2

- Top-level schema version is `2`.
- Every task declares `requirement_ids` as an array of zero or more IDs matching
  `EV-R001` through `EV-R397`. Legacy remediation tasks without a directly owned
  numbered requirement carry an empty array; they are not silently assigned.
- Each numbered requirement ID may be owned by at most one ledger task, and a
  task cannot repeat the same ID. Explicit ownership is stored in the ledger
  task, not in a generator-side mapping table.
- Task `status` uses the declared status vocabulary. `verified` requires no
  blockers, all acceptance criteria marked `verified`, non-empty verification
  evidence, and a passing `criterion_evidence` result for each criterion whose
  test file exists and whose commit is listed on the task.
- Task commit references are canonical full 40-character SHAs with optional
  annotations; duplicate hashes and duplicate verification evidence are rejected.
- Top-level decisions, ambiguities and agent roles have unique IDs/roles.

## Enforcement

`node scripts/ledger-validator.mjs` validates both the real ledger and mutation
fixtures. `npm run requirements:trace` derives
`docs/REQUIREMENTS_TRACEABILITY.json` from the 397-item single inventory and each
ledger task's `requirement_ids`; `--check` rejects stale derived output.
`server/tests/requirements_invariants.test.ts` enforces inventory completeness,
checkbox/status consistency, explicit one-owner mapping, generated freshness and
the pending/verified/blocked/open derivation rules.
