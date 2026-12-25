# Production dependency inventory

`node scripts/generate-sbom.mjs` invokes npm's supported offline, lock-derived
CycloneDX generator. No new inventory library, schema or cryptographic algorithm
is introduced. The output is `outputs/EdgeView-V1-Windows.zip.sbom.cdx.json` beside
the package (outside the checkout). CI uploads it with the ZIP/checksum and the
version-tag workflow attaches it to a release.

The adapter validates canonical package URL/version rather than display name:
npm can label the root with the checkout directory name. It preserves the original
standard tool output. Invalid output/command failure does not replace an existing
inventory. Tests cover those failures and a legitimate differing display name.

## Scope and limitations

This is a pre-build npm production-lock inventory, including platform-optional
dependencies. It is not a byte-exact list of bundled JavaScript, a Windows-only
installed dependency list, a vulnerability scan, a complete attribution bundle,
or an inventory of Node/npm/Windows/container base images. No secrets, local
research documents, database rows or provider payloads are inputs. npm is invoked
offline with bounded output/deadline and credential-named env values removed.

Local generation on 2026-12-25 produced 324 production components after the
CodeQL-recommended `express-rate-limit@8.7.6` adoption, with license metadata counts:

| License metadata | Components |
|---|---:|
| MIT | 274 |
| ISC | 16 |
| MPL-2.0 | 12 |
| Apache-2.0 | 5 |
| BSD-2-Clause | 5 |
| BSD-3-Clause | 5 |
| 0BSD | 1 |
| BlueOak-1.0.0 | 1 |
| CC-BY-4.0 | 1 |
| Missing | 4 |

`package-lock.json` has 516 non-root entries (including production, development
and optional packages). Its license fields are missing for three packages:
`busboy@1.6.0`, `png-js@1.1.0` and `streamsearch@1.1.0`. `duck@0.1.12` records
`BSD` in the lockfile but is the fourth component missing license metadata in
the generated SBOM. Installed LICENSE files were inspected: busboy, png-js and
streamsearch carry MIT license text; duck's package metadata says `BSD` and its
installed LICENSE carries 3-clause BSD text. Missing npm metadata does not
establish that these packages have no license; record evidence before final
attribution approval. No legal clearance is claimed.

Lightning CSS 1.32.0 and its eleven platform packages carry MPL-2.0 metadata
(twelve components total across the production SBOM); flag these for
distribution/license review. This work did not newly adopt them. Other metadata
flagged in the full lockfile: `caniuse-lite` CC-BY-4.0, `jszip`
`(MIT OR GPL-3.0-or-later)`, `pako` `(MIT AND Zlib)` and `duck` `BSD`. Review
these before distribution; do not treat inventory generation as a legal review.

Keep adoption decisions separate: upstream repository, version/commit, license,
purpose, integration choice, local modifications, security and test consequences.
Generating an SBOM does not complete that per-subsystem review or the clean-machine
Windows packaging gate.

Dependency security status on 2026-12-24: see `docs/DEPENDENCY_SECURITY.md`. The
full `npm audit --json` reported two moderate findings and zero high, critical,
low or info findings; the production gate
`npm audit --omit=dev --audit-level=high` exited 0 while still reporting the
`uuid <11.1.1` advisory (GHSA-w5hq-g745-h8pq) through `exceljs@4.4.0`. The
advisory affects `uuid` v3/v5/v6 when a caller supplies a custom buffer; the
reviewed ExcelJS source calls only `uuid` v4 and repository code does not import
`uuid`. This is not marked patched, and npm's suggested forced downgrade to
`exceljs@3.4.0` was not applied. All 516 non-root `package-lock.json` entries now
carry a registry tarball URL and sha512 integrity hash, enforced by
`server/tests/dependency_security_invariants.test.ts`.
