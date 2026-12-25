# Dependency compatibility

EdgeView declares one supported Node.js baseline in `package.json`:

```text
node >=22.13.0
```

The Windows launcher rejects older runtimes before installing dependencies or
starting the server. `npm run doctor` reports the same requirement. README and
operations guidance use this baseline; the former Node.js 20 claim is retired.

## Why 22.13.0

The baseline is the lowest Node 22 release that satisfies every locked
dependency's declared `engines.node` range and provides the runtime APIs used by
the application and tests:

- ESLint 10 and its shared configuration packages accept `^20.19.0 || ^22.13.0 || >=24`.
- `@vitejs/plugin-react` 5.2 requires `^20.19.0 || >=22.12.0`.
- The application uses unflagged `node:sqlite` (available from Node 22.13) and
  `Promise.withResolvers` (Node 22.0+).

## Verification boundary

`server/tests/dependency_compatibility_invariants.test.ts` is registered in
`npm run test:v1`. It verifies:

- `package.json` and the lockfile root declare the same `engines.node` range as
  the shared launcher/doctor helper.
- All 305 locked packages that declare `engines.node` accept both the minimum
  `22.13.0` baseline and the tested `24.19.0` runtime.
- README, operations guidance, the Windows launcher, `doctor`, CI, and the Docker
  QA image agree on the baseline, with no remaining Node.js 20 launch claim.
- The Windows package ships both runtime compatibility scripts used by the
  launcher and doctor, verified in both staged and ZIP-extracted packages.
- The matrix check resolves the pinned `semver@6.3.2` already locked as a
  production transitive dependency through `@vitejs/plugin-react` and
  `@babel/core`; no new package was added for compatibility checking.

Local release gates were executed on Windows with Node.js 24.19.0. CI pins
Node.js 24 and the Docker QA image pins `node:24-bookworm-slim`. Node 22.13.0 is
verified against dependency engine declarations, not executed as a second
runtime; do not describe it as runtime-tested until that run exists.

## Compatibility limits

- This policy is a Node.js version boundary, not a claim that every future Node
  release is certified. Re-run the invariant check and release gates when
  dependencies or the runtime change.
- The Docker image is a Linux QA environment, not the Windows desktop runtime or
  a clean-machine installer.
- Unsupported Node versions fail early with `EDGEVIEW_UNSUPPORTED_NODE`; the
  launcher does not attempt an unsupported dependency install or build. Version
  checks require a release version triple, so a prerelease such as
  `22.13.0-rc.1` is rejected even when its numeric components meet the minimum.
