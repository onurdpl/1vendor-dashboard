# Finance Workspace handoff and chapter-entry guide

This is the reading guide. [FINANCE_WORKSPACE_OBLIGATIONS.json](FINANCE_WORKSPACE_OBLIGATIONS.json) is the authoritative portable register for the record-accessibility reconciliation and outstanding cross-module obligations. [FINANCIAL_BUGS.md](FINANCIAL_BUGS.md) remains the original financial bug/policy register; this guide does not replace financial authority or the automation roadmap.

## Current WP5 + WP6 disposition

WP5 and WP6 passed combined local acceptance in the isolated release checkout based on released main 0a621dae3c235cb15c20243fe2230914acae0201. The original implementation checkout and accepted WP5 checkpoint remain unchanged. The owner authorized one Draft PR on codex/fin-workspace-wp5-wp6; final-head GitHub CI and owner review remain mandatory before any merge. No production deployment, activation or WP7 authorization. See the combined acceptance section and portable register; earlier package boundaries below remain historical evidence.

## Historical accepted WP5 disposition (original package boundary)

WP5 is implemented with focused local acceptance. All four owner decisions are applied: extend Admin Payment Preparation detail, add Vendor Payments between Settlements and Adjustments & Debt, include authorized DRAFT/REVIEW financial subsets alongside PAID/CANCELLED/CASHLESS_COMPLETED, and reuse WP5D Option A without credential binding. Historical sections below retain their original chronology.

New actual acceptance: 20 focused reader/authorization cases on each of PostgreSQL 16.15 and 18.3; 561 unique unit/component/contract cases; all 65 local browser identities (63 retained plus two WP5), without retries/skips; backend/frontend builds/typechecks, dependency-isolated frontend compilation and diff check. New browser payment evidence uses guarded synthetic HTTP through real frontend transport, distinct from actual database reader proof. Fresh database bootstrap applied the supported schema snapshot and baselined the unchanged 141 migrations; it did not sequentially replay all historical migration SQL.

The 42-entry LOCAL PASS register and inherited obligations remain unchanged. WP5 functionality is not counted as multiple issue fixes. One separate corrected root, WP5-TIMELINE-01, removes unsupported generic updatedAt transition claims; absent historical transition dates remain unavailable. Financial writers, banking/execution policy, source consumption, locks, activation, schema and migrations remain unchanged.

The implementation is detached, unstaged and uncommitted in an isolated worktree. Owner review and separately authorized GitHub publication/remote CI remain next; the two-campaign Docker gate remains intact and was not executed locally because Docker is unavailable. No deployment, production acceptance, target activation or WP6 continuation is authorized. See `wp5Implementation` in the portable obligation register and the WP5 API contract for exact scope.

## Historical R06 stage and owner decision

The owner selected **Option A** in R06: complete the original Finance Workspace pathway, validate corrected Finance accessibility together, and retain independent findings for review when their related development chapters begin. This is sequencing, not correction, permanent acceptance of arbitrary limits, a release waiver or permission to change financial/provider rules.

WP1–WP4 and Admin Vendor Scope Corrections 01–05 have scoped local acceptance. R01–R04 corrections remain accepted in their exact recorded scopes. R04I7 established combined Diagnostics local acceptance, including OPEN-I5-01/02. R06 Finance-focused combined record-accessibility validation passed locally. Newly executed: 58 reader/authorization cases on each of PostgreSQL 16.15 and 18.3, 576 unit/component cases, 14 guarded synthetic browser scenarios, both builds/typechecks and isolated frontend compilation. Application and test files remained unchanged. This is not application-wide accessibility or production acceptance. **WP5 has not started.** The next step after R06 is owner review and the separately authorized pre-WP5 readiness review. No automatic continuation, activation or release.

## Reading order for a future chat or Codex session

Explicitly direct the session to read:

1. This file: current stage, boundaries and chapter-entry checklist.
2. [FINANCE_WORKSPACE_OBLIGATIONS.json](FINANCE_WORKSPACE_OBLIGATIONS.json): `ownerDecision`, `r06Acceptance`, `futureChapterObligations`, original 45 finding groups, exact 42-entry register, reverse mapping, Logo questions and financial/release obligations.
3. [Finance ADR](FINANCE_HOTFIX_ARCHITECTURE_DECISION_D_DRAFT.md): latest approved direction and historical decisions; older pending labels are historical snapshots, not instructions to reopen later accepted work.
4. [Settlement/payment model](FINANCE_SETTLEMENT_MODEL.md) and [API contracts](API_CONTRACTS.md): exact authority, ownership, historical/target, payment and scope contracts.
5. [Financial bugs](FINANCIAL_BUGS.md) and [automation roadmap](FINANCE_AUTOMATION_ROADMAP.md): inherited monetary, activation, deployment and release gates, distinct from Workspace UI development.
6. Relevant production source/tests and the named verified publication for the selected finding. Read [Shopify Discoveries](SHOPIFY_DISCOVERIES.md) before any Shopify-dependent work; do not infer provider semantics.

