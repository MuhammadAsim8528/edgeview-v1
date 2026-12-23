# EdgeView engineering master guide

## 1. Authority and scope
ENGINEERING_LEDGER.json is the authoritative mutable engineering record. This guide consolidates the requirements and execution protocols without replacing the ledger. Map each EV-R ID to ledger task and criterion; do not invent duplicate tasks. Preserve local-first architecture, existing UI, source data and no sign-in. GitHub ZIP first, Windows x64 second, Linux third, browser fourth. Derived scope requires owner approval.

## 2. Mandatory continuous cycle
Finish current enrichment correction first. Then EV-R001 through EV-R397 sequentially: inspect, define acceptance, implement only if necessary, targeted and regression tests, exact SHA, fresh independent read-only OpenCode reviewer, fix and re-review, record evidence and ledger status, safe accepted-batch push, immediately select next requirement. Already implemented items require evidence. Blocked items remain explicit; continue independent safe work. No fabricated review. ChatGPT supplementary, Copilot optional. No mandatory ChatGPT gate. One writer, bounded reviewers, no paid calls or new orchestration infrastructure. No main merge, force push, public release or destructive changes. Integration pushes only after independent acceptance, secret/data scan and fast-forward check.

## 3. Detailed execution protocols
The latest owner-approved review cycle amendment below supersedes older conflicting instructions, including mandatory ChatGPT verification and earlier blanket remote-operation restrictions. Preserve all other applicable safeguards.
# Phase execution protocol

Read MASTER_REQUIREMENTS.md and existing ledger. Map each ID to existing task and criterion, record scope gaps. No duplicate tickets. For each phase inspect actual implementation, define testable acceptance, implement smallest compatible changes, run targeted and regression tests, record exact commit/commands/results, obtain independent review where required, fix and retest. ChatGPT marks verified only after evidence; unverified remains open. Finish interrupted extraction safely then cleanup. No destructive, paid, remote or public operations without approval. Continue actionable work.

## 1. Repository cleanup
Inventory references including dynamic loading, packaging and tests; prove redundancy before removal; small reversible changes and regression tests.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 2. Engineering foundation
Reconcile history and ledger; reproduce clean builds and dependency audit; isolate QA; extract modules with contract tests; benchmark OSS before adoption.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 3. Intelligent data import
Use fixtures for each supported format; preserve raw bytes and values; preview and validate mapping before atomic commit; explicitly reject unsupported capabilities.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 4. Data accuracy and trade intelligence
Reconcile protected source copies independently; group compatible same-day rows unless explicit separation evidence; preserve raw rows; never guess currencies or double-count totals; compare all views.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 5. Search and UI
Preserve UI; test real browser workflows, counts beyond pagination, keyboard and error states; empty production default, demo opt-in.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 6. Company intelligence
Mock provider routing and failures first; country-aware public organization evidence, immutable sources, conflicts unresolved, late results rejected; live tests only with verified authorized budget.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 7. Export and reporting
Export all filtered records beyond pagination; validate each format by reopening, count and value comparison, long-cell pagination and cancellation.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 8. Invoice generation
Generate clearly labeled drafts from explicit inputs or verified records; editable lines, accurate arithmetic, no invented financial values or customs claims; test print and duplicate protection.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 9. Runtime resources and diagnostics
Measure actual runtime metrics; test backoff, teardown, failures and redaction; external telemetry only with explicit approval.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 10. Storage and recovery
Use isolated copies, atomic writes, schema refusal and restart tests; restore backup and compare hashes; exclude secrets; no destructive migrations without approval.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 11. Security and privacy
Threat model actual paths; negative tests for uploads, network, AI outputs, secrets and budgets; verify dependency advisories and fail closed.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 12. Performance and reliability
Benchmark representative workloads with measured resource limits; test timeouts, cancellation, concurrency and recovery; optimize measured bottlenecks.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 13. AI engineering governance
One writer, at most two safe free read-only reviewers; record actual reviewer IDs and exact commits; recover context and teach back; continue actionable work, no paid or remote mutations.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 14. Independent acceptance
Run reproducible tests against exact candidate, independently reproduce findings, fix and retest; owner acceptance before release.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## 15. Final repository and deployment
GitHub source ZIP first: clean extraction setup, lockfile, safe config, README, license, secret scan, checksums and acceptance; then Windows x64, Linux, browser. No public release without approval.
Gate: demonstrate each applicable requirement with exact-commit evidence; document blockers and scope exclusions.

