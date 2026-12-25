# Dependency security

This document records the current dependency-security baseline and its regression
checks. `docs/ENGINEERING_LEDGER.json` remains the task and verification
authority. This baseline does not claim that every dependency is patched, that
all advisories are eliminated, or that attribution/legal review is complete.

## Automated gates

The release workflow (`.github/workflows/ci.yml`) installs with
`npm ci --ignore-scripts`, runs `node scripts/audit-git-secrets.mjs`, and runs the
production dependency gate `npm audit --omit=dev --audit-level=high`. Release
packaging also generates the production CycloneDX SBOM with
`node scripts/generate-sbom.mjs`. Do not suppress or weaken a failing gate to
produce a clean report.

Reproduced locally on 2026-12-24:

- `npm audit --json` exited 1 with two moderate findings, zero high, critical,
  low or info findings across 512 dependency entries (280 production, 126
  development, 107 optional). `npm audit` exits non-zero when any advisory is
  reported, including moderate findings.
- `npm audit --omit=dev --audit-level=high --json` and
  `npm audit --omit=dev --audit-level=high` exited 0 while still reporting the
  same two moderate findings. The high/critical release gate therefore passes,
  but the report is not clean.

## Targeted rate-limit adoption (2026-12-25)

`express-rate-limit@8.7.6` is the CodeQL-recommended middleware for the existing
local request buckets. It is pinned with an exact version and integrity metadata,
uses the MIT license, supports Node >=16 and Express >=4.11 (compatible with the
current Node >=22.13 and Express 4 runtime), and adds the small `debug`/`ms` and
`ip-address` transitive packages. Its three fixed-key buckets preserve the local
12/minute model-discovery, 600/minute read and 120/minute mutation contracts;
health checks remain exempt. The adoption is for an evidenced missing-throttle
finding, not a speculative framework change. Local tests cover aliases, exact
limits and `LOCAL_RATE_LIMITED` responses; hosted CodeQL clearance is separate.

The lock now has 516 non-root entries. The production SBOM has 324 components.
`npm audit --omit=dev --audit-level=high` still exits 0 with the same two
moderate UUID/ExcelJS findings and zero high/critical; no clean-audit claim is
made.

## Current advisory triage

| Advisory | Dependency path | Severity | Disposition |
|---|---|---|---|
| GHSA-w5hq-g745-h8pq | `exceljs@4.4.0` -> `uuid@8.3.2` | moderate | Not patched; affected API not reached in reviewed paths |

The advisory describes a missing buffer bounds check in `uuid` v3/v5/v6 when a
caller supplies a custom buffer, affecting `uuid <11.1.1`. ExcelJS 4.4.0 declares
`uuid ^8.3.0`, so the lock resolves `uuid@8.3.2`. Repository code under `server`,
`shared`, `src` and `scripts` does not import `uuid` directly. The installed
ExcelJS source imports only `{v4: uuidv4}` from `uuid` in
`lib/xlsx/xform/sheet/cf-ext/cf-rule-ext-xform.js` and calls `uuidv4()`; those
reviewed calls do not reach the affected v3/v5/v6 custom-buffer directory. This is
a reachability assessment, not a patch, and must be reassessed whenever ExcelJS,
`uuid` or ExcelJS call sites change.

`npm audit` offers only `exceljs@3.4.0` as a fix, a semver-major downgrade. The
forced downgrade and an unreviewed major `uuid` override are not applied. The
broader dependency remediation record remains in `EV-DEP-001` and is not claimed
closed here.

## Lockfile integrity

Before this baseline, 180 of 512 non-root entries in `package-lock.json` had
neither a `resolved` tarball URL nor an `integrity` hash. On 2026-12-24 those
entries were backfilled from registry metadata for the exact already-locked
versions, without changing package versions, dependency ranges or overrides. All
512 non-root entries now record a `registry.npmjs.org` tarball and `sha512-`
integrity hash. `server/tests/dependency_security_invariants.test.ts` rejects a
lockfile entry that loses either field.

## License and SBOM inventory

On 2026-12-25, `node scripts/generate-sbom.mjs` produced 324 production
components after the targeted middleware adoption. `docs/OSS_INVENTORY.md` records the current license-metadata table and
the unresolved metadata cases: `busboy@1.6.0`, `duck@0.1.12`, `png-js@1.1.0` and
`streamsearch@1.1.0` lack license metadata in the generated SBOM. Installed
LICENSE files were inspected for evidence (MIT for busboy, png-js and
streamsearch; `duck` declares `BSD` with 3-clause BSD text). Lightning CSS 1.32.0
and its platform packages carry MPL-2.0 metadata and remain flagged for
distribution/license review. Inspecting metadata is not legal clearance.

## Review triggers

Rerun the full and production audits, the lockfile integrity check, the SBOM
generator and the dependency-security invariant test whenever manifests or the
lockfile change, before a release, and periodically while an advisory remains
unpatched. Keep moderate findings visible even while the high-severity gate
passes.