Future sessions do not automatically load these documents; direct them to this reading order. Repository content describes all essential open matters without requiring a machine-specific publication path. Publication names/hashes identify supporting evidence.

## Where each future chapter must look

| Development area | Existing findings to review | Boundary |
|---|---|---|
| Orders | F24 | First 12 simulated entries; distinct from authoritative recorded financial history |
| Support | N03 | Legacy related lists/analytics; primary Support paging already complete |
| Automation | N04 | Complete action history; do not remove execution/worker budgets |
| Signals and Notifications | N05 remainder | Generic histories; completed Diagnostics scope stays accepted |
| Operations | N08 | Typed queues complete; establish unmet aggregate need before adding functionality |
| Vendor Management | N09 | Audit history, not banking/schedule setting changes |
| Integration Management | N10 | Sanitized authorized audit continuation |
| Logo | F18,F19,J01–J06,N13 | Provider discovery/matching, potential issuance/interruption risks, reference metadata, hidden inspection necessity and exact seven-question provider clarification |
| Shopify/provider integration | N15 | Branch-specific completeness/fail-closed evidence; no invented upstream semantics |
| Legacy Finance/Inbox | F07,F09,F11,F22 | Exact backfill adoption, bounded legacy processing, current-load summaries/nested references and disabled pre-creation tools |
| WP5 readiness | Existing exact payment contracts, FIN-DESIGN-011 | Exact membership, approved versus executable amounts, paid/cashless/zero, frozen/current bank evidence, UNKNOWN and role-safe output |
| Final integration/release | WP7,01C,01D and inherited register | Financial safety/activation, production workload/retention/security/external consumers; P05 separate |

Every row remains open according to its exact subfinding disposition; some parent groups include locally corrected subcontracts. No issue is counted twice merely because it appears in more than one group. The 45 audit groups and 42 corrected roots overlap; they are not 87 independent defects. No issue 43 is added for R06.

## Chapter-entry checklist

1. Locate the chapter’s open findings in the authoritative register.
2. Review exact existing evidence, original root cause, current status and limitations.
3. Determine whether the proposed chapter actually affects them.
4. Carry applicable findings into that chapter’s readiness review.
5. Obtain explicit owner authorization before corrections or new decisions.
6. Update existing dispositions only after actual validation, retaining original evidence and local/production distinctions.
7. Preserve independent unresolved findings. Do not waive release gates or infer a new mandatory ordering.

## Pre-WP5 readiness handoff

The approved original package is Payment detail/history, not banking automation. Review existing `getPayoutBatch` compatiblePayment/full lines and role-safe exact readers; complete discovery must not be derived from a bounded legacy array or latest-only relation.

Preserve historical approved versus executable/frozen amounts, exact Settlement/payment units, finalized source ownership, cancellation/release history and valid past payments. Distinguish PAID/manual recorded evidence from independent bank confirmation; cashless and zero closure are not fabricated EFTs or new statuses. Admin frozen destination/provenance and current profile are separate; historical missing destination remains UNKNOWN. Vendor output must not inherit raw Admin bank/internal notes. FIN-DESIGN-011’s approved policy is not reopened; its integrated visibility/adoption and release validation remain.

The original plan names WP5 “Payment detail/history”: required visibility is approved; component/tab organization remains a proposal. Its recorded gate includes historical 1000/900 amounts, separate 400/88 authority, finalized sources remaining finalized after payment cancellation, and zero/UNKNOWN bank evidence. These writer examples were not rerun in R06. The register contains the exact original WP5 package and payment/banking requirements in `preWp5Readiness`.

Separate readiness must identify actual reader/DTO/relationship and validation requirements before WP5 authorization. Independent Orders/Support/Automation/Logo findings do not become prerequisites without a demonstrated dependency. This does not close or waive them.

## Evidence and release boundaries

