# Finance Hotfix Architecture Decision D — Final defined-scope decision

**Status:** FINAL ARCHITECTURE DECISION; recovery development closed within documented scope; production adoption not activated. Finalized 2026-12-08 under explicit owner authorization.

**Classification:** D_FINAL_ARCHITECTURE_DECISION_COMPLETED_WITH_SPECIFIC_PUBLICATION_CONDITIONS.

This finalizes the existing D decision, using integrated candidate J. C3 was already selected by the owner; it is not selected again here. The owner-approved policy and completed recovery/history work are adopted as the architecture for subsequent controlled checkpoint publication and remaining Finance acceptance. This is not a production release, permanent implementation gate01C, full Finance acceptance01D, or authorization to activate the scheduler.

The existing filename is retained to preserve the established ADR path, despite its historical `_DRAFT` suffix. This status supersedes that suffix. The original draft remains unchanged in its original worktree with SHA-256 `cee58941c21a86abd0782a3ff99eacdd74141f52d9fba898545395971e1f948f`; an exact copy is retained in the new decision evidence. Its historical matrices are historical provenance, not current recovery status. This replaces the draft's pending recovery/policy/UI recommendations with the later verified decisions without rewriting the archive or consolidated register.

## 1. Baseline, composition and evidence precedence

Exact-main reference: `b30e90230e5f55afde932a69aad12c3a691d552b`. The source of this decision is verified integrated J, derived from I and H with the declared Admin history changes. K is a documentation-only copy; executable files, financial tests, package manifests/lockfiles, Prisma configuration/schema/migrations and CI are identical to J. Dependencies and generated clients are not architecture source and were not installed/copied into K.

J report `f73801387a41a2665a4f5fe3ae3fede78f0d0a686dfa65b77ec46df61fb92135`; J233-artifact manifest `7a35397c0202cfcc8f245ba3a27af62d7403ae118479d23dd8ee013740fdd118`; incremental J patch `94e62b0833eb5a2360bfc73afa241922acda70032b8ef6e571876d808f2c4d06`; source inventory `c6b7024ed04b4e5f1c82e9029ba18ade03bd5917a8ce8cab6b2f0d92eddd0594`.

Historical C2/C3, C3.1/1.1/1.2, C5/C6, runtime/observer/helper, retirement, H, preservation assessment, I network validation, approved policy and J reports retain their original scope, failures and dates. Later proven outcomes supersede earlier open recovery recommendations only within demonstrated scope. The historical117-finding register and51-operation writer map remain retained source material; D does not regenerate them or close their later lifecycle obligations.

## 2. Selected financial coordination

Retain original C3 shared Refund Adjustment authority and economic Vendor `FOR UPDATE` coordination. Four explicit Read Committed transaction owners remain:

|Owner|Financial boundary|
|---|---|
|Ordinary payout preparation|`preparePayoutBatch` / in-transaction preparation|
|Admin R1 preparation|`prepareAdminPayoutBatchWithR1`|
|Isolated R1 preparation|`prepareR1PayoutBatch`; existing route/worker connectivity unchanged|
|Normal Settlement DRAFT creation|`createDraftApprovalWithOrigin` / in-transaction creation|

Participating preparation/creation transactions acquire economic Vendor coordination before material financial reads, then applicable existing adjustment rows in ID order. Existing pending/partially-applied source rows are locked; absent future sources are not magically protected. Reservation/application helpers inherit their transaction owner. Preserve existing source ordering and Vendor/currency/source/line ownership, conditional writes and eligibility guards.

`assertRefundAdjustmentAuthorityConserved` checks exact requested Vendor sources, nonnegative original/applied/remaining, `original = applied + remaining`, and `applied + RESERVED <= original`. The helper does not independently establish every writer's participation, absent-source safety or complete attribution. `ACTIVE applications + FINALIZED = applied` remains the applicable existing reconciliation/service invariant; FINALIZED must not be added twice to applied.

Normal canonical Approval remains Serializable; it does not gain a new initial Vendor/Settlement lock. Controlled Replacement Approval remains Serializable with its existing Vendor coordination, exact cancelled predecessor, frozen cutoff and line/source identity. Its independent fresh Serializable bridge remains a separate read-only transaction. Existing cancellation boundaries and restrictions remain.

Successful automatic Approval, successful attempt link and immutable success event commit atomically in the canonical transaction. Failed transactions expose no approved authority or partial replacement obligations. Retry always invokes a fresh complete canonical transaction, with current financial validation; it cannot bypass guards.