## Owner-approved execution cycle (2026-12-23)
This section supersedes earlier sequencing and remote-push restrictions only as explicitly stated here. Preserve all safety and release gates.
1. Select the lowest numbered actionable requirement; finish the interrupted enrichment correction first. Read that requirement, its mapped ledger criteria and relevant source only.
2. Obtain fresh repository state with git rev-parse HEAD, git status --short --branch and git log -4 --format="%H %P %s". Historical checkpoints are not current state. Never speculate about resets or rewrite history.
3. Establish acceptance criteria and inspect actual call paths. Implement the smallest complete compatible change, with one writer.
4. Run targeted offline tests and relevant regression gates; record commands, exit codes, outcomes and limitations. Commit locally; record full SHA, requirement ID, changed files and remaining risks.
5. Submit evidence for independent review. Status is verification_pending, not verified. On rejection fix and retest. Continue next independent local requirement while review is pending only if it cannot invalidate the review; never bypass dependency gates.
6. Only after independent acceptance may the approved batch be pushed to origin/integration/v1-release. Check outgoing commits for secrets/private data, fetch and confirm fast-forward. No force push, main merge, public release, deployment or paid calls. Record remote SHA and CI outcome. ChatGPT records verified status after evidence; canonical ledger remains authoritative.

### Bounded reasoning and context
Medium reasoning by default; High for difficult data, architecture, security or audit tasks when justified. These are recommendations, not runtime-enforced settings. Resolve uncertainty using a fresh tool observation rather than repeating analysis. If two attempts fail to produce new evidence, record the blocker and choose a safe next action. Do not repeat the full roadmap in every turn. Fresh sessions when context deteriorates, with concise current-state onboarding and teach-back. Evaluate the next five requirements on correctness, regressions, elapsed time, unnecessary changes and review outcomes. No fabricated metrics or reviewer approvals.

## Owner-approved review cycle amendment (2026-12-23)
This supersedes earlier mandatory ChatGPT approval gates. Finish the in-flight enrichment correction, then execute MASTER_REQUIREMENTS.md in numbered order. For every requirement: inspect current code and define acceptance criteria; implement only necessary changes; run targeted and regression tests; checkpoint exact commit SHA (or existing SHA for already-satisfied requirements); spawn a fresh independent OpenCode read-only reviewer with exact SHA, requirement, acceptance criteria and evidence. Reviewer must inspect actual code and independently reproduce relevant tests, report findings and limitations, and never edit concurrently. Fix findings and repeat review. Record reviewer identity/model, SHA, commands, exit codes, results and unresolved risks in the existing authoritative ledger, mapping requirement IDs. Only mark verified on credible passing evidence. Push accepted batches only to integration/v1-release after secret/confidential-data scan and fast-forward check; then proceed automatically. If subagent dispatch is unavailable, record blocker and verification_pending, continue independent local work without pushing unverified changes. ChatGPT performs additional periodic independent oversight, not a mandatory gate. GitHub Copilot may provide supplementary review if already authenticated and within existing allowance. No new orchestration infrastructure, paid calls, main merge, force push, public release or destructive operations. Scope-review items require owner decision, not automatic implementation. One writer, bounded reviewer concurrency, fresh context, no repetitive reasoning. Do not stop at minor milestones.

## 4. Numbered requirements by phase
# EdgeView master requirements

397-item inventory; status is not inferred from titles. Existing ENGINEERING_LEDGER.json remains authoritative. Derived scope (including telemetry, extra formats, website, channels and updater) requires confirmation. GitHub ZIP first, then Windows x64, Linux, browser.

## Phase 1: Repository cleanup

Execution: Inventory references including dynamic loading, packaging and tests; prove redundancy before removal; small reversible changes and regression tests.

- [ ] EV-R001 — Zombie code removal
- [ ] EV-R002 — Dead code removal
- [ ] EV-R003 — Duplicate code
- [ ] EV-R004 — Stale references
- [ ] EV-R005 — Dependency cleanup
- [ ] EV-R006 — Asset cleanup
- [ ] EV-R007 — Markdown cleanup
- [ ] EV-R008 — Configuration cleanup
- [ ] EV-R009 — Script cleanup
- [ ] EV-R010 — Ledger cleanup
- [ ] EV-R011 — Entry-point analysis
- [ ] EV-R012 — Safe deletion
- [ ] EV-R013 — Repository organization

