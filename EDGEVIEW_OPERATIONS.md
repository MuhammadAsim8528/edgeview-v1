# EdgeView V1 operations guide

## Supported workstation launch

1. Double-click the **EdgeView** desktop shortcut.
2. Keep the launcher window open while EdgeView is running.
3. The launcher opens `http://127.0.0.1:3901` only after the health endpoint responds.
4. Close the launcher window or press `Ctrl+C` to stop EdgeView.

The first launch may install Node dependencies. Normal launches are fast: the launcher skips the build when sources have not changed. If application source changed, it rebuilds before starting so the desktop shortcut always serves the current local code.

Dependency installation is considered complete only after npm succeeds and the
required package versions match the lockfile. A completion marker is tied to the
package/lock contents, operating system, CPU architecture and Node major version.
Interrupted installs, changed dependencies and missing packages trigger a retry;
the mere existence of `node_modules` is not sufficient. First launch still needs
Internet access and Node/npm; this is not an offline executable. Dependency
installation does not run lifecycle scripts. Security auditing runs separately,
not as a hidden extra step on every launch.

If EdgeView is already healthy on port 3901, a second shortcut click opens the existing instance and exits immediately instead of attempting a conflicting second server.

## Normal workflow

1. Open or upload the trade file. Review the parsed row count, original headings, and country/importer scope.
2. Review the amount mapping before using totals. Leave unknown currency or amount meaning unresolved; blank is not zero.
3. Inspect the record and underlying source rows. Save it to history if it needs to survive a restart.
4. Reconcile the selected view and its export. Use raw export for original headings and values, or view export for the reviewed selection and grouping.
5. If needed, use Contacts to enrich a selected importer or subset. The persistent job continues after a browser refresh; reopen EdgeView and use **View Intelligence** for the evidence, failures and timeline.

## Explicit DBF input limits

Standard `.dbf` imports accept the bounded dBASE III-compatible `0x03` subset with C/N/D/L fields, explicitly marked Windows-1252 or unmarked ASCII. Header, physical row counts, widths, deletion flags and active fixed numeric values must be valid; malformed or unsupported files are rejected as a whole, not partially imported. Physical rows (including deleted) count toward the 100,000-row, 512-column and 2,000,000 materialized-cell limits. For unsupported formats or encodings, export UTF-8 CSV in the original source software. The separate legacy NVL heuristic is unchanged; this does not establish compatibility with any specific supplier format.

## Evidence interpretation

- An empty contact field means no usable public value was extracted from retained evidence; it does not prove the information does not exist.
- Directory and trade-platform results remain visible as captured evidence but should not be presented as the company's official site without identity support.
- Multiple emails, phones, addresses, and leaders may be retained. The UI should not collapse the evidence set to only one value.
- Job completion means every in-scope company reached a terminal research state. It does not mean every company has a public email or telephone.

## Provider configuration

The production V1 allowlist is Serper, Hunter, Groq, and NVIDIA NIM. All other configured providers are disabled. Keep secrets in the local `config.json`; the Windows source package intentionally excludes it, the database, uploaded files, logs, and raw run data.

Never paste API keys into documentation, screenshots, bug reports, or source control.

Settings, databases and the health endpoint share the executable-first EdgeView
application root. An unrelated launch working directory cannot supply its own
`config.json` or `.env`. `EDGEVIEW_CONFIG` remains an explicit operator override;
when that override is missing, it does not silently fall back to another file.

## Monitoring

Watch these values in the Research view and `/api/enrich/job/:id`:

- completed / total / failed companies;
- current stage and company;
- per-provider request counters;
- structured error messages;
- free disk space;
- server memory and responsiveness.

The disabled-provider counters must remain zero. A rising Hunter count is expected only for companies with a credible official domain.

## Recovery runbook

### Browser closed or refreshed

No intervention is required. Reopen EdgeView; the backend job continues and the UI reattaches.

### Server or laptop restarted

Launch EdgeView again, open Research, and resume the interrupted job. Completed companies remain complete; interrupted items return to pending.

### Provider quota or rate limit

Stop the job, inspect provider health and the structured failures, then resume after quota recovery. Do not enable unrelated providers merely to hide the failure.

### Disk nearly full

Stop the job before SQLite persistence fails. Free unrelated cache/build space without deleting `edgeview.db`, uploads, or `data/v1-runs`. Resume only after confirming adequate free space.

### Port 3901 already in use

Close the older EdgeView launcher/server and start the desktop shortcut once. Do not run two writers against the same database.

The launcher checks the running server's installation path. It reuses a healthy server only when that path matches its own folder; another EdgeView installation produces a clear conflict message and exit code 2.