The exact 42 LOCAL PASS entries and original limitations are embedded verbatim in the JSON register. Missing formal fields in older compact entries remain explicitly missing, not invented. R05 maps every original finding and corrected root; R04I7 preserves Diagnostics’ approved statement-snapshot boundary, partial progress, mutation-capable inspection GETs and read-only independent histories.

Logo J01–J06 and its provider questionnaire are preserved verbatim. Full frozen financial membership was evaluated independently of abbreviated source references in retained builders. Do not rewrite immutable requests, restore hidden issuance controls, call providers or add retry/ownership rules.

Historical quantity/Order/debt/bank/provenance gaps remain UNKNOWN. Production occurrence, retention, workload, logging/cache, external consumers, non-Chromium coverage, deployed flags/activation, financial integration and separate P05/01C/01D remain gated. Older automation documents contain dated deployment observations; those do not establish current deployment configuration for this candidate.


## WP6 approved implementation handoff

WP6 search/date corrections are implemented locally over the accepted unpublished WP5 checkpoint. Use the actual API contract section and FIN_HOTFIX_01B3_6_WP6_SEARCH_DATE_FILTER_IMPLEMENTATION report for exact local evidence, original failures and corrected reruns. Transactions uses ledger record creation; Payments has one retained recorded-paid interval; default history is All time. Istanbul calendar/display and existing UTC operational period identities coexist explicitly. Current balances, source residuals, financial writers/actions, banking, activation and ownership remain unchanged.

All42 inherited LOCAL PASS entries and WP5-TIMELINE-01 remain preserved. The five WP6 roots are separate entries after local validation. Historical quantity/Order/refund/payment/bank/transition provenance remains UNKNOWN where unsupported; no backfill or new financial rule. Combined WP5/WP6 acceptance, remote CI including both complete Docker campaigns and separately authorized publication remain pending. No commit/push/merge/deployment is authorized here. Do not start WP7. Earlier readiness and acceptance sections above remain historical evidence rather than the current stage.


## Combined WP5/WP6 local acceptance and Draft publication

The complete default suite passed 5,420 executed cases; 1,596 database-gated cases in 77 PostgreSQL files were reported separately. Focused actual reader/route acceptance passed 26 unique cases on both PostgreSQL 16.15 and 18.3, including exact related payment/Settlement evidence within a paid-period investigation while an older unpaid Settlement remains current authority. The repository-portable CI runner reproduced these cases on both majors with identity/provenance checks and verified cleanup. Fresh bootstrap used the existing schema snapshot plus 141 unchanged migration baselines, not sequential historical migration SQL.

All 66 frontend browser identities passed once without retries, skips or flaky passes (27 mock and 39 guarded HTTP). All six existing real local-backend financial browser scenarios passed their database post-checks. Backend smoke, local API dry run, backend/frontend compilation, dependency-isolated frontend compilation, three process timezones and diff checks passed. Synthetic HTTP browser evidence remains distinct from actual database and real-backend proof. Original failures and corrected results are retained in FIN_HOTFIX_01B3_6_WP5_WP6_COMBINED_ACCEPTANCE_AND_GITHUB_PUBLICATION.

Additional corrections affect test infrastructure only: hydration-safe existing Vendor-selector lookup, disclosure-aware exact typed source fixture navigation, and explicit WP5/WP6 PostgreSQL coverage in both required CI jobs. No financial or application production correction was needed during combined acceptance. All 48 existing corrected-root entries remain verbatim; these harness changes do not inflate that register.

The two complete pinned Docker campaigns were unavailable locally and remain required remote final-head gates, together with all retained financial matrices. New frontend payment readers and interval queries require the new backend API; older frontend requests remain compatible. This diff changes no schema, migration, writer, lifecycle, locking, banking or activation authority and does not establish a need for PR119 maintenance/suspension procedures. Any deployment needs separate owner authorization and proportionate ordering review. Historical UNKNOWNs, production workload/retention, external consumers, FIN-DESIGN-011, 01C/01D, providers, activation/reversal, invoice concurrency, WP7 and P05 remain open where previously established.


## WP7 consolidated timezone and Payment Preparation corrections — local acceptance