## Phase 2: Engineering foundation

Execution: Reconcile history and ledger; reproduce clean builds and dependency audit; isolate QA; extract modules with contract tests; benchmark OSS before adoption.

- [ ] EV-R014 — Requirements engineering
- [ ] EV-R015 — Canonical ledger
- [ ] EV-R016 — Historical context recovery
- [ ] EV-R017 — Dependency security
- [ ] EV-R018 — Dependency compatibility
- [ ] EV-R019 — Docker reliability
- [ ] EV-R020 — CI pipeline
- [ ] EV-R021 — Backend modularization
- [ ] EV-R022 — Frontend modularization
- [ ] EV-R023 — API contracts
- [ ] EV-R024 — Open-source reuse
- [ ] EV-R025 — Library benchmarking
- [ ] EV-R026 — QA environment
- [ ] EV-R027 — Development isolation
- [ ] EV-R028 — Git governance
- [ ] EV-R029 — Recovery checkpoints
- [ ] EV-R030 — Architecture stability

## Phase 3: Intelligent data import

Execution: Use fixtures for each supported format; preserve raw bytes and values; preview and validate mapping before atomic commit; explicitly reject unsupported capabilities.

- [ ] EV-R031 — NVL support
- [ ] EV-R032 — DBF support
- [ ] EV-R033 — CSV support
- [ ] EV-R034 — Excel support
- [ ] EV-R035 — DOCX support
- [ ] EV-R036 — Format detection
- [ ] EV-R037 — Encoding detection
- [ ] EV-R038 — Header detection
- [ ] EV-R039 — Row detection
- [ ] EV-R040 — Field recognition
- [ ] EV-R041 — Mapping suggestions
- [ ] EV-R042 — Mapping confidence
- [ ] EV-R043 — Manual mapping
- [ ] EV-R044 — Import preview
- [ ] EV-R045 — Row selection
- [ ] EV-R046 — Column selection
- [ ] EV-R047 — Column display names
- [ ] EV-R048 — Raw data view
- [ ] EV-R049 — Table view
- [ ] EV-R050 — Record view
- [ ] EV-R051 — Mapping persistence
- [ ] EV-R052 — Adaptive dataset support
- [ ] EV-R053 — Unsupported capabilities
- [ ] EV-R054 — Feature request pathway
- [ ] EV-R055 — Import validation
- [ ] EV-R056 — Import failure recovery
- [ ] EV-R057 — Import provenance
- [ ] EV-R058 — Source preservation

## Phase 4: Data accuracy and trade intelligence

Execution: Reconcile protected source copies independently; group compatible same-day rows unless explicit separation evidence; preserve raw rows; never guess currencies or double-count totals; compare all views.

- [ ] EV-R059 — Data normalization
- [ ] EV-R060 — Company normalization
- [ ] EV-R061 — Alias resolution
- [ ] EV-R062 — Country normalization
- [ ] EV-R063 — Country-aware identity
- [ ] EV-R064 — Evidence-aware identity
- [ ] EV-R065 — Ambiguous identities
- [ ] EV-R066 — Stable record IDs
- [ ] EV-R067 — Duplicate detection
- [ ] EV-R068 — Shipment grouping
- [ ] EV-R069 — Shipment exceptions
- [ ] EV-R070 — Invoice reference handling
- [ ] EV-R071 — Product aggregation
- [ ] EV-R072 — Inferred grouping labels
- [ ] EV-R073 — Repeated financial totals
- [ ] EV-R074 — Quantity calculations
- [ ] EV-R075 — Currency recognition
- [ ] EV-R076 — Currency conversion
- [ ] EV-R077 — Exchange-rate freshness
- [ ] EV-R078 — Unknown financial values
- [ ] EV-R079 — Financial precision
- [ ] EV-R080 — Dataset reconciliation
- [ ] EV-R081 — Country analytics
- [ ] EV-R082 — Company analytics
- [ ] EV-R083 — Product analytics
- [ ] EV-R084 — Shipment analytics
- [ ] EV-R085 — Cross-view consistency
- [ ] EV-R086 — Provenance labels

## Phase 5: Search and UI

Execution: Preserve UI; test real browser workflows, counts beyond pagination, keyboard and error states; empty production default, demo opt-in.