C3 was selected for shared existing-source coordination and defensive conservation. C2 also prevented original focused defects; no unsupported C3-exclusive financial advantage or global Serializable equivalence is claimed. Failed RC Approval candidates, C4A2 variants, C5C2 index and P05 `FOR NO KEY UPDATE` are excluded.

## 3. Selected payable lines and open liability decision

Retain the owner-approved selected-line rule demonstrated by C3.1.1 and C5: valid previously selected400.00 remains400.00 when separate88.00 authority is approved later; that88.00 is available to a subsequent eligible payout. Do not silently reselect488.00 after valid selection.

This establishes later-approved-capacity behavior only. FIN-DESIGN-007 remains OPEN for prepared payout versus subsequently arising refund, correction, debt, cancellation or hold liability. D does not invent invalidation, rebuild, cancellation or consumption policy for those cases. Full R1 retained-capacity/lifecycle acceptance remains01B2B4 and its documented Serializable caller-contract dependencies remain visible.

## 4. Runtime and error authority

Verified integrated runtime: Node24.14.1; Prisma CLI/client/adapter-pg7.10.1; pg8.16.3; pg-pool3.14.0; pg-protocol1.16.1. Preserve exact lockfiles and existing scoped Prisma dependency corrections (`@prisma/config`→effect3.22.1 and Prisma→cross-spawn7.1.1). This is not a clean-audit or blanket security-acceptance claim; retained Fastify, URI, telemetry and frontend/tool maintenance findings remain separate.

The supported runtime migration replaced the native engine boundary whose actual canonical deadlock surfaced as unstructured UnknownRequestError. The adapter alone did not establish sufficient canonical rejection provenance. The application-owned PostgreSQL observer supplies supported pg Client/pool observation, exact operation/execution/transaction/connection attribution and structured server error/closure evidence. It does not patch engine internals or parse messages/logs for replay eligibility.

A supported server40001/40P01 at the exact main-owner statement or confirmed COMMIT-abort boundary can authorize the existing supported recovery category only after complete canonical rejection and validated closure. SQLSTATE alone from another session is insufficient. A transport Error stays unresolved, with no fabricated rollback.

Existing scoped observer integration in ordinary payout/password reset, runtime configuration, fresh-bootstrap scripts and CI migrate-status invocation is part of the cumulative validated candidate; none is newly changed by D. The schema.prisma cumulative difference concerns generator engine/config datasource placement, not financial models or database DDL; all137 migrations remain unchanged.

## 5. Adopted recovery architecture

|Capability|Required authority and retained scope|
|---|---|
|Immediate supported recovery|Same exact attempt, fresh complete Serializable execution; strict supported canonical-origin abort evidence and success reconciliation|
|Deferred technical recovery|Complete supported exhaustion, validated V1–V4 history, due/age, current DRAFT/readiness, root/parent lineage and existing shared allocation|
|Main-owner serialization/deadlock|Application-owned exact statement40001/40P01 observation plus confirmed closure; not generic Prisma/transport class matching|
|Main-owner COMMIT abort|Exact server abort observed at COMMIT with confirmed abort closure; no uncertain-response inference|
|Read-only helper recovery|Only existing replacement fresh bridge statement40001; exact same rejection association, separate helper/main identities and both rollbacks; immutable V4 proof|
|Exact success reconciliation|Authoritative header/actor/time/link/attempt/event and applicable source verification; no repeat financial execution|
|Managed ownership|Dedicated session ownership; independent workers cannot acquire competing authority; bounded capacity|
|Stale-owner fencing|Lifecycle-wide server-side ownership checks and durable same-row/financial-write fencing; rejected old work rolls back|
|Exact retirement|Vendor→Settlement→exact attempt ordering, existing terminal fingerprints and immutable exact marker; `replayPermission:false`|
|Interruption continuation|Separate strict managed-history/current-state/budget validation and deterministic successor authorization; `replayPermission:true` attributable to the new authority|
|Independent-worker claims|Deterministic successor/authorization identities and immutable history, not process-local flags|
|Shared allocation|No category-specific, retirement, restart or hold-successor reset of applicable chain allocation|

Retirement can establish that old authority cannot commit further effects, but cannot reconstruct an unknown cause or itself grant replay. Managed interruption continuation is a separate outcome-fenced contract, not broad retry of UnknownRequestError or generic TECHNICAL_FAILURE.

Known permanent failures, financial ineligibility, cancellation/manual completion, malformed or contradictory provenance and unsupported historical records remain excluded. Valid old V1/V2 histories retain strict interpretation; native historical errors are not relabelled as new-runtime observations. V3/V4 retain truthful producer identity and closure evidence. No historical record is rewritten.

