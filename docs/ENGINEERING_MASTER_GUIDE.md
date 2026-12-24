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
See [MASTER_REQUIREMENTS.md](MASTER_REQUIREMENTS.md) for the 397-item numbered inventory. Status and acceptance evidence are tracked only in [ENGINEERING_LEDGER.json](ENGINEERING_LEDGER.json); unchecked items are not verified.

## Execution and independent acceptance amendment
For every numbered requirement apply the latest Owner-approved review cycle amendment in PHASE_EXECUTION.md. Independent OpenCode reviewer evidence is required per applicable requirement; ChatGPT oversight is supplementary, not a blocking dependency. Preserve stable IDs, record exact SHA and evidence in the authoritative ledger, and continue in numbered order after acceptance. Do not treat unchecked or scope-review entries as verified.

## Domain validation and invoice amendment (2026-12-24)
`docs/REQUIREMENTS_ENGINEERING.md` is the single source of truth for the owner's 2026-12-24 pharma-export domain validation policy and invoice reconstruction clarification, mapped to EV-R195..EV-R217 through EV-INV-001..EV-INV-023. Apply it to all applicable requirements through impact-based reassessment without blanket reset. Before business-facing implementation inspect the actual workflow and source semantics, validate authoritative public sources by URL/date/jurisdiction (or record unresolved), define acceptance and counterexamples, fix evidenced defects, test end to end and obtain independent business review separate from code review. Distinguish historical shipment facts from current company data, inference from verification, and guidance from certification. Keep existing UI, browser-local/no-sign-in architecture, protected raw NVL data and V1 scope; no paid calls, new ERP/customs/accounting/proforma/regulatory-certification scope, confidential data disclosure or dependency without evidence-based OSS fit assessment.