- [ ] EV-R087 — Existing UI preservation
- [ ] EV-R088 — Dashboard
- [ ] EV-R089 — Dataset navigation
- [ ] EV-R090 — Country navigation
- [ ] EV-R091 — Company navigation
- [ ] EV-R092 — Shipment navigation
- [ ] EV-R093 — Global search
- [ ] EV-R094 — Country-aware search
- [ ] EV-R095 — Company search
- [ ] EV-R096 — Product search
- [ ] EV-R097 — Date filtering
- [ ] EV-R098 — Financial filtering
- [ ] EV-R099 — Combined filters
- [ ] EV-R100 — Sorting
- [ ] EV-R101 — Pagination
- [ ] EV-R102 — Result counts
- [ ] EV-R103 — Record selection
- [ ] EV-R104 — Bulk actions
- [ ] EV-R105 — Loading states
- [ ] EV-R106 — Empty states
- [ ] EV-R107 — Error states
- [ ] EV-R108 — Cancellation controls
- [ ] EV-R109 — Retry controls
- [ ] EV-R110 — Responsive layout
- [ ] EV-R111 — Accessibility
- [ ] EV-R112 — Frontend/backend synchronization
- [ ] EV-R113 — Local-first operation
- [ ] EV-R114 — No sign-in
- [ ] EV-R115 — Optional demo mode

## Phase 6: Company intelligence

Execution: Mock provider routing and failures first; country-aware public organization evidence, immutable sources, conflicts unresolved, late results rejected; live tests only with verified authorized budget.

- [ ] EV-R116 — Company intelligence engine
- [ ] EV-R117 — Importer intelligence
- [ ] EV-R118 — Exporter intelligence
- [ ] EV-R119 — Country-isolated research
- [ ] EV-R120 — Headquarters distinction
- [ ] EV-R121 — AI query generation
- [ ] EV-R122 — Adaptive research
- [ ] EV-R123 — Serper integration
- [ ] EV-R124 — Hunter integration
- [ ] EV-R125 — NVIDIA NIM integration
- [ ] EV-R126 — Groq integration
- [ ] EV-R127 — Provider switching
- [ ] EV-R128 — Provider configuration
- [ ] EV-R129 — Provider health
- [ ] EV-R130 — Provider fallback
- [ ] EV-R131 — Official website discovery
- [ ] EV-R132 — Website validation
- [ ] EV-R133 — Email discovery
- [ ] EV-R134 — Email validation
- [ ] EV-R135 — Telephone discovery
- [ ] EV-R136 — Telephone normalization
- [ ] EV-R137 — Address discovery
- [ ] EV-R138 — Address verification
- [ ] EV-R139 — Leadership discovery
- [ ] EV-R140 — Social profile discovery
- [ ] EV-R141 — Contact completeness
- [ ] EV-R142 — Source attribution
- [ ] EV-R143 — Raw provider capture
- [ ] EV-R144 — Query transparency
- [ ] EV-R145 — Research result transparency
- [ ] EV-R146 — Research timeline
- [ ] EV-R147 — Evidence admission
- [ ] EV-R148 — Evidence deduplication
- [ ] EV-R149 — Canonical company profiles
- [ ] EV-R150 — Conflicting evidence
- [ ] EV-R151 — Missing information
- [ ] EV-R152 — Research confidence
- [ ] EV-R153 — Research caching
- [ ] EV-R154 — Research refresh
- [ ] EV-R155 — Research persistence
- [ ] EV-R156 — Resumable research
- [ ] EV-R157 — Research cancellation
- [ ] EV-R158 — Research retries
- [ ] EV-R159 — Provider error capture
- [ ] EV-R160 — Existing evidence protection
- [ ] EV-R161 — Bulk company research
- [ ] EV-R162 — Research progress
- [ ] EV-R163 — Research history
- [ ] EV-R164 — Provider benchmarking
- [ ] EV-R165 — Independent company truthset
- [ ] EV-R166 — Actual application validation
- [ ] EV-R167 — Guarded AI execution
- [ ] EV-R168 — Developer escalation

## Phase 7: Export and reporting

Execution: Export all filtered records beyond pagination; validate each format by reopening, count and value comparison, long-cell pagination and cancellation.

