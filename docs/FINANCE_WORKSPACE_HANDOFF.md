# Finance Workspace handoff and chapter-entry guide

This is the reading guide. [FINANCE_WORKSPACE_OBLIGATIONS.json](FINANCE_WORKSPACE_OBLIGATIONS.json) is the authoritative portable register for the record-accessibility reconciliation and outstanding cross-module obligations. [FINANCIAL_BUGS.md](FINANCIAL_BUGS.md) remains the original financial bug/policy register; this guide does not replace financial authority or the automation roadmap.

## Current stage and owner decision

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