Owner decisions D1/D2/D3 are implemented in the isolated unstaged candidate derived from released `97f48334e5d2c0465f61d98bceec3143e37c9d59`. Applicable human business-event presentation uses explicit Europe/Istanbul helpers. The generic formatter keeps its legacy default for explicit exceptions. Literal calendar dates use a separate validated UTC-literal formatter. Existing UTC Settlement/preparation/run/cycle and Adjustment updated-day identities, approved Finance calendar filters, Support reporting predicates, technical evidence, explicit-offset EFT declarations and provider values remain unchanged. Runtime TZ, database sessions, dependencies, scheduler03:00UTC/06:00Istanbul, Logo serialization and source timestamps are not changed.

Admin candidate discovery uses existing eligible ledger/whole-Credit counts independent of latest Payout existence. The `ready` response field and `ready_to_prepare` query key remain compatible; visible wording is To prepare / Preparation estimate. Request preparation invokes the unchanged guarded writer and confirmations. The M2 values are Ledger / Credit net estimate, Debt offset preview and After debt preview. They are explicitly limited estimates, not complete checked quotes, frozen Payouts or payment permission. Deduction/approved-coverage/R1/target and whole-approved-unit safeguards remain in preparation authority. A candidate may be rejected by those existing validations. All-time Vendor gross is no longer the candidate amount; persisted payment gross/components remain.

`blockedRowCount` retains its existing API population but no longer creates user-facing Needs review, Hold or Missing payment evidence warnings. Exact hold/dispute/refund-evidence explanations and actual preparation errors remain. UI and backend search share a pure presentation helper, with no financial selection/calculation. Debt preview and remaining debt are not labelled refund-specific without proof; execution pending is an existing lifecycle, not an export assessment. Negative draft review guidance remains.

Vendor Transactions retains V1: a small read-only ledger/Credit preview, balance debt and applicable current R1 outstanding/after-reservation aggregates. It removes operator workload counts, duplicated current policy and repeated historical payment evidence. Existing own-profile link and Overview/Payments/Settlements/Adjustments & Debt/Transactions remain. Current obligations never replace frozen offsets; unavailable evidence stays UNKNOWN. No Vendor financial action is added.

Focused local acceptance: PostgreSQL16.15 and18.3 each passed13 lifecycle/safeguard/pagination scenarios, five exact guidance controls, one repository-owned new reader regression and five actual authenticated route assertions. Reader observations and independent committed membership preserve financial authority. Candidate500 after paid500 remains distinct from historical gross1000. An unrelated Settlement problem permits healthy500 while same-Settlement unverified refund evidence still rejects. Whole Credit ownership and prior11 WP7 financial cases per major are retained where unchanged rather than repeated.

Targeted component/unit suites passed after explicit timezone/copy expectation updates; original failures and corrected executions are retained. The implemented guarded browser scenarios cover four viewer timezones, literal Support dates, Admin M2, Vendor V1/current R1, exact records, genuine holds/waiting/debt and three existing portable context/history cases. All66 retained browser identities and seven synthetic fixture hashes remain unchanged; the full two pinned Docker campaigns remain mandatory at separately authorized GitHub publication. Synthetic HTTP screenshots are separate from actual PostgreSQL/route evidence.

Local writer-body comparison verifies111 unchanged Finance service functions; only nine read-only presentation/queue function bodies differ. All141 migrations, schema, other financial writers, provider integrations, operational deadlines/schedules, authorization and activation configuration are unchanged. No production access, provider call, commit/push/merge or deployment occurred. Local acceptance does not constitute formal Finance Workspace closure or production acceptance.

Evidence publication: `FIN_HOTFIX_01B3_6_WP7_CONSOLIDATED_TIMEZONE_AND_PAYMENT_GUIDANCE_IMPLEMENTATION`. Six independently evidenced local roots are recorded separately from all48 prior entries. The FIN-UI-006 entry is explicitly payment-scope only; broader Scheduled Settlements/frozen-versus-current obligations are not silently closed. Conditional non-UTC Prisma risk, canonical runtime-calendar dependency, exact Logo questions, historical UNKNOWNs, external consumers, production workload/retention, FIN-DESIGN-011, activation/reversal, invoice concurrency/interruption, Recovery/provider requirements,01C/01D and P05 remain.


## 01C local candidate — handoff

The isolated candidate connects Settlement creation, existing automatic Approval, one-Settlement preparation, cancellation and Replacement assessments and contract-specific Correction guidance. Both Admin selectors require current server eligibility. Admin and Vendor source history show the original direct refund and its remaining balance. An approved zero target amount is financial closure without an EFT. Review the local evidence package before publication. Production applicability, external compatibility, banking, provider obligations, FIN-DESIGN-011, activation and 01D remain open.