The Windows ZIP requires Node.js and npm. First launch installs dependencies if missing and therefore requires Internet access. It is not a standalone executable. Source changes are rebuilt on the next launch when no instance is already running; an existing running production instance must be stopped and relaunched to apply changes.

## Backup and restore

For a standard installation-root local snapshot, copy these while EdgeView is stopped:

- `edgeview.db`;
- `edgeview_db.json` (uploaded dataset persistence);
- `data/v1-runs/`;
- `uploads/`;
- `config.json` through a secure secret-storage process.

The distributable ZIP is not a data backup because sensitive configuration and runtime data are excluded intentionally.

Run `npm run backup` from the installed source folder for a non-overwriting snapshot with a SHA-256 manifest. The result and manifest explicitly identify standard-root scope, not completeness of a custom installation. Visible `EDGEVIEW_CONFIG` overrides other than the root `config.json`, and visible `EDGEVIEW_V1_DATA_DIR` overrides outside the included root `data` tree, are refused before copying; the external paths are not read. Relative overrides are interpreted in the invocation cwd just as in the backend. The backup does not inspect another launcher's environment or read `.env`, so it cannot verify whether those sources redirect state. Check the actual launch configuration before using the standard snapshot for recovery; custom/external state requires a separately verified backup. Neither `.env` nor `config.prev.json` credential fallback is included; use a secure credential recovery process rather than assuming this snapshot contains usable secrets. Large evidence histories can make this operation take several minutes; it streams hashes and does not load entire evidence files into memory. A folder prefixed `INCOMPLETE-` is not a valid backup and must not be used for restore.

Backup, the desktop backend and evidence-quarantine apply share the same exclusive `edgeview.db.lock`
for their entire operation. A temporary, fully written PID file is atomically
linked into place, so a second backend, backup or evidence maintenance writer cannot start during a snapshot.
All refuse any existing lock, including a stale or invalid one; neither
automatically reclaims it. Normal shutdown releases only the lock it owns.
After a crash, stop all EdgeView launchers and backup attempts, verify the
recorded PID and that no EdgeView operation is running (PID reuse is possible),
and keep the stale lock as evidence before moving it aside manually. If unsure,
leave the lock and seek support. Never move a lock while an operation may own it.
A writable local filesystem with atomic hard links and stable file identity
(such as local NTFS) is required; unsupported filesystems fail closed before
work starts instead of using an unsafe fallback. Backup rejects symbolic links
and checks copied bytes against the source before publishing by directory rename.
This is not a filesystem shadow copy or a transaction against unrelated external
writers; keep them stopped too. Failed attempts remain explicitly INCOMPLETE
for inspection. Protected credentials remain bound
to their Windows user/machine; copying them is not portable key recovery.

### Verify a completed backup and rehearse recovery

Run `npm run verify:backup -- "<completed EdgeView backup folder>"` from an installed source folder. This is read-only: it checks the original generated format-1 manifest, its path inventory, file sizes and SHA-256 values, and refuses incomplete folders, unsafe/duplicate paths, links, missing or unlisted files, malformed/edited manifests and mismatched bytes. Preserve the original completed folder name and manifest; do not edit the manifest to make a check pass. Legacy format-1 manifests without scope fields are accepted as `legacy-standard-root-unverified`, not a completeness guarantee. The reader bounds manifest input to 64 MiB and 250,000 listed files. Safe empty directories under data/uploads are permitted, but empty-directory existence is not part of the manifest's file verification. A successful check proves listed bytes match the manifest, not authenticity/signature, database integrity, credential portability, completeness or external state.

For recovery rehearsal, not an automatic in-place restore:

1. Stop the original backend and all backup/maintenance operations normally. Preserve the original installation and its current runtime files unchanged, and keep a separate completed backup. Check whether the real launch configuration redirects state outside standard-root scope.
2. Verify the completed backup as above; if verification fails, stop. Keep the original and backup unchanged for recovery investigation.
3. Extract the **same release package used when the backup was created** into a new, separate clean folder on a supported local filesystem. Do not start it yet or overwrite an existing runtime. Verify that the release package is the intended build and that the destination has no runtime database/data files.
4. Copy only the verified manifest-listed member files into their same relative paths in the new clean installation, preserving their bytes. Never copy the backup manifest into the application root, rename legacy `pharma_db.json` to `edgeview_db.json`, or overwrite unrelated files. Compare each destination member's SHA-256 and size with the verified manifest before starting. Keep the original backup unmodified. If any copy or validation fails, stop and preserve the failed candidate separately.
5. Start the separate restored installation and verify the expected dataset/history, original headings/cells and reviewed mapping, grouped totals/provenance and exports; stop normally and restart to verify durability. Check health and any credential recovery separately. Protected credentials are bound to their Windows user/machine; this procedure does not establish portable key recovery.
6. Only after acceptance, choose the restored installation for use. If it fails, stop it and return to the original preserved installation rather than overwriting it. Never run two installations against shared external runtime state.