Helper COMMIT40001 and helper40P01 remain unsupported for the helper grant. Do not transfer main-owner guarantees to these boundaries. No new recovery category is selected by D.

## 6. Actual uncertain COMMIT disposition

I tested real PostgreSQL protocol faults, not merely application exceptions after known commit. Committed-but-unacknowledged normal/replacement work reconciled exact existing success without duplicate execution. COMMIT prevented from reaching the server rolled back and later completed through the actual fenced managed-interruption worker. A withheld server COMMIT40001 response remained unresolved to the application, then used managed interruption rather than an invented immediate supported-abort grant.

While COMMIT delivery was delayed and the old owner remained active, local and independent workers created no successor. Independent-process contenders later produced one legitimate continuation. Retirement retained no replay permission; separate validated continuation carried new authority.

The delayed network schedule retained its ownership session. Simultaneous ownership-session loss at that exact pending-COMMIT point was not newly injected; unchanged H's separate fence schedules provide the explicitly retained boundary. Local simple-query TCP proof does not cover every TLS, partial frame, failover/promotion, partition, host-crash or production network configuration. Missing success alone is never rollback proof.

## 7. Owner-approved permanent Recovery Policy

Approval was explicitly recorded by J on2026-12-08. No renewed approval is needed for unchanged parameters.

|Parameter|Approved value|
|---|---|
|Allocated canonical slots per attempt|3|
|Maximum immediate retries|2 after initial execution|
|Deliberate immediate delay|None|
|Maximum deferred recovery rounds|2|
|Applicable logical-chain allocation|9|
|First/second deferred technical eligibility|60/120seconds after applicable parent completion|
|Stable jitter|0–10seconds|
|Scheduler interval|5minutes|
|Immediate startup sweep|No|
|Scheduled sweep concurrency|1 per process|
|Vendor dispatch|Sequential|
|Technical age window|60minutes from applicable logical root completedAt|
|Managed interruption age gate|No separate elapsed-age gate|
|Dedicated ownership capacity|2 per process|
|Main Prisma pool maximum|Existing local/default21|
|Initial scheduler-enabled process count|1, subject to deployment verification|
|Activation|Disabled until controlled adoption|

Preserve `C5C1_3_EXPERIMENT_V1` and exact historical policy interpretation. Eligibility time is not guaranteed execution time. Allocated slots, immutable authorization events, independently observed executions and financial successes are separate quantities. A crash can consume authorization without actual execution. The nine-slot rule applies only to established applicable technical/interruption chains, including their applicable hold successors, not unrelated hold-only recovery or manual Approval.

The earlier5/10-minute delay,0–60-second jitter and six-slot alternatives are not adopted. D changes no numerical value or configuration.

## 8. Completed Admin Recovery History

