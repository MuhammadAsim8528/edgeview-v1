# Working on EdgeView

Start with the [README](README.md), [architecture](EDGEVIEW_ARCHITECTURE.md),
and [operations and recovery guide](EDGEVIEW_OPERATIONS.md). The
[browser worksheet](browser/README.md) is a separate local-only build.

## Keep these guarantees

- Desktop binds to loopback. Preserve Host/Origin checks, CSP, request and
  upload limits, throttling, outbound URL and redirect checks, safe headers,
  credential masking and bounded redacted diagnostics.
- The browser worksheet does not upload user files, fingerprint devices,
  require an account, or add telemetry. Saving a workspace is opt-in.
- Preserve raw rows, source positions, exact amounts, and reviewed mapping
  semantics. Keep unknown values distinct from zero, country and company
  identity scoped, and filtered exports tied to the reviewed revision.
- Preserve raw provider evidence or a structured failure. Deterministic
  evidence checks decide what is trusted; weak new results never erase
  stronger history. Do not revive retired autonomous or outreach modules,
  or add a second persistence authority without a migration plan.
- Do not report success when a durable write fails. Keep recovery, rollback
  and backups intact. Never put secrets, customer data or runtime evidence
  in Git, test fixtures, logs or release artifacts.

## Change and verify

- Prefer a focused change. Use synthetic fixtures, isolated storage and no
  live providers for automated tests. Never test against an installed copy.
- Run checks appropriate to the change. Desktop release gates include
  `npm run check`, `npm run build`, `npm run test:release`,
  `npm run package:windows` and `npm run verify:package`.
- Production serves the built static frontend. Vite/HMR is opt-in for
  development only. Keep browser checks separate as documented in its guide.
- Report the exact build and checks that passed, unresolved findings and
  what was not tested. A candidate is not a published release.