- [ ] EV-R169 — CSV export
- [ ] EV-R170 — Excel export
- [ ] EV-R171 — PDF export
- [ ] EV-R172 — DOCX export
- [ ] EV-R173 — Bulk export
- [ ] EV-R174 — Country-specific export
- [ ] EV-R175 — Company-specific export
- [ ] EV-R176 — Shipment-specific export
- [ ] EV-R177 — Full dataset export
- [ ] EV-R178 — Filtered export
- [ ] EV-R179 — Search-based export
- [ ] EV-R180 — Custom columns
- [ ] EV-R181 — Country grouping
- [ ] EV-R182 — Country alphabetical sorting
- [ ] EV-R183 — Company alphabetical sorting
- [ ] EV-R184 — Contact directories
- [ ] EV-R185 — Trade reports
- [ ] EV-R186 — Evidence-backed reports
- [ ] EV-R187 — Export consistency
- [ ] EV-R188 — PDF pagination
- [ ] EV-R189 — DOCX formatting
- [ ] EV-R190 — Export validation
- [ ] EV-R191 — Export cancellation
- [ ] EV-R192 — Export resource limits
- [ ] EV-R193 — Export failure handling
- [ ] EV-R194 — Separate export workflows

## Phase 8: Invoice generation

Execution: Generate clearly labeled drafts from explicit inputs or verified records; editable lines, accurate arithmetic, no invented financial values or customs claims; test print and duplicate protection.

- [ ] EV-R195 — Record-based invoices
- [ ] EV-R196 — Shipment-based invoices
- [ ] EV-R197 — Standalone invoice builder
- [ ] EV-R198 — Invoice preview
- [ ] EV-R199 — Editable line items
- [ ] EV-R200 — Seller information
- [ ] EV-R201 — Buyer information
- [ ] EV-R202 — Invoice numbering
- [ ] EV-R203 — Invoice dates
- [ ] EV-R204 — Quantity fields
- [ ] EV-R205 — Unit prices
- [ ] EV-R206 — Currency selection
- [ ] EV-R207 — Tax configuration
- [ ] EV-R208 — Discount configuration
- [ ] EV-R209 — Additional charges
- [ ] EV-R210 — Invoice totals
- [ ] EV-R211 — Financial validation
- [ ] EV-R212 — Draft labeling
- [ ] EV-R213 — Invoice PDF output
- [ ] EV-R214 — Invoice DOCX output
- [ ] EV-R215 — Print support
- [ ] EV-R216 — Invoice provenance
- [ ] EV-R217 — Duplicate invoice protection

## Phase 9: Runtime resources and diagnostics

Execution: Measure actual runtime metrics; test backoff, teardown, failures and redaction; external telemetry only with explicit approval.

- [ ] EV-R218 — Runtime Resources panel
- [ ] EV-R219 — CPU monitoring
- [ ] EV-R220 — Memory monitoring
- [ ] EV-R221 — Disk monitoring
- [ ] EV-R222 — Network monitoring
- [ ] EV-R223 — Real-time updates
- [ ] EV-R224 — Polling optimization
- [ ] EV-R225 — Provider activity
- [ ] EV-R226 — Job monitoring
- [ ] EV-R227 — Local history tab
- [ ] EV-R228 — Application settings
- [ ] EV-R229 — Diagnostics center
- [ ] EV-R230 — Diagnostic bundles
- [ ] EV-R231 — Error categorization
- [ ] EV-R232 — Error logging
- [ ] EV-R233 — Sentry integration
- [ ] EV-R234 — PostHog integration
- [ ] EV-R235 — Release-aware diagnostics
- [ ] EV-R236 — Developer support
- [ ] EV-R237 — Telemetry controls
- [ ] EV-R238 — Resource-aware execution
- [ ] EV-R239 — Network failure handling
- [ ] EV-R240 — Runtime recovery

## Phase 10: Storage and recovery

Execution: Use isolated copies, atomic writes, schema refusal and restart tests; restore backup and compare hashes; exclude secrets; no destructive migrations without approval.