The packaged recovery regressions use invented local rows in isolated installations, never a user's database. They exercise same-build recovery and a pinned older candidate restoring into the current candidate, including reopening the unchanged original for rollback. This does not establish compatibility with an arbitrary installed build, a production-data restore, or portable credential recovery.

### Evidence audit and quarantine

From the source checkout, `node --max-old-space-size=384 --import tsx scripts/maintain-v1-evidence.ts`
performs a read-only JSON/identity audit, one run file at a time. It does not verify
every referenced compressed blob and does not move or rewrite evidence.

After stopping EdgeView, append `--quarantine` to move zero-byte, invalid-JSON or
invalid-identity runs into a unique `data/v1-runs/quarantine/` folder. A manifest
records each source filename, byte size, SHA-256, reason and move state; damaged
files remain recoverable there. The operation rebuilds the derived identity index
only from readable runs. Apply holds the shared runtime lock from before reading through its final index publication, excluding backend and backup operations in the same installation. Its default directory is the validated installation root's `data/v1-runs`, independent of invocation cwd; an explicit `EDGEVIEW_V1_DATA_DIR` still uses the supplied path. The lease coordinates one installation root, not multiple separate installations pointing at shared external data. Do not run maintenance against a directory another installation might be writing. The default read-only audit does not acquire the lock or assert a consistent snapshot against a concurrent writer.
If interrupted, inspect the planned manifest mappings and source/destination
files before recovery. Never delete quarantine material as part of routine cleanup.

## Diagnostics and logs

The Settings diagnostics panel is intentionally passive until the user selects the provider test action. Merely opening Settings does not spend search credits. `UNKNOWN` means a provider is configured but has not been verified in this process; it is not an error and is not reported as healthy. `RATE_LIMITED` is distinct from `AUTH_FAILED`.

The Activity Logs panel renders a bounded tail of `logs/edgeview_runtime.log` and immutable enrichment timelines. Logs rotate at 10 MB with three archives. API keys, authorization headers, cookies, passwords, access tokens, and credential query parameters are redacted before writing. The log API accepts only a bounded `tail` count and cannot read arbitrary paths.

Provider success rate is successful completed retrieval calls divided by completed
retrieval calls. Average latency comes from those recorded calls. Connection-test
latency is shown separately and does not overwrite that average or denominator.
With no samples the UI shows `Unknown`; a zero cache denominator is also unknown,
not 100% efficiency. Recorded totals are not provider billing/quota balances and
do not imply all pre-instrumentation history was counted.

Connection observations expire for health classification after two minutes.
An active routing suppression/cooldown still takes precedence; a newer completed
operation overrides an older diagnostic outcome. Settings changes to a key/model/
endpoint clear the previous connection's guard and cached test state. Disabling
a provider takes precedence over old successful checks or failures.

Runtime polling coalesces concurrent refreshes, times out stalled requests after
15 seconds, and cancels on final subscriber cleanup. Offline/malformed status
withdraws research capabilities with a visible reason while retaining loaded
data. A valid subsequent response restores backend capability state. The health
panel reports failed tests and pauses its extra polling while hidden.

### Rebuilding a Windows distribution

The packager verifies an existing output folder before replacing it. Added files,
runtime data, links or operator edits cause a refusal; preserve that folder and
choose a clean distribution location instead of deleting its contents. Source
copy and ZIP creation happen in a temporary build folder first. Publication can
roll back to previous artifacts on failure; if rollback itself fails, recovery
files are retained and their folder is printed. Do not run an output-folder copy
while rebuilding that same distribution.

Package copies preserve source timestamps and include the root server entrypoint,
shared contracts and developer build setup. A fresh prebuilt ZIP should pass the
no-change build check after extraction. First launch still needs Node/npm and an
Internet connection if dependencies are absent. Run the launcher only after
extracting the entire ZIP, not directly from inside the ZIP viewer.

## Release checklist

- `npm run lint`
- `npm run test:v1`
- `npm run build`
- health endpoint returns 200 on port 3901
- provider health shows only the approved four enabled
- representative known-company results are checked against their cited public pages
- single Enrich retains the current tab
- refresh retains current UI state
- persistent batch stop/restart/resume is verified
- Windows package contains no secrets/database/raw evidence
- desktop shortcut uses the project ICO and real installation path
