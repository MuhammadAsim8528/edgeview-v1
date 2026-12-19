# EdgeView V1

EdgeView is a local-first workspace for reviewing trade records, reconciling shipment totals, and exporting the reviewed results. There are two separate builds:

| Build | Use it for | Where data is processed |
| --- | --- | --- |
| Windows desktop | File review, history, exports, and optional configured research workflows | Local EdgeView server and storage. Provider operations require separate configuration and network access. |
| [Browser worksheet](browser/README.md) | No-signup file review, country summaries, and filtered exports | In a browser worker. Files stay on the device; local workspace saves are opt-in. |

**Release status:** The integration branch produces CI-tested candidates; they are not a published production release or a live website. The browser worksheet is not desktop feature parity. The Windows package is not a standalone executable or a signed Store installer.

## Start on Windows

1. Use a verified Windows candidate built for the commit you intend to test. Extract it to a fresh, writable folder.
2. With Node.js and npm installed (release CI uses Node.js 24), run `EdgeView.bat`. The first run can require internet access for the locked dependencies. The launcher opens the local app at `http://127.0.0.1:3901`.
3. Open the file viewer and import a synthetic or authorized trade file. Review the mapped amount column, currency, and whether values are line amounts or repeated document totals before relying on aggregates or exports.
4. For an upgrade, keep the previous installation and use the [backup and recovery guide](EDGEVIEW_OPERATIONS.md#backup-and-restore). Don’t overwrite the only copy of your data.

Leave the desktop server on loopback; it is not a public web service. Optional provider features are separate from local file review. Keep credentials and user files out of source control, shared logs, and build artifacts.

## Build the browser worksheet

```sh
cd browser
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run verify:static
```

The browser supports bounded UTF-8 CSV/TSV and documented subsets of XLSX and DBF. An explicit saved workspace is unencrypted browser storage tied to the current origin and browser profile. Clearing site data or switching origins can make the saved copy unavailable. Keep the original file and any exports you need. There is no signup, hardware fingerprint, or account sync. See the [browser guide](browser/README.md) for file limits, HTTPS hosting, caching, and rollback.

## Develop and verify the desktop build

```sh
npm ci --ignore-scripts
npm run check
npm run build
npm run test:release
```

For local health and storage checks, run `npm run doctor`. It reads local diagnostics without needing a monitoring account or API key. It does not replace dependency audits or monitored hosting.

- [Operations, backup, and recovery](EDGEVIEW_OPERATIONS.md)
- [Architecture reference](EDGEVIEW_ARCHITECTURE.md)
- [Deferred licensing design](EDGEVIEW_LICENSING_DESIGN.md) (not active enforcement)
- [CI runs and candidate artifacts](https://github.com/MuhammadAsim8528/edgeview-v1/actions)

EdgeView is licensed under [AGPL-3.0](LICENSE).