- [ ] EV-R241 — Local database
- [ ] EV-R242 — Immutable raw evidence
- [ ] EV-R243 — Canonical data storage
- [ ] EV-R244 — Transaction safety
- [ ] EV-R245 — Schema versioning
- [ ] EV-R246 — Safe migrations
- [ ] EV-R247 — Unsupported schema handling
- [ ] EV-R248 — Monthly dataset overlap
- [ ] EV-R249 — Dataset versioning
- [ ] EV-R250 — Schema drift detection
- [ ] EV-R251 — Reversible deduplication
- [ ] EV-R252 — Deletion propagation
- [ ] EV-R253 — Backup generation
- [ ] EV-R254 — Backup credential exclusion
- [ ] EV-R255 — Backup restoration
- [ ] EV-R256 — Crash recovery
- [ ] EV-R257 — Data rollback
- [ ] EV-R258 — Storage isolation
- [ ] EV-R259 — Data integrity checks
- [ ] EV-R260 — Persistence verification

## Phase 11: Security and privacy

Execution: Threat model actual paths; negative tests for uploads, network, AI outputs, secrets and budgets; verify dependency advisories and fail closed.

- [ ] EV-R261 — Credential protection
- [ ] EV-R262 — Credential redaction
- [ ] EV-R263 — Credential rotation
- [ ] EV-R264 — Local server protection
- [ ] EV-R265 — Content Security Policy
- [ ] EV-R266 — Input validation
- [ ] EV-R267 — Malformed upload rejection
- [ ] EV-R268 — File-size limits
- [ ] EV-R269 — Parser safety
- [ ] EV-R270 — SSRF protection
- [ ] EV-R271 — Redirect validation
- [ ] EV-R272 — DNS and network safety
- [ ] EV-R273 — Prompt injection protection
- [ ] EV-R274 — Semantic firewall
- [ ] EV-R275 — API rate limiting
- [ ] EV-R276 — Job concurrency limits
- [ ] EV-R277 — Provider budget enforcement
- [ ] EV-R278 — Confidential data protection
- [ ] EV-R279 — Diagnostic privacy
- [ ] EV-R280 — Dependency auditing
- [ ] EV-R281 — Secret scanning
- [ ] EV-R282 — Secure error responses
- [ ] EV-R283 — Fail-closed behavior
- [ ] EV-R284 — Security regression testing

## Phase 12: Performance and reliability

Execution: Benchmark representative workloads with measured resource limits; test timeouts, cancellation, concurrency and recovery; optimize measured bottlenecks.

- [ ] EV-R285 — Large dataset support
- [ ] EV-R286 — Memory efficiency
- [ ] EV-R287 — CPU efficiency
- [ ] EV-R288 — Database optimization
- [ ] EV-R289 — Search performance
- [ ] EV-R290 — Import performance
- [ ] EV-R291 — Export performance
- [ ] EV-R292 — UI responsiveness
- [ ] EV-R293 — Background job management
- [ ] EV-R294 — Request timeouts
- [ ] EV-R295 — Bounded retries
- [ ] EV-R296 — Circuit breakers
- [ ] EV-R297 — Cancellation propagation
- [ ] EV-R298 — Late-result protection
- [ ] EV-R299 — Concurrent operation safety
- [ ] EV-R300 — Temporary file cleanup
- [ ] EV-R301 — Resource exhaustion handling
- [ ] EV-R302 — Performance benchmarks
- [ ] EV-R303 — Dataset capacity limits
- [ ] EV-R304 — Long-running stability

## Phase 13: AI engineering governance

Execution: One writer, at most two safe free read-only reviewers; record actual reviewer IDs and exact commits; recover context and teach back; continue actionable work, no paid or remote mutations.

- [ ] EV-R305 — Primary developer
- [ ] EV-R306 — Engineering oversight
- [ ] EV-R307 — Context onboarding
- [ ] EV-R308 — Teach-back
- [ ] EV-R309 — Context correction
- [ ] EV-R310 — Single writer
- [ ] EV-R311 — Independent reviewers
- [ ] EV-R312 — Reviewer specialization
- [ ] EV-R313 — Reviewer evidence
- [ ] EV-R314 — Fresh review sessions
- [ ] EV-R315 — Quota-aware orchestration
- [ ] EV-R316 — Bounded reviewer concurrency
- [ ] EV-R317 — Agent recovery
- [ ] EV-R318 — Agent budget protection
- [ ] EV-R319 — No unnecessary permissions
- [ ] EV-R320 — Destructive-operation gates
- [ ] EV-R321 — Major architecture gates
- [ ] EV-R322 — Continuous implementation
- [ ] EV-R323 — Blocker isolation
- [ ] EV-R324 — Truthful progress reporting
- [ ] EV-R325 — Commit attribution
- [ ] EV-R326 — Root-cause analysis
- [ ] EV-R327 — Requirements discovery
- [ ] EV-R328 — No unnecessary frameworks
- [ ] EV-R329 — No endless refinement
- [ ] EV-R330 — Evidence-based model selection
- [ ] EV-R331 — Continuous QA availability
- [ ] EV-R332 — Periodic engineering audits