J extended existing Admin routes/page; see [API contracts](API_CONTRACTS.md#admin-automatic-approval-recovery-history-projection) and [backend architecture](BACKEND_ARCHITECTURE.md#owner-approved-automatic-approval-recovery-policy-and-read-only-history).

Current financial state, individual outcome, validated chain and consideration eligibility are distinct. Explicit root/parent/successor traversal does not depend on timestamps. Supported cause/SQLSTATE, retirement, continuation, allocated/authorized counts, technical due time, exhaustion/expiry and unavailable/contradictory histories are presented separately.

Allowlisted projection uses consistent Repeatable Read READ ONLY snapshots, batched bounds/sentinels, no live-owner query and no reconciliation/retirement/worker call. Admin authentication, Vendor/Settlement filters and bounded pagination remain. No replay, financial mutation or reset exists.

Missing historical error details cannot be reconstructed; actual execution count may be unavailable. History is not current financial-readiness or live-ownership proof. Truncated evidence cannot yield a definitive chain. Exact success may be established without knowing whether a transport error caused reconciliation. The original cause of a selected attempt is not inferred from a parent conflict.

## 9. Acceptance evidence and overlap

All following results are retained evidence, not new D executions.

|Area|Retained result and qualification|
|---|---|
|C5 combined|125 foundation+5 integration passing identities/version; original fixture failures and historical-only skip retained; earlier native-runtime candidate|
|C6|Local synthetic comparison and separate index read/write tradeoff; not final H/J throughput, production capacity or automatic index adoption|
|H standard|5,130pass,804skip,0fail|
|H final database/process|174pass; counts are completed executions, not all unique scenarios; original fixture corrections preserved|
|I actual network/process|30pass, PG16/18;26completed Vitest invocations; source identical to H|
|J standard|5,149pass,804skip,0fail;5,953registered; final823source hashes captured|
|J focused projection/component|55pass, overlapping final standard count|
|J bounded database acceptance|6completed executions PG16 and6PG18; repeated controls explicitly identified|
|J financial verification|105conservation/frozen-total+94identity/ownership checks=199applicable checks;0issues;49checkpoint+13final snapshots|
|J typecheck/backend/frontend builds|Passed|
|J local database-backed smoke|Passed PG16|
|J visual|Actual component passed with local fixture transport; real cookie/API tested separately|

These counts must not be added as one distinct coverage total. J's final pure display clarification was covered by final pure/UI/standard tests; earlier API/smoke invocations retain their own source identities. H's capacity/timestamp test corrections and J's fixture/display corrections remain in original evidence. No historical test is asserted to have executed against every later source revision. Zero/absent R1 claims do not validate nonzero full lifecycle behavior.

## 10. Defined-scope recovery closure

The two original C5C1 gaps have implemented and validated supported-scope solutions: exact supported raw/main-owner aborts can retry complete transactions; eligible supported exhaustion can recover within the approved bounded chain. Main-owner deadlock, helper statement40001, interrupted ownership and actual uncertain COMMIT now have their later demonstrated routes. Earlier native-only blockers remain true historical findings, not current universal exclusions.

Recovery development, defined-scope technical validation, permanent parameter selection and Admin history implementation are complete for this adopted composition. This closure excludes unsupported helper categories, permanent/ineligible or insufficient histories, unresolved authoritative outcomes, exhausted allocation and unproven production-specific conditions. It is not a promise every DRAFT eventually approves or every technical failure recovers.

## 11. Remaining Finance and P05 roadmap

Next: owner review → controlled non-main GitHub checkpoint publication → existing Finance lifecycle sequence below. No task is automatically executed by this decision.

|Obligation|Preserved remaining scope|
|---|---|
|01B2B4|R1 lifecycle, retained capacity, exact claims/releases/finalization and caller contracts|
|01B2B5|Financial Correction Credit/Deduction and relevant debt authority|
|FIN-DESIGN-007|Prepared payout versus subsequently arising liability; no extension of selected-line rule|
|01B2B6|Return and Cancellation Hold lifecycle/current financial interpretation|
|01B2C|Broader participating-writer safety, absent-source protection and lock ordering|
|01B3|Applicable corrections from proven findings; unavailable original detailed brief is not invented|
|01C|Later permanent implementation gate|
|01D|Final integrated financial/operational acceptance|
|P05|Paused Return development and existing remaining validation after Finance acceptance|

Retain P05 order: V03A-02B2 financial-offset interaction →02B3 Settlement Payment/Vendor Debt →02B4 final safety →02C proven lock integration →02D independence regression →V03A-03 related return/refund validation →V03B Support →V03C participating writers/Shopify shop identity →V03D mixed workload →V03E final acceptance and existing subsequent gates. Missing formal briefs must be recovered or clarified before their execution, not reconstructed from captions.

Preserve separate unapproved/deferred opportunities: allocation-leading index, independent technology/security maintenance, broader operational observability/notifications, code-quality/simplification, workflow-engine evaluation and previously proposed investigations (including C4A3, C5C1.2 and C5C3.1). Historical native-deadlock work has later scoped solutions; unsupported helper work is not automatically authorized. No new identifier or mandatory stage is created.

Historical P05 missing working copies remain a real observation. The later assessment established exact Git recoverability of2,091 inventoried missing project files, surviving two dirty edits and local commits; cause/actor and never-inventoried content remain UNKNOWN. D performs no restoration, dependency regeneration or backup task.

## 12. Production adoption conditions

This architecture is selected and validated within experimental scope, not deployed. Verify actual process/replica count and rolling overlap, all pool maxima, other clients, database reserved slots/admin headroom, dedicated session-level ownership compatibility (including any pooler), intended scheduler process flag, production runtime compatibility, and controlled activation/rollback planning.

Main pool21 plus ownership capacity2 is a per-process sizing envelope, not23 eager connections. Replacement's separate bridge uses the same main pool; do not double count a new21-connection pool. Initially use one verified scheduler-enabled process only. The existing disabled default is unchanged.

Production capacity, sustained overload fairness, conflict/deadlock/retry-storm frequency and live workload performance remain UNKNOWN. C6's earlier native-runtime synthetic measurements do not certify H/J capacity. Manual EFT and Mark Paid responsibilities remain unchanged.

## 13. Controlled publication handoff

The complete cumulative J/K-versus-baseline inventory and patch are retained in the decision evidence, including prior runtime/package/bootstrap/CI changes. D adds only this finalized ADR and necessary cross-reference/status updates in two existing docs.

Publication must use a controlled `codex/` non-main development/checkpoint branch. Do not overwrite or reset the current unrelated checkout or local-only P05 branches/dirty files. No push, PR, merge or deployment occurs in D.

Do not stage a worktree wholesale. Explicitly exclude local DBs, dependency/generated-client trees, builds, caches, .env/credentials, raw logs, private snapshots and compiler-generated vite.config.js/d.ts. The new projection fixture is self-contained synthetic test material; review/redact it as project test data, not a financial evidence dump.

Specific preparation condition: `src/fin-c5c13216-v3.test.ts` unconditionally reads a `/private/tmp` fixture at module load. It is not portable to a clean checkout. Other opt-in historical financial tests contain absolute evidence paths and fixed old port/directory assumptions. Their exact path/line inventory is retained. Before claiming a reproducible checkpoint, select which diagnostics remain local-only or port the minimum required fixtures/identity configuration without weakening assertions, under the publication task's explicit scope. Preserve excluded tests/evidence outside the checkpoint; do not delete them here.

Existing CI still requests Node20 whereas the validated integrated runtime is Node24.14.1. D does not claim that major20 fails, but final-runtime CI parity is unverified. The controlled publication task must resolve runtime alignment/appropriate acceptance without disabling required checks. Existing residual dependency/security adoption conditions remain explicit; no fresh audit or dependency change is authorized by D.

The technical decision is final within scope; publication is conditionally prepared, not an already portable production-ready release. The next task is the owner-reviewed controlled GitHub checkpoint, including the bounded preparation above. No broader architecture or performance investigation is needed to finalize D.

## 14. Controlled checkpoint preparation disposition — 2026-12-08

The later authorized publication task resolved D's fixture and CI parity conditions in its independent checkpoint worktree. The V3 test now imports a checked-in, allowlisted genuine synthetic three-history fixture, retaining all27 original corruption controls. Final ownership/network/Admin API opt-in regressions use portable history inputs and explicit disposable database identities;superseded experiments remain outside the branch in stable evidence. The self-contained J projection fixture remains unchanged. Both existing CI jobs now specify Node24.14.1 without removing gates. These are publication portability changes,not a new architecture or financial policy. Original D/K evidence and source identities remain unchanged.

Authenticated Render configuration verified the two relevant GitHub-connected frontend/backend services track main with automatic commit deployment and previews off;non-main Finance/P05 checkpoint pushes do not match these triggers. No service setting,production deployment or scheduler activation is part of checkpoint publication. Exact commit/remote verification and local acceptance results belong to the separate publication record;this ADR does not claim GitHub CI acceptance or release readiness.


## Option B checkpoint continuation — 2026-12-08

The owner explicitly permits publication of the verified technical Finance checkpoint with documented outstanding financial/concurrency regressions. Green CI is temporarily not a prerequisite for starting the existing lifecycle development. Green required checks remain mandatory before merge, release and production deployment. PR118 stays Draft and unmerged; no scheduler or deployment activation is authorized. This changes development sequencing gates, not financial architecture, recovery policy or business rules.

The complete individual classification of all53 retained failures, technical correction evidence, unchanged financial expectations and lifecycle assignments is in [the Option B classification](FINANCE_CHECKPOINT_OPTION_B_FAILURE_CLASSIFICATION.md).18 original failures have focused passing technical corrections;10 credit/DRAFT assertion violations are retained,24 financial/concurrency failures remain unresolved and one read-only metadata-pagination failure has an unresolved root cause. These counts describe the retained53-case set, not a fresh full CI result.

The independently verified100.00TRY credit omitted from a150.00TRY DRAFT belongs to01B2B5 and is cross-referenced to01B2C. Both operations committed, but no payout occurred. Serializable Apply retained a pre-lock snapshot while waiting on Vendor coordination. Introduction by C3 is UNKNOWN; no architecture fix or changed isolation is made here. FIN-DESIGN-007 remains open for later liability against already selected payout authority.

Existing recovery contracts are not reopened or declared violated merely because older tests expected two events, both competing workers to return fulfilled, or permanent stalling of every STARTED attempt. Tests now preserve exact owner/authorization evidence and, for the current approved interrupted protocol, exact old retirement plus separately attributed bounded successor authority. Unproven replacement/ownership schedules remain explicitly unresolved. No financial assertion is silently removed or marked expected-to-fail.

The next existing Finance task remains01B2B4 — R1 Financial Lifecycle. This checkpoint does not start it.01B2B5,01B2B6,01B2C,FIN-DESIGN-007,01B3,01C,01D and P05 retain their existing scope. Original reports, archive, consolidated register and historical ADR artifacts remain preserved.
