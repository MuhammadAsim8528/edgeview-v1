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

## Domain validation and invoice amendment (2026-12-24)
The canonical policy is `docs/REQUIREMENTS_ENGINEERING.md#domain-validation-policy-owner-directive-2026-12-24` with the invoice clarification mapped to EV-R195..EV-R217 through EV-INV-001..EV-INV-023. Apply it at every business-facing phase by impact assessment, not by repeating verified work. Inspect actual workflow and source semantics before changes; source authoritative public evidence with URL/date/jurisdiction or record unresolved; define acceptance examples and counterexamples; validate cross-module contracts; fix evidenced defects; test realistic sanitized end-to-end scenarios; obtain independent business review separate from code review. Keep existing UI, browser-local/no-sign-in architecture, protected raw NVL data and V1 scope; no paid calls, new ERP/customs/accounting/proforma/regulatory-certification scope, confidential data disclosure or dependency without evidence-based OSS fit assessment. Invoice-phase execution must satisfy the owner clarification (shipment-row Print/Preview actions, stable shipment-ID line resolution, reconstructed-report labeling, preparer vs seller branding, provenance, decimal-safe totals, currency precision and print/PDF parity).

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