## Phase 14: Independent acceptance

Execution: Run reproducible tests against exact candidate, independently reproduce findings, fix and retest; owner acceptance before release.

- [ ] EV-R333 — Unit testing
- [ ] EV-R334 — Integration testing
- [ ] EV-R335 — API contract testing
- [ ] EV-R336 — Browser E2E testing
- [ ] EV-R337 — Visual QA
- [ ] EV-R338 — Accessibility testing
- [ ] EV-R339 — Regression testing
- [ ] EV-R340 — Original dataset reconciliation
- [ ] EV-R341 — Shipment grouping testing
- [ ] EV-R342 — Financial accuracy testing
- [ ] EV-R343 — Company identity testing
- [ ] EV-R344 — Contact accuracy testing
- [ ] EV-R345 — Provider routing testing
- [ ] EV-R346 — Provider failure testing
- [ ] EV-R347 — Export round-trip testing
- [ ] EV-R348 — Invoice testing
- [ ] EV-R349 — Import edge-case testing
- [ ] EV-R350 — Persistence testing
- [ ] EV-R351 — Backup recovery testing
- [ ] EV-R352 — Cancellation testing
- [ ] EV-R353 — Network interruption testing
- [ ] EV-R354 — Adversarial testing
- [ ] EV-R355 — Privacy testing
- [ ] EV-R356 — Performance testing
- [ ] EV-R357 — Clean environment testing
- [ ] EV-R358 — Nontechnical user acceptance
- [ ] EV-R359 — Independent audit
- [ ] EV-R360 — Defect remediation
- [ ] EV-R361 — Exact-commit acceptance
- [ ] EV-R362 — Release gate enforcement

## Phase 15: Final repository and deployment

Execution: GitHub source ZIP first: clean extraction setup, lockfile, safe config, README, license, secret scan, checksums and acceptance; then Windows x64, Linux, browser. No public release without approval.

- [ ] EV-R363 — Final repository audit
- [ ] EV-R364 — Updated README
- [ ] EV-R365 — Installation documentation
- [ ] EV-R366 — User documentation
- [ ] EV-R367 — Developer documentation
- [ ] EV-R368 — Architecture documentation
- [ ] EV-R369 — API documentation
- [ ] EV-R370 — Configuration documentation
- [ ] EV-R371 — Troubleshooting documentation
- [ ] EV-R372 — Licensing review
- [ ] EV-R373 — Deployment configuration
- [ ] EV-R374 — Docker distribution
- [ ] EV-R375 — Windows installer
- [ ] EV-R376 — Windows launcher
- [ ] EV-R377 — First-launch experience
- [ ] EV-R378 — Windows compatibility
- [ ] EV-R379 — Linux compatibility
- [ ] EV-R380 — Web compatibility
- [ ] EV-R381 — Website preparation
- [ ] EV-R382 — Domain configuration
- [ ] EV-R383 — Version management
- [ ] EV-R384 — Changelog
- [ ] EV-R385 — Release checksums
- [ ] EV-R386 — Software bill of materials
- [ ] EV-R387 — Code signing
- [ ] EV-R388 — Release channels
- [ ] EV-R389 — Update mechanism
- [ ] EV-R390 — Update health checks
- [ ] EV-R391 — Update rollback
- [ ] EV-R392 — Release evidence
- [ ] EV-R393 — GitHub release preparation
- [ ] EV-R394 — Final owner acceptance
- [ ] EV-R395 — Production deployment
- [ ] EV-R396 — Post-release monitoring
- [ ] EV-R397 — Maintenance workflow
## Execution and independent acceptance amendment
For every numbered requirement apply the latest Owner-approved review cycle amendment in PHASE_EXECUTION.md. Independent OpenCode reviewer evidence is required per applicable requirement; ChatGPT oversight is supplementary, not a blocking dependency. Preserve stable IDs, record exact SHA and evidence in the authoritative ledger, and continue in numbered order after acceptance. Do not treat unchecked or scope-review entries as verified.
