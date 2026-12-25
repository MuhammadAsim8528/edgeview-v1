# Historical context recovery

This document records the durable recovery trail for EdgeView V1 without
replacing the authoritative ledger.

## Starting points

- Pre-V1 legacy archive baseline: `fa7fcda` (manifest and per-file hashes in
  `docs/LEGACY_ARCHIVE_MANIFEST.md`).
- Local historical archive (gitignored; not present in every checkout):
  `.archive/edgeview-pre-v1-legacy-2026-10-19.zip`, archive SHA-256 recorded in
  `docs/LEGACY_ARCHIVE_MANIFEST.md` and here as
  `16df37792decac386c420334440c64b4fc385de300b804e006c98bd94fec3fc6`.
  Recompute the digest only when the archive exists; it is recovery material
  only: never import, bulk-restore or treat archived subsystems as unfinished
  V1 features.
- Remediation baseline recorded in the ledger: `f2fa822`; active branch
  `integration/v1-release`.

## Authority and historical snapshots

- `docs/ENGINEERING_LEDGER.json` is the sole current task/evidence authority.
- `docs/MASTER_REQUIREMENTS.md` is the single numbered requirement inventory;
  `docs/REQUIREMENTS_TRACEABILITY.json` is derived from ledger ownership.
- `docs/audits/` contains point-in-time audit/verification snapshots retained
  for traceability only, not current acceptance.
- `AGENTS.md`, `EDGEVIEW_ARCHITECTURE.md` and `EDGEVIEW_OPERATIONS.md` describe
  the active product boundary and runtime behavior.

## Known gaps and caution

- Earlier cancelled subagent audits (four recorded in ledger resource notes) did
  not report findings; those findings are not independently confirmed.
- Old session threads, local package copies and historical reports are context
  leads only. Recover claims from repository code, manifests or ledger evidence,
  never from memory alone.
- No confidential customer records, credentials or provider secrets are copied
  into recovery notes.

## Recovery procedure

1. Run `git rev-parse HEAD`, `git status --short --branch` and recent `git log`
   to establish actual state without resetting or rewriting history.
2. Read `AGENTS.md`, `docs/ENGINEERING_LEDGER.json`,
   `docs/MASTER_REQUIREMENTS.md`, `docs/CANONICAL_LEDGER.md` and the current
   requirement's mapped task before acting.
3. Prefer targeted code/test inspection over repeating broad historical audits.
4. Preserve owner worktree edits, archives, runtime data and credentials, plus
   contributor attribution, preserving history without rewriting it.
5. Record new evidence in the ledger and push only accepted, scanned,
   fast-forward integration commits.
