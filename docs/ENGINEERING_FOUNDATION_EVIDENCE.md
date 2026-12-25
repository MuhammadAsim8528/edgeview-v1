# Engineering foundation evidence

This file records the current engineering-foundation acceptance evidence without
replacing `docs/ENGINEERING_LEDGER.json`, which remains the sole task authority.

## EV-R020 — CI pipeline

- Implementation: `6096683eb6f7d979637364746103ce35529f2902`
- Hosted run: `51650960057` — Windows verify and Docker QA passed; non-tag publish skipped.
- Evidence commit: `659639191a6c4c0f30e64cfb74fc7e77f4018839`
- Fixed Windows CRLF-vs-LF traceability freshness comparison while preserving content-drift failure.

## EV-R021 — Backend modularization

- Implementation: `ba86a6cacb1b49c9b8f8e5a0218f29a327165732`
- Hosted run: `51705280811` — Windows verify and Docker QA passed; non-tag publish skipped.
- Evidence commit: `db4b78e4ecf2c06dee1fca1ad80d95d1b9278c59`
- `server.ts` is an entrypoint with domain routers under `server/routes/`.
- Independent route-equivalence review passed; exact method/path inventory is guarded.

## EV-R022 — Frontend modularization

- Implementation: `a4a8f444bc685d008dc5fa624d1978e4bc7ebb81`
- Hosted run: `51708304441` — Windows verify and Docker QA passed; non-tag publish skipped.
- Evidence commit: `9f95bb380a6df6152fed7b84f8afec250b910dd5`
- App shares its hook-local store through props to extracted workspaces/modal.
- The initial independent-store defect was independently rejected before acceptance.

## Current QA and limits

- Isolated local QA: `http://127.0.0.1:3902`
- Current QA candidate: `ebbd39c774a06bfcfa49d91ae00d34aee0d20e01`
- Runtime: PID `28300`, production backend/static frontend, build `c3b8957666f3fc853aa1d615f1f8f1de42de813c51a80a2e0cb7948ea13d5f49`.
- Storage: separate QA config, JSON persistence, operational DB and V1 evidence paths; all provider keys blank. Five built-in sample datasets remain isolated/in-memory; sample reseeding is disabled, which is not a zero-sample-data claim.
- This URL is separate from the owner's existing installation and is not a public deployment.
- Interactive browser visual QA, confidential-data reconciliation and tag publication are not claimed.
- Hosted evidence applies to the exact implementation commits above, not to later documentation or requirement candidates.
