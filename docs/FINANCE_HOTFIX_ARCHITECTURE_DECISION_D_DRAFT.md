# Finance Hotfix Architecture Decision D — Final defined-scope decision

> Finance Workspace handoff: read [FINANCE_WORKSPACE_HANDOFF.md](FINANCE_WORKSPACE_HANDOFF.md) and the portable [obligation register](FINANCE_WORKSPACE_OBLIGATIONS.json) before the next chapter. Owner Option A preserves independent findings for their relevant chapters without correcting, waiving or permanently accepting them. Existing financial/automation decisions and dated evidence below remain unchanged.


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


## 01B3.2 local implementation and approved target — 2026-12-09

This addendum preserves the earlier decision chronology. K01–K04 are approved as documented in `FINANCE_SETTLEMENT_MODEL.md`; the Settlement-centric target is **not activated**. Historical FIN-DESIGN-007 A/B and all prior runtime reports remain unchanged. No C2/C3 reselection, Recovery replacement or production-policy change occurs.

In the isolated01B3.2 candidate, reviewed economic Vendor lock sites now use `coordinateFinancialVendor`: existing FOR UPDATE followed by raw `UPDATE "Vendor" SET "id"="id"`. A physical tuple version fences an old S/RR snapshot rather than pretending lock acquisition refreshes it. Logical fields, including Prisma-managed updatedAt, remain unchanged in verified baseline schemas with no user Vendor triggers. Normal canonical Approval now coordinates its provisional economic Vendor before validation, in addition to Replacement. Four C3 owners retain RC; all existing explicit S owners retain S. Reviewed paid Correction publishers, accepted refund/backfill and Return/cancellation/review publishers join before relevant financial writes, with provisional identity revalidation. No blanket retries are added. Existing exact source locks, conditional writes and conservation remain.

Order advisory ownership, when applicable, stays before sorted economic Vendors. Existing review/evidence, payout/Settlement/source and exact attempt ordering follows. Re-entrant helpers use the same transaction. The independent Replacement bridge stays read-only and never reacquires the outer Vendor lock. Managed Recovery ownership, attempt authority, success atomicity and authorized retry policy remain unchanged; financial coordination creates no successor permission.

This is defined-scope implementation/proof, not a claim that every mapped Finance writer or lifecycle permutation is accepted. Uncoordinated transfer/new SALE/integrity/operational publishers and inherited transaction lock composition still require their explicit caller contracts before a global guarantee. The C3.1.2 helper Serializable precondition comments remain: focused coverage does not discharge complete absent-source/current-authority substitution. The finalized-debt fallback is a distinct source-reconciliation defect, deliberately unchanged. No allocation index, P05 lock weakening, future application schema or monetary responsibility removal is included.


## 01B3.2.1 common-safety completion — 2026-12-09

This isolated continuation reconstructs the exact46-file01B3.2 candidate from its verified cumulative patch. The selected C3 foundation, four RC owners, existing explicit S owners, FOR UPDATE version fence, managed Recovery and K01–K04 approved-but-inactive target remain unchanged.

Material publishers now join the existing transaction: economic transfer/retry coordinates historical SALE owners and target Vendor in deterministic order; allocation split coordinates source/assigned owners before supersession. Order ingestion and Current-State Repair coordinate the complete affected order Vendor batch before allocation/ledger/FK writes and before inherited refund/Return/cancellation calls. Missing-SALE reconciliation uses the same order→Vendor boundary. The SALE helper documents these actual owners and does not create an independent transaction. Existing operational actionability acquires the order advisory lock; it must precede Vendor coordination. The reject/return-to-Vendor sites inherited from01B3.2 were corrected to that order. Transfer/split eligibility remains unchanged.

Integrity publication/resolution coordinates old/new allocation, transfer and explicit ledger scope, including prospective owners for a missing SALE. Scope is revalidated after coordination. Scanner-validated resolution rechecks the issue inside the owning transaction. The application root opens one transaction; supplied clients are existing caller-owned transactions. A callable `$transaction` property is not used to identify a root: the installed interactive client exposes that method. No nested independent owner or new generic retry is introduced. Root-versus-supplied-client entry responsibilities are explicit.

Actual automatic terminal customer-cancellation release and abandoned Return release were exercised at exact database write/commit boundaries. Provider responses are synthetic boundary fixtures; provider/network work remains outside financial locks. No Shopify policy, Return attribution, cancellation eligibility or21-day maturity rule changed.

C3.1.2 now has a precise alternative same-transaction contract for the reviewed C3 RC and existing S owners: coordinated publishers, economic Vendor version fence before decisions, post-fence current reads (RC) or stale-snapshot abort (S/RR), exact selected lines/currency/source identity, existing source locks, conditional writes, conservation and rollback. Public RR diagnostics remain observational and cannot grant writer authority. This is not arbitrary-caller/global isolation equivalence. Future Settlement-only application still requires its own compatible representation; it does not prevent01B3.3 development.

The finalized-debt fallback is separately corrected. Historical FINALIZED claims are retained. Ordinary no-offset fallback with debt history requires VERIFIED exact debt sources, complete attributable consumption, zero remainder/reservations, matching FINALIZED history and no foreign-currency debt. Mixed/outstanding/unknown/duplicate attribution remains protected; registered Admin preparation continues its existing R1 route when a verified nonzero offset exists. Direct isolated R1 still requires a nonzero offset. No new debt offset is created for fully consumed history.

Runtime evidence is scoped, not universal deadlock freedom or production throughput acceptance. No future monetary activation, schema, recovery-policy change or permanent adoption occurs. Stable evidence: `SPORGYM_FINANCE_PUBLICATIONS/FIN_HOTFIX_01B3_2_1_COMPLETION`.01B3/01C/01D remain incomplete.


### 01B3.3 local inactive implementation boundary

Owner clarified common authority-date FIFO, permanent category-independent equal-time technical order, explicit-or-once-captured manual cutoff and automatic outstanding-source carry-forward. There is no mandatory21-day floor; existing Vendor-specific maturity is unchanged. Current C3, Recovery and historical Scenario A/B remain. The local target introduces explicit Settlement calculation/application version records and an isolated compatible-consumer fence; it is not architecture reselection or operational activation. Historical compatibility, Payout separation, visibility, permanent integration and final acceptance remain separate. See `FINANCE_SETTLEMENT_MODEL.md`.

### 01B3.6.1 — Backend read-model implementation boundary

Owner approval covers Admin Finance Overview, Vendor Settlements/Payments and extension of Adjustments & Debt. WP1 implements backend read contracts/GET position only. Finance display/activity dates use **Europe/Istanbul**; this replaces the prior plan's Vienna proposal without changing financial cutoff or scheduler authorities.

The new orchestrator composes existing Settlement contract, monetary application/source reconciliation, canonical eligibility/maturity calculator and whole-Settlement payment restriction reads in one read-only Repeatable Read snapshot. Narrow candidate-query/source exports preserve financial writer formulas, isolation, coordination strength, FIFO and mutation registration. Financial/current economic ownership remains distinct from operational assignment. No historical records or balances are rewritten to make a projection complete.

Prospective quantity-only evidence is approved as a WP3 dependency: exact SALE/allocation-item provenance at source creation, valid DRAFT copying and exact replacement reuse where present. No writer metadata, product snapshot, backfill, whole-Order quantity or price-ratio inference is implemented in WP1. Historical missing quantity remains UNKNOWN.

The local evidence package is `FIN_HOTFIX_01B3_6_1_BACKEND_READ_MODELS_IMPLEMENTATION` under the existing Finance publications directory. Its complete result/manifest records executed scopes, corrected reader/test defects, runtime identities and limitations. WP1 does not close historical attribution gaps, multiple-return attribution, metadata pagination, FIN-DESIGN-011, target reversal/activation, recovery limits, P05, 01C or 01D. It does not initiate WP2 or select another architecture/payment policy. Publication, activation and rollout remain separately gated.


### 01B3.6.2 — Admin and Vendor Overview local implementation

The candidate integrates WP1 at Admin `/admin/finance` and existing Vendor `/finance` Overview. Existing operational Finance entries and Vendor Transactions remain. Admin global reads carry no fabricated Vendor context; page-local selection does not redirect the canonical Vendor context used by other workflows. The shared panel renders backend contract/currency amounts, verification, estimates, source distinctions and Europe/Istanbul timestamps. It performs no financial total or cross-Vendor net calculation and grants no execution authority. UNKNOWN is not zero; historical header and actual prepared amounts remain separate; prepared and held subsets can overlap.

A separately owner-approved read-only extension adds complete per-Vendor `vendorBreakdown` amounts/coverage to Admin responses in the existing snapshot. Vendor responses omit it. The original amount semantics and financial writers are preserved. No financial business rule, writer lock/isolation, FIFO, carry-forward, maturity, banking rule, recovery policy, schema/migration or target activation changes. Frontend-only compilation remains independent of backend dependencies; the shared DTO file is pure types.

Focused actual PostgreSQL16/18 checks establish the new breakdown's scope, attribution and same-snapshot behavior. Frontend API/component/page checks establish exact formatting, UNKNOWN/estimate distinctions and scope changes with delayed/cached responses. Browser visual proof uses local synthetic responses and is labelled accordingly. WP1 financial proof is retained, not counted as new WP2 execution. Production-scale performance, complete period filtering (WP6), full registries/details and prospective quantity evidence (WP3) remain separate. WP2 evidence is retained under `FIN_HOTFIX_01B3_6_2_FINANCE_OVERVIEW_IMPLEMENTATION`. No staging/publication/activation or WP3 execution occurs; owner review remains the next gate.


### Admin Finance Scope Correction 01 — owner-approved direction

Binding direction is **Vendor-scoped Finance + Global Operational Visibility**. Earlier global monetary Overview presentation approval is superseded; financial authority and completed evidence are preserved. The bounded local correction changes only `/admin/finance`: existing verified canonical selection and shell selector, explicit selected-Vendor Admin position requests, no financial request before verification, no All Vendors control or visible breakdown. Old URL scope never selects a Vendor automatically; mismatch requires manual matching selection or explicit URL-scope removal.

The existing backend global/selected reader, required Admin breakdown DTO validation and system contracts remain unchanged. No new authorization policy, financial rule, writer/isolation/lock change, scheduler activation/configuration, schema, migration, payment unit or banking/recovery change occurs. Vendor Overview and other working-screen implementations are preserved. Existing exception/system access and automatic Settlement independence remain; later scoped-screen corrections are not represented as complete.

WP3-A readiness findings remain. WP3-B, Correction 02 and subsequent packages are not initiated. The inherited WP2 global/per-Vendor UNKNOWN coverage proof obligation and production-scale acceptance remain open. Local focused UI/context/browser and dependency-isolated build evidence is published under `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_01_OVERVIEW`. Stop for owner review before further correction or publication.

### Admin Finance Scope Correction 02 — Scheduled Settlements local correction

Following owner review of Correction 01, the binding Vendor-scoped Finance + Global Operational Visibility direction is applied only to the Scheduled Settlements working area. It reuses canonical verified selection and AppShell; no additional context persistence, default Vendor or authorization policy is introduced. Working preview and manual scheduled DRAFT requests always name the selected Vendor. The former empty-filter multi-Vendor creation path and independent optional working filter are removed from this screen. The global manual job endpoint remains unchanged and is not exposed as a selected action.

A context-generation-keyed working component clears previous data, confirmations and Replacement targets. Read versions and synchronous context checks reject delayed/out-of-order results and stale clicks, including before React commits a context update. Creation captures exact preview/run date; action identity cannot be replaced by a highlighted row. Confirmed requests are not repeated on context change, and already-submitted operations are not represented as cancelled or rolled back. Existing Replacement authority and durable same-request reconciliation remain; foreign exact references still require the Approval screen's explicit manual-switch handling.

The existing read-only latest-job inspection is separately labelled system-wide and remains visible with no selected Vendor after session readiness. It preserves job-level error without Vendor attribution, exact links and all available cross-Vendor evidence. Vendor selection does not control background execution. Existing one-off status refresh after creation remains; no polling or new operational dashboard is added. General/unassigned operational-error coverage beyond the latest-job response remains an identified Correction 05/integrated-review dependency.

Local focused frontend/context/adjacent-navigation acceptance and guarded browser evidence are retained in `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_02_SCHEDULED_SETTLEMENTS`. Browser mutations are intercepted; no real financial jobs, providers or historical databases are run. Backend production source, financial writers, schedulers and all 141 migrations are preserved byte-for-byte. No financial business rule, isolation/locking, retry policy, schedule activation/configuration, banking or payment behavior changes.

Correction 01 and WP3-A remain preserved. Correction 03–05 and WP3-B are not started. The WP2 global/per-Vendor UNKNOWN reconciliation obligation remains open despite removed global monetary presentation; production-scale performance, external global consumers and deployed scheduler activation remain UNKNOWN/unmeasured. This is local scoped acceptance only, not production or full Admin Finance acceptance. Stop for owner review before Correction 03; no Git publication or activation is authorized here.


### Admin Finance Scope Correction 03 — remediation-access gate blocked

The starting cumulative candidate exactly matches accepted Correction 02. Target direction remains Vendor-scoped Finance + Global Operational Visibility; no Refund Adjustments implementation has been applied while this gate is unresolved.

The existing global legacy review path exposes records with `observedVendorId:null`, including supported multi-observed-Vendor grouping. Exact selected-Vendor filtering excludes those records. Existing Admin Acknowledge, Resolve and Reopen actions operate on the exact legacy review ID with actor, status/freshness checks and audit events, independently of a selected Vendor. They update review bookkeeping, not financial Correction amounts or economic ownership. The only verified application UI consumer is the current Refund Adjustments legacy detail/actions panel.

Correction 03 requires separate global inspection to remain read-only and explicitly requires owner review if an existing unassigned remediation action cannot be reached through selected-Vendor work (brief section 11). Removing these three actions from a new read-only inspection section would remove their only verified UI access for unassigned records; assigning a Vendor or silently retaining global mutations is not authorized.

Required narrow owner decision: whether existing Acknowledge/Resolve/Reopen review-bookkeeping transitions may remain in the separately labelled Admin exception area for unassigned legacy records, retaining exact review identity, existing actor/freshness/idempotency/audit requirements and no Vendor assignment. This proposal grants no financial Correction, Credit/Deduction/Debt, global Sync/backfill or financial-writer permission. It is not approved by this note. An alternative is an explicitly owner-approved replacement remediation workflow; none is invented or implemented here.

Application source, tests, APIs, backend, schema/migrations, Correction 01/02 and other workflows remain unchanged. No runtime tests, browser writer fixtures, builds, databases or providers were run because the material policy gate precedes implementation. Evidence is retained in `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_03_REFUND_ADJUSTMENTS`. Correction 03 acceptance is blocked, not partially accepted. Correction 04 and WP3-B are not started; inherited WP2 UNKNOWN reconciliation, performance, global visibility and activation obligations remain open.

### Admin Finance Scope Correction 03 — resumed under resolved owner decision

The earlier blocked Correction 03 result remains historical evidence and is not relabelled as successful. The subsequent Legacy Refund Exception Origin Audit established code/history and conditional null-summary behavior, but no retained actual null review or verified current financial writer scenario producing one. Upstream product publication enforcement remains outside this repository; local Order allocation still requires resolved Vendor identity. No attribution, Shopify or Order-ingestion change is implied.

The owner has resolved the gate by approving Option B: preserve existing exact-review Acknowledge/Resolve/Reopen controls for unassigned legacy records, with unchanged Admin/actor/freshness/idempotency/audit requirements and no artificial Vendor. The owner rejected a dedicated null-Vendor screen or centralized Exception Management development. The bounded implementation therefore reuses the existing legacy list/detail/history component inside this page's labelled expandable inspection access; ordinary Refund Adjustment, terminal review, Correction and legacy work use the verified canonical selected Vendor. Global inspection provides no monetary Correction, global Sync or backfill. Known observed-Vendor records guide manual selection for ordinary working actions. No new backend authority or financial rule is selected.

Legacy observed Vendor remains an observation summary, not interchangeable with terminal economic Vendor or financial source ownership. Existing review transitions remain nonmonetary bookkeeping; Resolve does not repair finance, clear its evidence classifier or automatically retry reconciliation. The finding description `LEGACY_REFUND_NULL_VENDOR_CURRENT_OPERATIONAL_REACHABILITY_UNKNOWN` remains open; synthetic null UI fixtures do not establish current operational necessity or production population. Its unknown frequency is not an implementation blocker under the owner's explicit preservation decision.

Working query generations, response identity checks and action guards protect A-B/A-B-A, session/storage invalidation, exact detail/preview targets and duplicate clicks. Admin reason/no-EFT drafts bind to current review freshness and fingerprint. Existing inspection has separate Admin-session/exact-review ownership; incidental Vendor selection is omitted from its exact-review transport. This does not cancel already-submitted operations or grant automatic replay. Existing financial eligibility, source applications, residuals, amounts, FIFO, carry-forward, no-EFT semantics and historical/target distinctions remain.

Focused local frontend/guarded browser and isolated-build evidence is retained in `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_03_REFUND_ADJUSTMENTS_IMPLEMENTATION_RESUME`. Browser mutations are intercepted and null examples are synthetic. Backend, writers, schedulers and all 141 migrations are preserved. Correction 01/02 and other working-screen implementations remain unchanged. WP2 UNKNOWN reconciliation, scale/performance, complete exception visibility, external consumers, deployed scheduler activation, historical missing quantity and prior financial findings remain open. Correction 04/05, WP3-B and later packages are not started; this is not production or full Admin Finance acceptance. Stop for owner review before Correction 04; no staging, commit, push, merge, CI or deployment is authorized here.

### Correction 04 — selected-Vendor Payment Preparation

Owner-approved Vendor-scoped Finance + Global Operational Visibility is applied only to the existing Payment Preparation route. The existing canonical shared verified Vendor context replaces the independent ordinary filter. No verified selection means no working financial reads/actions. Existing exact payment authority and preparation/review/Mark Paid/cancellation/R1 cashless contracts remain; no financial rule, bank/EFT responsibility, grouping, membership, amount, lock/isolation or target activation boundary changes.

Existing failure-history presentation is reused for selected work and a separate labelled same-page read-only global inspection disclosure. Exact failure resolution remains reachable under its historical Vendor's verified working context, preserving Admin actor/reason, guarded OPEN→RESOLVED event, conflict reconciliation and uncertain-response behavior. No global resolution exception is granted; no dedicated exception screen/dashboard is built. Current producer uses verified Vendor identity; no speculative null-record operational requirement is inferred. Resolution records investigation only and does not retry payment or change monetary authority.

Generation-scoped caches and synchronous live context/action-target guards invalidate old confirmations and suppress obsolete readiness/Payout/error/result presentation. Exact response identity is validated. Already-submitted requests retain their original scope and are not automatically repeated. Correction01–03 source and existing operational links remain unchanged. Actual frontend tests, intercepted local HTTP browser fixtures/screenshots, isolated frontend build and byte-preservation evidence are published in `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_04_PAYMENT_PREPARATION`; synthetic responses do not prove an EFT, committed financial transaction or production population.

All inherited obligations, especially WP2 UNKNOWN reconciliation and Correction05 integrated contract checks, remain open. Correction05 and WP3-B are not started. Stop for owner review after this local correction; no staging/commit/push/CI/merge/deployment or production acceptance.

Correction04 focused local result: 240 unique unit cases and two guarded Chromium scenarios passed, with zero final failures/skips. The final dependency-isolated frontend build and diff check passed. Retained originals include an incorrect readiness-helper import, six adapted canonical-context fixture expectations, one query-notification timing assertion, and a real Strict Mode effect-ordering issue that left selected failure history loading. The latter was fixed within the frontend activity guard using layout-effect lifecycle ordering and is covered by a Strict Mode A→B→A regression and the final browser run. No financial assertion/value was weakened and no financial writer executed. These results do not close integrated UNKNOWN reconciliation or production acceptance.

### Correction 05 — integrated acceptance, owner-review gate

Corrections01–04 and existing Settlement Approvals/Transactions passed integrated selected-Vendor scope acceptance using the unchanged canonical context and exact-object authority. Approved global schedule inspection, legacy inspection (including only the specifically approved unassigned Acknowledge/Resolve/Reopen controls), and read-only global payment-failure history remain. Payment-failure resolution stays in its historical Vendor's verified working context; no legacy exception is generalized. Financial formulas, expected amounts, currency/precision, UNKNOWN/subtotal interpretation, manual EFT/Mark Paid, cancellation, FIFO/carry-forward, payment units and Admin permissions remain unchanged.

Executed697 unique unit/contract cases and12 unique guarded browser scenarios, plus isolated frontend tsc/build. Real middleware/route registration with mocked token/persistence contracts proves the retained Correction03 header and independent limit1 pagination behaviors; this is not database-backed financial proof or real-token cryptographic validation. Browser source is the actual local app, with intercepted synthetic HTTP and mutations. Two original browser test assumptions were corrected, with failed reports/traces retained. No production application or backend source correction was necessary. Exact request/ownership matrix, open-obligation register, screenshots/network/console evidence, patches and hashes are retained in the new Correction05 publication.

WP2 global/per-Vendor UNKNOWN monetary reconciliation remains NOT EXECUTED for this package and retained for WP7; UI removal does not retire its global backend contract. Production-scale acceptance, broader exception completeness, external API consumers, deployed scheduler flags, null legacy current reachability, missing historical quantity/Order proof, WP3-A prospective metadata/authorization, earlier financial findings, target reversal/activation, Recovery limits, Logo/provider dependencies, FIN-DESIGN-011, P05/01C/01D boundaries remain open. No new future-task assignment or business rule is selected. Scope-correction candidate is ready for owner review before resuming WP3-B; no automatic continuation, staging/commit/push/CI/merge/deployment or production acceptance.

Correction05 visual review also identified an invalid synthetic workflow-count DTO. Its supported keys were corrected and the integrated browser assertion now requires accepted counts; this was a fixture issue, not an application defect. Original fixture snapshots and browser artifacts are retained.


## WP3-B — Order-based Settlement details (local implementation)

The binding architecture remains Vendor-scoped Finance with preserved global operational inspection. Corrections 01–05 are retained. This package adds only the approved Settlements tab, the shared Order summary, read-only Settlement registry/detail and prospective quantity evidence. It does not activate target payment operations or implement WP4–WP7.

### Quantity-only evidence

`FinanceEvent.metadataJson.saleQuantityEvidenceV1` is written only on an existing genuinely new `SALE_RECORDED` event. Version 1 contains `producer`, `capturedAt`, exact ledger/economic Vendor/local Order/external Shopify Order/allocation/currency/frozen gross identities, `items:[{allocationItemId,localOrderItemId,quantity}]` and immediate split/transfer predecessor lineage. The namespace contains no SKU, barcode, product title, variant, catalog price or descriptive product snapshot. Quantities are positive safe integers with unique item identities. Invalid evidence is unavailable quantity, not a financial rejection or an adjustment.

Actual producers are ORDER_INGESTION, CANONICAL_ORDER_REPAIR and MISSING_SALE_RECONCILIATION through the existing common SALE helper; SPLIT_REMAINING and SPLIT_CHILD for exact full moved/remaining rows; ECONOMIC_TRANSFER and ECONOMIC_TRANSFER_RETRY for validated predecessor proof under the target financial identity. LOCAL_SALE_AUTHORITY identifies a direct common-helper call. Repair capture is repair-time evidence, never verified original purchase-time evidence.

Identical existing SALE replay preserves its original event/evidence. Event-less pre-material historical repair retains the previous behavior and does not backfill quantity. Split checks existing predecessor proof against revalidated full rows; contradictory proof cannot establish successor quantity. Transfer never substitutes current allocation membership for missing or invalid source proof. No source event, event enum, deterministic ledger ID, event count or idempotency key was introduced or changed.

DRAFT creation batch-reads exact selected SALE ledger/event evidence inside its existing transaction and copies validated evidence into `SettlementApprovalLine.sourceSnapshotJson.saleQuantityEvidenceV1`. Approval preserves frozen snapshots. Controlled Replacement copies only an exact matching predecessor line/ledger/monetary tuple; it does not upgrade missing predecessor proof from source events or the current allocation graph. Existing transaction owners, Vendor locks, lock ordering and isolation levels remain unchanged.

Quantity DTO semantics: VERIFIED has an exact decimal-string `total`; UNKNOWN has `total:null` and a separately labelled decimal-string `knownSubtotal`, `records` and `unknownRecords`; non-sale quantity is NOT_APPLICABLE with no complete total. Missing evidence is never zero. No historical reconstruction or backfill is performed.

### Read contracts and authorization

* `GET /finance/settlements` resolves the authenticated linked Vendor or existing authorized Admin-selected Vendor header using the existing Finance resolver. It accepts no query override or activity filters. It returns an allowlisted latest-50 registry with `coverage:{limit:50,returned,hasMore,complete}`. This bounded current-authority registry is not complete payment history or a WP6 pagination implementation.
* `GET /finance/settlements/:id` uses the same authorization and rejects foreign/unavailable Settlement identities with 404. It accepts no Vendor query override. Related reads use one Repeatable Read, READ ONLY snapshot, with no writer coordination locks.
* Existing `GET /admin/finance/settlement-approvals/:id` retains Admin exact-object authority and gains `orderSummary`. The existing raw Admin detail and the added summary are read in the same read-only snapshot. Ordinary frontend use retains the verified selected Vendor and explicit mismatch/manual-switch convention. Other callers of the existing detail service retain its default behavior.

The new role-safe DTOs include exact Settlement identity/status, frozen totals, Order rows, quantity coverage, separately signed direct REFUND evidence, separate exact Settlement-level applications, applicable payment evidence and authorized predecessor/successor references. Minor units are decimal strings. They exclude raw financial/provenance JSON, staff actor data, internal notes, provider payloads, bank/contact data and sibling product items. Vendor visibility reuses WP1 current-economic-authority rules. DRAFT is not approval; CANCELLED is history; replacement is a relationship, and payment is independent evidence, not a new Settlement status. Invalidated former-owner item detail remains excluded; existing legitimate recorded payments remain preserved by the established payment projection.

Order grouping uses local Order ID plus economic Vendor within exact selected Settlement membership and currency. Displayed Order numbers are labels. Each selected SALE ledger is counted once. Missing historical Order association gets its own UNKNOWN exact-member row. No full Order quantity or unrelated sibling allocation is loaded to reconstruct quantity. Frozen SALE `amountMinor`, `commissionMinor`, `commissionVatMinor` and `payableImpactMinor` supply the Order money; header commission is not distributed to Orders. REFUND lines remain separately signed. Adjustment, Debt and Correction applications remain at Settlement level. Target Credit is marked `includedInBase:true`; it is not added again to `baseNetMinor`.

### Presentation, compatibility and validation

The shared summary is additive to the existing Admin review workspace. Finance Overview and Transactions remain; only Settlements is added. Existing AppShell/context/session verification is reused, with role/Vendor/session-generation/exact-resource query keys, separate inactive-detail/registry cache identities, no previous-scope placeholder, and an exact response-scope check. Context changes remount the scoped panel. No new persistent selection, default Vendor, polling or automatic URL switch is introduced. Timestamps use Europe/Istanbul. The narrow table scrolls within the page.

Focused actual PostgreSQL 16/18 acceptance includes actual creation/repair/reconciliation callers, replay, split/transfer/retry/rollback, DRAFT/Approval/Replacement copying and rollback, exact Order grouping, multi-Vendor isolation, UNKNOWN coverage, read-only snapshot concurrency and real route authorization. The accepted 10,000 sale − 1,000 commission − 200 commission VAT = 8,800 entitlement; +200 Credit already in 9,000 base; −880 Adjustment −100 Debt = 8,020 final regression was executed using the existing legitimate Correction producer. The existing 8.80/13.20 source-obligation Replacement regression was executed on both versions. Namespace coexistence with target R1 applications and invoice snapshot-builder/guard compatibility were tested. Existing immutable invoice requests were not rewritten.

The narrow inherited WP2 global/selected UNKNOWN reconciliation was executed on both database majors, including a nonzero known subtotal, null complete total, exact records/unknownRecords, coverage.unknown and selected UNKNOWN Vendor equivalence. This closes that specific missing assertion obligation locally, not the overall WP7 financial acceptance campaign.

Actual browser proof uses intercepted, contract-compatible synthetic HTTP responses and guarded loopback access. It is separate from the PostgreSQL writer/reader proof. Runtime logs, exact counts, original failures, corrected reruns, screenshots, patches and hashes are published in `FIN_HOTFIX_01B3_6_3B_ORDER_BASED_SETTLEMENT_DETAILS_IMPLEMENTATION` under `/Users/onur/SPORGYM_FINANCE_PUBLICATIONS/`. Synthetic browser balances are not production balances.

Remaining obligations include unavailable historical quantity/Order/descriptor evidence, multiple-return attribution, metadata pagination, target reversal/activation, Recovery limits, Logo/provider dependencies, FIN-DESIGN-011, production-scale performance, complete operational exception coverage, external global consumers, deployed scheduler activation and LEGACY_REFUND_NULL_VENDOR_CURRENT_OPERATIONAL_REACHABILITY_UNKNOWN. Existing global backend contracts and operational inspection remain. No production query, provider call, historical backfill, payment/EFT, schema/migration change, permission change, staging, commit, push or deployment was performed. WP4 requires owner review and separate authorization.

## WP4 — Financial Source History implementation and local acceptance

The owner-approved next package adds authoritative, read-only source registry/detail and the Vendor Adjustments & Debt tab. Corrections01–05 and WP3 are preserved. No new monetary formula, financial lifecycle, ownership rule, writer, schema/migration, scheduler, banking/EFT/Mark Paid behavior, provider integration or global monetary mode is introduced.

The implementation extends the existing Finance read-model transaction and source reconciliation, exposes two typed `/finance/obligations` GET contracts through existing authenticated linked/selected Vendor resolution, and reuses a small shared FinancialSourceHistory panel in Admin Refund Adjustments and Vendor Finance. The panel consumes backend amounts, distinguishes positive Credits, and keeps origin references separate from consuming Settlement history. It does not allocate obligations across later sale Orders. Original source identities remain unique; historical counters, exact R1 claims/events and target applications are reconciled rather than added independently. Whole Credit ownership and historical approved Deduction coverage retain their established contracts. Missing attributable historical offsets remain UNKNOWN with explicit known subtotals; availability is never inferred from visible history rows.

Technical decisions: visible registry coverage is100 with exact independent detail, without WP6 filters/cursors; all financial authority remains untruncated within the owning read snapshot. Existing WP1 reconciliation remains unchanged. The nonlocking diagnostic helper has an opt-in known-attribution projection with unchanged default writer output. Outstanding is projected from source-specific existing applied/finalized fields, separately from availability and payment evidence. Source-origin Settlement/Payout references use existing exact identities. Related links reuse exact Order transactions, existing Admin Approval detail and authorized WP3 Settlement readers. A wrapping/scrollable existing tab bar fixes narrow layout after the new tab. Real/mock dispatch is explicit; failed real requests never fall back.

Preservation includes selected Admin working context, linked Vendor identity, generation/session/cross-tab invalidation, existing Correction review/Apply freshness/fingerprint/no-EFT authority, selected Legacy Sync, and global legacy inspection with only the specifically approved unassigned Acknowledge/Resolve/Reopen controls. Existing global backend capabilities remain. No Payments tab, new exception screen, global Sync/backfill or financial action was added.

Fresh task-owned PostgreSQL16.15/18.3 clusters use unchanged141 migrations and existing Node24.14.1/Prisma7.10.1/PrismaPg7.10.1. Focused reader and existing authority fixtures independently reconcile committed state and exercise deterministic concurrent Approval barriers. They prove one880 source consumed500+380, provisional release/reuse, historical40/target60 independent ownership for Adjustment/Debt, whole Credit ownership/release, Deduction100 consumed50+50 and historical coverage, Correction-origin Debt17.60 with historical10/target7.60, aggregate attribution UNKNOWN with a known10 subtotal, exact origin/payment references, registry100/101 coverage, authorization and SELECT-only source reads. The existing narrow WP2 global/selected UNKNOWN assertions were executed and remain locally passed. No retained historical cluster was started or reused.

Original failures are retained: a too-strict optional historical line/source check corrected to the actual exact application link; missing fixture evidence/partial-capacity settings; an incorrect test helper property; exact-global-test fixture isolation; stale backfill transaction mocks; and narrow tab overflow. Monetary assertions were retained. No writer change was needed. Browser fixtures intercept all mutations and establish synthetic frontend compatibility, not database or production financial behavior. The final guarded Finance browser suite passes16 scenarios, including previous scope/legacy/payment-failure boundaries and new source history.

The isolated publication `FIN_HOTFIX_01B3_6_4_FINANCIAL_SOURCE_HISTORY_IMPLEMENTATION` retains exact commands, case-level execution/failure/rerun records, source preservation, original baselines, patches, screenshots, network records, database identities and a verified manifest. The complete report and open-obligation register distinguish WP4 acceptance from historical UNKNOWNs and production acceptance. Historical quantity/Order/descriptor gaps, multiple-return attribution, metadata pagination, target reversal/activation, Recovery limits, Logo/provider requirements, FIN-DESIGN-011, scale, broader operational exception completeness, external global consumers, deployed scheduler activation and legacy null-review reachability remain open. WP5–WP7,01C,01D and P05 boundaries remain unchanged. Owner review is required before WP5 begins; WP5 was not initiated.


### R01A historical financial candidate truncation correction

Owner-authorized R01A corrects the R01-confirmed F06 defect through one production-file change: remove the pending financial candidate `take` in `settlement-refund-adjustment-eligibility-diagnostics.service.ts`. The bounded diagnostic sample remains separate. `settlement-approval.service.ts` and all financial application/counter/claim/payment writers remain byte-identical to the R01 baseline. Existing filters, creation-time ordering, Vendor/source locks, transaction owners/isolation and conditional financial writes are preserved. No new tie-breaker, business rule, arbitrary financial maximum, schema/migration or target activation is introduced.

Fresh task-owned PostgreSQL 16.15/18.3 validation demonstrates corrected 101-source net 9,900.00 TRY, 150-source net 5,000.00 TRY and reserved-window net 15,000.00 TRY, with ordinary preparation/REVIEW/synthetic completion, exact independent committed-state reconciliation, capacity-based carry-forward, target controls, release, concurrency and rollback regressions. A 350-source test is a workload input, not a limit or production-scale acceptance claim. Original test-invocation failures and corrected reruns are retained externally; no monetary assertions or timeouts were weakened.

The complete Record Display Limitations Audit register remains open. F06 awaits independent R01B acceptance; F01–F05 and all other access/history findings are not resolved. Production population/exposure, completed-payment remediation, historical UNKNOWNs, Recovery/provider requirements, target activation, production-scale validation, later WP5–WP7/01C/01D and P05 boundaries remain preserved. Stop for owner review before R01B.

### R02B complete registry pagination implementation

The owner supersedes R02A's proposed 50/100 split: Settlement, Vendor Financial Source and shared Admin Financial Source registries all retrieve50 records per response, without total record/page/age caps. This changes presentation discovery only. The historic WP3/WP4 bounded implementations above are retained as history and superseded for these two registries. No Transactions or application-wide standardization is included.

Existing role-safe Finance readers perform complete authorized financial reconciliation and verified reference/filter/count evaluation before keyset selection in their existing READ ONLY Repeatable Read owners. Settlement ordering remains createdAt/id descending; source ordering is establishedAt descending nulls-last, exact type/id ascending. Query-bound cursor hints include authenticated actor/audience/Vendor/page size; authentication and exact ownership are independently enforced on every request. Additive page metadata distinguishes matching and unfiltered authorized counts, while existing complete coverage means a first response containing the whole unfiltered registry.

Existing panels provide Next/Previous, Apply/Clear/Refresh, full-reference search, supported source/Settlement/verification/currency/date/lifecycle filters, retry and accurate counts. A local hook in the existing source-history component serves only these two registries; no new application-wide framework or independent Vendor selector is created. Confirmed navigation is preserved on failed Next. Exact details have separate identities and remain available beyond visible pages. Context/query changes clear obsolete targets. Results remain live between requests; refresh is necessary for ahead inserts or records moved by updates.

Fresh task-owned PostgreSQL16.15/18.3 acceptance covers0/1/49/50/51/99/100/101/350/1000 for both registries, independently compares full authorized identities, all four source types, query/context token rejection, verified references, date/filter/count behavior, independent exact details and unchanged financial authority.350 traverses7 pages;1000 traverses20. Historical UNKNOWN remains UNKNOWN. Existing monetary regression expected values are retained. The isolated exact-global regression runs separately because its original expected amounts require an otherwise empty financial fixture database. No financial formula or writer is modified; F06 remains F06_LOCALLY_CORRECTED_AND_INDEPENDENTLY_ACCEPTED.

Actual guarded browser evidence uses synthetic HTTP responses through real frontend transport, distinct from PostgreSQL authority proof. It covers both roles, navigation, older records, search, failed-next retry, selected details, narrow layout and context isolation, alongside preserved Finance scope/legacy/payment-failure controls. Original fixture/assertion failures and corrected reruns are retained in the isolated R02B publication. Builds include dependency-isolated frontend compilation with existing shared pure source modules available and backend dependencies absent.

F01/F02 receive local acceptance only according to the final published result. Other audit findings remain unchanged; F06 independent acceptance is preserved. No production acceptance, complete future exception coverage or production-scale performance claim is made. Historical evidence gaps, activation/reversal, Recovery/provider requirements, FIN-DESIGN-011, external consumers, deployed scheduler state, legacy null-review reachability and later roadmap boundaries remain open. R03/WP5/WP6 are not initiated. No schema/migration, transaction/lock, source ownership, FIFO, financial writer, EFT/Mark Paid or provider behavior change is authorized or included.


### R03B — complete Payment, Adjustment and Debt history pagination

Owner-approved opt-in `pagination=keyset` preserves legacy response contracts. Ordinary Payment Preparation and Refund Adjustments panels now use complete authorized presentation evaluation, 50 visible queue rows per page, full matching/workflow counts, and independent exact-detail reads. Ready occupies one first-page row when applicable; persisted counts and Ready counts are separate. Payout display order is createdAt DESC/id DESC; this does not change financial consumption order. Existing F03 100,000 major-unit and F04 100,000 minor-unit high-value predicates remain different and unchanged. F03 date-label search uses a validated browser IANA timezone; UTC month grouping and F04 inclusive UTC-day filtering remain unchanged.

Contracts: `GET /admin/payout-batches?pagination=keyset&vendorId=...`, `GET /admin/finance/refund-adjustments?pagination=keyset&vendorId=...`, `GET /finance/vendor-debt-history?pagination=keyset&view=events|offsets`, and authorized exact `GET /finance/vendor-debt-history/:id`. Admin working queries require explicit selected Vendor; Vendor debt reads use the existing authenticated Vendor resolver. Existing exact Payout/Adjustment GETs retain their contracts. Keysets bind actor, audience, Vendor, resource/view, normalized query and page size; they have no arbitrary expiry or page ceiling. Page metadata provides requestCursor, nextCursor, totalRecords, matchingCount and query. Payment totalRecords/matchingCount include matching Ready; payoutTotalRecords/payoutMatchingCount exclude it. Adjustment authorized counts precede presentation filters, matchingCount follows them, workflow counts precede the active workflow tab; statuses retain Vendor/status-scoped legacy aggregation. Debt event and offset counts are independent.

Debt reference search covers existing exact event/source, Order, refund, ledger, Payout, Settlement and Correction identities where persisted; offset search covers exact offset/Payout references. No new type/date filters or inferred associations exist. Full chronological calculations precede page selection. New event pages omit repeated Vendor-wide offset arrays; offsets have an independent page and are explicitly not proof of individual Debt consumption. Missing historical attribution remains UNKNOWN.

Readers use one Repeatable Read/read-only snapshot, without financial writer locks. Complete authority is evaluated before display pagination; current implementation loads complete authorized presentation data, so large-population CPU/memory/query workload remains a production performance concern, not justification for truncation. No writer/formula/eligibility/schema/migration change. R01B, F07, R02B and F09 remain unchanged (`F09_NOT_REQUIRED_FOR_R03`).

Next/Previous use confirmed cursor history; failed Next retains the confirmed page and offers retry. Refresh restarts live navigation. Concurrent inserts ahead of the boundary require refresh; deleted boundary rows do not prevent continuation. There is no cross-request frozen database snapshot. Exact details use independent scoped cache keys; query/context changes clear financial selections and confirmations.

Compatibility disclosure: legacy Payout lists remain latest-50 arrays; legacy Refund Adjustment lists retain default100/max250 retrieval; legacy Debt events remain latest100 with embedded offset history. Known affected ordinary panels migrated to keyset mode. Legacy wrapper callers and external consumers remain compatibility obligations; universal API completeness is not claimed. R03B does not implement broader R04–R06 or WP5–WP7 work. Actual validation and limitations are retained in the isolated R03B publication.

R03B focused local acceptance: PostgreSQL 16.15 and 18.3 each passed 65 distinct R03B cases plus eight affected preservation cases. All four lists traversed populations 0,1,49,50,51,99,100,101,249,250,251,350,1000 without omitted/duplicate identities. The affected regression run passed 462 cases, session/readiness 15, and guarded Finance browser suite 22. Backend/frontend typecheck and build and dependency-isolated frontend compilation passed. Original fixture/locator/build-copy failures and corrected executions remain published. Local results do not establish production performance or external legacy consumer migration.


### R04B — Recorded Financial Inspection

Owner-approved read-only inspection is added after existing Order-based Settlement Details in Admin Settlement Approvals. The expandable section reuses the already loaded, exact, verified `GET /admin/finance/settlement-approvals/:id` response. It displays recorded header amounts/currency and Europe/Istanbul lifecycle timestamps, every returned individual financial line/ledger/type, supported Adjustment/application IDs, frozen amounts and snapshot classification explanations. Separate returned Credit/Deduction members retain their exact identities and existing status. Counts describe returned collections, not a claim of complete persisted history. No arbitrary line/page/age/expansion cap is added.

Snapshot stored/derived/payout statuses and eligibility reasons come from `sourceSnapshotJson` through the existing mapper; they are not current eligibility checks. The UI explicitly qualifies historical provenance and possible mapper defaults; missing values remain UNKNOWN or the existing unavailable explanation. Existing false/zero snapshot flags are not promoted to verified absence. Current Approval readiness and final writer revalidation remain separate. No extra Audit request, backend change or frontend financial total calculation exists.

The section is scoped by existing visible exact Settlement/Vendor/session generation and remounts on scope/identity change, resetting expansion. Existing Order/quantity/source history, financial actions and confirmation controls remain unchanged. `showSettlementDetailTools = false` remains: Candidate Builder, manual DRAFT, pre-creation Preview, stepper, legacy Audit tab, Advanced Details and invoice controls stay hidden.

F11 disposition: reachable recorded inspection is implemented locally; inactive legacy Preview10/Audit25 slices are retained, not restored. Pre-creation inspection and Logo-specific inspection remain deferred/separate. Scope acceptance does not close unrelated metadata, Recovery, provider or historical-evidence obligations. Focused population/context/browser/build evidence and original failures are retained in FIN_HOTFIX_01B3_6_R04B_SETTLEMENT_INSPECTION_IMPLEMENTATION.


### R04C — Complete Order Inspector financial review guidance

The owner-approved correction separates complete existing review evaluation and its reasons from sampled general signal history. The explicit-Order, Admin-only diagnostic read now uses a read-only Repeatable Read snapshot for the Order/ledger predicates and uncapped qualifying signal reasons. One allowlisted reason read supplies both evidence and the Boolean, avoiding a redundant existence query. The original ACTIVE + PAYOUT/REFUND/SETTLEMENT association predicate and conflicting-Allocation exclusion remain exact. No severity/age/type/resolvedAt rule, Vendor-only/Payout-only scope expansion, financial hold or execution gate is added.

The additive reviewEvaluation/reviewReasons contract exposes exact IDs, titles, explanations, existing signal status/severity/suggested action and supported Allocation/ledger references. Existing cancellation, unvoided SALE and applicable ledger holds are explained separately. Frontend legacy/inconsistent/error responses are unavailable, never successful clearance. The Inspector alone opts out of the shared query helper's previous-key placeholder data; background refresh failures also remove obsolete review output. The shared helper and financial contexts remain unchanged.

Original false guidance was reproduced before editing on fresh PostgreSQL 16 and 18 databases. Focused actual-reader cases cover hidden signals beyond 50/1001 newer records, 75 complete reasons, financial source areas and INFO severity, status/scope exclusions, conflicting Allocations, cancellation/holds, no persisted mutations, and deterministic concurrent change in a read-only snapshot. Existing signal-rule/SALE-guard and repair contract tests and guarded before/after browser evidence are retained in FIN_HOTFIX_01B3_6_R04C_ORDER_INSPECTOR_FINANCIAL_REVIEW_CORRECTION. Results and original fixture failures are recorded in that publication; this is local diagnostic acceptance, not financial writer or production reacceptance.

F23 disposition: the bounded-signal dependency of financial-review guidance and repair recommendations is corrected locally. F23 remains partially open: general all-status signal history, Finance event/webhook/repair history bounds, Return-webhook discovery, and unrelated Diagnostics presentation slices are not corrected or accepted here. Global Signals, Operations Queue, Dashboard, Notifications and signal-generation coverage remain unchanged. The earlier limitation register is historical evidence; the current disposition is retained here and in the new publication's updated finding register. No earlier publication is overwritten.


### R04D — Settlement period metadata pagination

The inherited Recovery Option B row49/R04A metadata failure has a verified application root cause. The exact601-record fixture produced61 distinct UTC-date keys, but a Date-bound continuation cast interpreted the timezone-free adapter parameter in Europe/Vienna and shifted the boundary back one hour. All remaining fixture group timestamps then failed the predicate. The original failing cluster's retained postgresql.conf also specifies Europe/Vienna. This was not a seven-key total limit, a frontend traversal bug or a defective expected61 result.

The smallest correction replaces only the two Date-bound values in buildSettlementPeriodMetadataQuery with the already validated ISO cursor string, preserving its UTC offset. Existing SQL grouping, ordering, labels, limit/lookahead, cursor validation, Vendor authority, filters, record pagination and financial writers are unchanged. New regression evidence covers UTC, Europe/Vienna, Pacific/Honolulu and Asia/Kolkata, all mandatory population boundaries and the original nine-page traversal on PostgreSQL16.15/18.3. The existing original case is included in final acceptance, not skipped. No production frontend change is required.

The local R04D publication retains the original logs and later skipped-case evidence, exact request/key/token/exhaustion traces, independently reconciled persisted identities, fixture/locator failures and corrected results, browser transport evidence, preservation inventory and patch hashes. The narrow Settlement-period metadata obligation is ready for local closure following owner review. Earlier historical reports remain unchanged. Other metadata/history restrictions, signal-generation/history coverage, production performance, financial activation, provider, Recovery, WP5–WP7,01C/01D/P05 boundaries remain open as previously recorded. This does not close unrelated metadata findings or authorize the next roadmap task.


### R04E2 — Complete read-only Refund Adjustment diagnostics

The owner-approved backend-only correction adds opt-in diagnostic traversal/exact inspection to the existing Admin eligibility GET. Complete source classification and action-filtered counts share a read-only Repeatable Read snapshot; pagination uses deterministic createdAt/ledger-ID continuation with the existing100-default/250-maximum supported sizes. All exact identities and existing classification rules are reused. Existing legacy fields retain their sample/page semantics with additive explicit coverage. Application-preview financial query,records and amounts remain unchanged; complete exclusion counts are additive and explicit,not a replacement meaning for legacy diagnosticExclusions.

The private complete read option is never supplied by controlled backfill. Backfill function and POST route remain byte-identical; its original order,limit,confirmation and guards remain. No financial writer,locking/isolation policy,ownership,formula,schema,migration or frontend change. Complete classification loads the scoped population per request; production-scale latency,memory and payload acceptance remains open rather than introducing another arbitrary total cap.

Fresh PostgreSQL16/18 acceptance and focused route/classifier evidence are published in FIN_HOTFIX_01B3_6_R04E2_REFUND_ADJUSTMENT_DIAGNOSTIC_DISCOVERY_CORRECTION. The original300-ledger hidden-match case is proven before and after correction; complete traversal across0,1,99,100,101,249,250,251,300,350,1000,exact identity,scope,cursor/count semantics,read-only settings and old/new financial field equivalence are retained. The register adds only this locally accepted read-only correction. F07 remains partially open for bounded-backfill progression and legacy/external migration/release verification. No whole Finance Workspace or production acceptance.

An additional compatibility test run found11 pre-existing paid-Correction mock failures caused by missing $executeRaw; the same cases fail in the byte-identical captured baseline. No affected diagnostic regression or production financial correction was introduced to mask them. Detailed results and the retained test-maintenance obligation are in the publication. All previously accepted local corrections and inherited financial/history/activation/provider/P05 boundaries remain preserved.

### Paid-Correction inherited unit-test transaction contract

The eleven R04E2 inherited paid-Debt failures were reproduced before correction. Their shared fixture omitted `$executeRaw`, although the existing `coordinateFinancialVendor` service performs a Vendor `FOR UPDATE` followed by an exact one-row self-assignment update before financial decisions. The common-transaction-safety package introduced that physical row-version requirement; its retained scoped unit campaign did not include `financial-correction-preview.test.ts`. The paid fixture remained unchanged. A verified last-passing execution of these exact eleven cases is not established by the retained evidence examined.

The correction is test-only: the existing fixture validates Vendor SQL and parameters, lock-before-update ordering, successful coordination before claim/authority/Debt creation, and Serializable isolation. Three additional cases assert failed coordination propagation and zero/multiple affected-row rejection without financial effects. All original financial assertions remain. All eleven original failures and the complete affected unit/route regression suite pass locally.

Fresh PostgreSQL16.15 and18.3 execute unchanged production services, proving exact17.60 TRY correction-origin Debt, economic Vendor attribution, original PAID evidence preservation, actual coordination SQL, concurrency/duplicate guards, rollback and retry after Reopen. Database failures injected into Vendor coordination, authority insertion and Debt insertion leave no partial correction effect. Historical guard fixtures distinguish stale preview rejection from rejection after a refreshed preview. Mocked tests do not establish database transaction safety; the separate database evidence does. Original harness configuration/expectation failures and corrected targeted reruns remain retained.

The specific inherited paid-Correction test validation obligation is locally closed by FIN_HOTFIX_01B3_6_PAID_CORRECTION_TEST_FAILURE_INVESTIGATION. No production application, financial rule, writer, locking/isolation policy, schema/migration or interface changed. All twelve earlier LOCAL PASS corrections and release obligations remain. F07 backfill progression, legacy/external diagnostic consumers and production-scale/activation/history/provider/Finance Workspace obligations remain open. No production acceptance or next-package authorization is implied.

### R04E4 — Exact-ledger backfill after owner Option A approval

R04E3 established the repeated-window counterexample and stopped before introducing a new mutation workflow. The owner subsequently approved Option A: one explicitly confirmed exact ledger, bound to its economic Vendor. The existing Admin POST now has a strict opt-in exact_ledger mode. Existing legacy selection/order/limits/response and backend capabilities remain; cursor-based mutation, UI, automatic processing and new financial policy are not implemented.

Exact execution reuses the R04E2 private exact/full reader and original classifier after existing Vendor coordination within the existing per-record transaction style. No nested reader transaction, lock/isolation change or financial writer modification. Existing current authority is revalidated; invalid targets cannot trigger fallback. Results add exact target identity/coverage to the established backfill envelope. Known ineligible/processed records are skipped; unexpected financial writer errors roll back and fail rather than automatically retrying.

Focused fresh PostgreSQL16.15/18.3 evidence proves the original1000-ledger same-Order failure, exact recovery of the older source, separately confirmed older targets,88.00 TRY nonzero commission/VAT result,missing/foreign/non-refund and conflicting requests,current evidence/ownership checks,actual lock waits,exact/exact and exact/legacy duplicate prevention,nested writer rollback and explicit retry,legacy/R01B reader equivalence,and existing paid-Correction Debt separation. Synthetic ownership/evidence mutations establish defensive revalidation,not a newly accepted transfer scenario or production population. All earlier financial rules,source ownership,writer implementations,schema/migrations and interfaces remain preserved.

The local register adds issue14 only with the publication's completed acceptance. All13 prior local corrections and their release obligations remain. Legacy bounded processing,legacy diagnostic/external consumer migration,operational adoption,production exposure,production-scale performance and earlier Finance history/activation/provider/Recovery/WP5–WP7/01C/01D/P05 boundaries remain open. No complete F07,Finance Workspace or production acceptance. The initial TypeScript transaction-client union error and corrected check are retained without suppressing failures or changing financial assertions.

### R04F — Focused Order-related discovery correction; partial campaign result

The verified baseline retains all14 prior local resolutions,including R04E4 exact-ledger backfill. R04A F09/F22 source tracing confirmed that Order Detail still filtered the first dashboard100 records,and legacy Finance aliases still searched loaded pages. Fresh PostgreSQL16.15/18.3 and actual frontend tests reproduced missing older records and a distinct local Order falsely matching the same displayed number. Main Transactions,typed references and exact ledger fallback already have complete alternatives;no new defect was inferred merely from a summary limit.

Two focused Order corrections reuse the existing complete Transactions external-Order reference and100-record cursor contract through a small helper in the existing API facade. The current Order/Vendor/role query key replaces the unrelated dashboard key;all applicable scoped pages are obtained before returning data. No unrestricted Vendor history download,new page size/UI pagination,financial formula or writer. Verified persisted membership replaces displayed-number matching. Existing Admin/Vendor visibility,financial actions and exact links remain. Missing historical association is not reconstructed;failed later reads cannot become successful partial collections. Existing previous-Order/Vendor placeholder protection and the separate R04C Inspector regression remain preserved.

Actual read-only PostgreSQL connections establish complete0,1,49,50,51,99,100,101,249,250,251,350,1000 Order populations,search,exact detail,cursor identity,foreign exclusion and no financial writes. Original/final component evidence and guarded real-transport browser screenshots/network records cover older links,exact Finance navigation,empty/error/loading,delayed same-Vendor navigation,cross-tab invalidation and narrow layout. A stale pre-R02B Settlement transport test fixture failed identically on the untouched baseline;only its supported registry envelope/query expectation was modernized. Original browser fixture/locator failures and corrected reruns are retained;no application assertions or financial expected values were weakened.

Overall classification is PARTIAL_CORRECTION_REMAINING_DEPENDENCY,not complete F09/F22 closure. Legacy non-ledger alias resolution is stopped under the owner's Sections6–7 ambiguity/workflow gate:existing aliases may mean different canonical identity types or match distinct Orders;the existing loaded-first behavior cannot be safely generalized without defining the complete resolver and ambiguity presentation. Existing typed reference rows do not imply a newly approved legacy resolver contract. No automatic Vendor switching or speculative alias implementation.

The existing Inbox is a current-load summary/search projection with complete underlying Finance access elsewhere;its bounded historical coverage remains explicit. No notification lifecycle,feed visibility,priority,count semantics or pagination workflow was changed. Broader Inbox historical Finance discovery is not accepted as complete. Latest nested references and external legacy consumers remain limited/UNKNOWN as recorded;no WP5/payment/Recovery/provider expansion.

The external R04F package separately registers the two Order defects and narrow local acceptance,retaining all14 prior local issues and release obligations. Production exposure/performance,external consumers,complete operational exception coverage,historical evidence,activation,scheduler,provider/Recovery,FIN-DESIGN-011,WP5–WP7/01C/01D/P05 boundaries remain open. No backend production/schema/migration or financial writer change. Stop for owner review before extending the alias/Inbox contract.

### R04F2 — owner-approved explicit ambiguous-reference selection

The owner approved Option A after R04F: one verified authorized canonical match opens directly; multiple matches require explicit selection; zero matches are not-found; failed/incomplete verification is an error. No identity precedence, new financial relationship or financial policy was authorized.

The focused correction extends the existing Transactions reader with a validated legacy-reference union filter, retaining its current authorization, economic scope, ordering and pagination. The browser receives matching candidates only and determines uniqueness only after complete traversal. The existing Finance detail area presents type, canonical ledger reference, recorded date, existing status and formatted amount. Explicit selection uses the existing canonical ledger destination and exact-detail reader. Typed canonical reference contracts, manual Vendor switching, existing operational inspection and all financial operations remain unchanged.

Local evidence is published separately in `FIN_HOTFIX_01B3_6_R04F2_FINANCIAL_REFERENCE_RESOLUTION_IMPLEMENTATION`: original older/ambiguous/precedence failures, fresh PostgreSQL 16.15/18.3 read-only reader and route tests through 1,000 matching records, independent persisted-identity expectations, guarded synthetic-HTTP browser screenshots/navigation, frontend/transport/session regressions and affected builds. Original missing inert-provider configuration and shared dev-server cache failures are retained with corrected validation. Synthetic browser evidence is separate from actual PostgreSQL reader proof. No writer/payment runtime acceptance is implied.

All 16 preceding local corrections are retained. Item 17 records complete discovery of the existing supported legacy financial reference relationships and safe ambiguous selection after local acceptance. No broad F09/F22 closure: legacy consumer migration, historical Inbox coverage, nested reference summaries, production exposure, production-scale performance and all inherited architecture/release obligations remain visible. No new standalone page, menu, financial operation, schema, migration, ownership rule, financial formula, provider behavior or future roadmap package.

### R04G2 — owner-approved recorded job history correction

Following the read-only R04G audit, the owner explicitly approved in-place recorded JobRun/child navigation,50-record pages independently for runs/outcomes/created references/related Settlements, and correction of the390→418px expanded disclosure overflow. No new standalone page, global financial operation, retry policy or visibility rule was authorized.

The existing latest-status API and consumer remain. Additional Admin-only read contracts expose all recorded runs and exact historical inspection, using deterministic continuation and allowlisted existing evidence. Related reads—including compatible latest status—now use one read-only Repeatable Read snapshot per response. Cross-request pages are not frozen together; changing child evidence invalidates continuation. Missing historical metadata remains UNKNOWN while independently valid known branches stay accessible. Original execution counts, provenance statements, current related state and actual financial authority remain distinct.

UI integration is limited to the existing system inspector; selected-Vendor preview/DRAFT/Replacement and financial reference guards remain unchanged. Exact Settlement detail supplies complete lines. CSS wrapping/grid changes are scoped to system inspection, preserving the selected working layout. No financial writer, scheduler body, admission/cycle rule, amount, ownership, schema or migration change.

Focused evidence is published separately in `FIN_HOTFIX_01B3_6_R04G2_SCHEDULED_SETTLEMENT_JOB_HISTORY_IMPLEMENTATION`: original baseline reproductions; both PostgreSQL16.15/18.3 population matrices through1000 for all four registries; exact identities and counts; metadata UNKNOWN/partial coverage; read-only snapshot barriers; Admin authorization; legacy compatibility; before/after actual frontend transport and390px layout; existing complete21-line inspection/manual-switch navigation; source preservation; unit and build results; original failures and corrected reruns. Synthetic browser evidence is separate from actual PostgreSQL reader proof. No scheduler or financial writer campaign was executed.

Carry forward all17 preceding local corrections and their release limits. Register historical run accessibility, complete child discovery, consistent inspection snapshots and scoped narrow layout independently after successful acceptance. The unchanged abbreviated20-line summary is not a newly corrected defect. Historical invocation gaps, external consumers, production exposure/scale, scheduler deployment, earlier Finance architecture obligations, F07/F09/F22 legacy consumers and WP5–WP7/01C/01D/P05 boundaries remain. Do not treat this local read-only correction as production acceptance.

### R04H2 — Recovery completeness, independent assessment and stale-summary correction

Owner approval following R04H authorizes complete read-only evidence evaluation, independent Settlement/chain assessment, accurate coverage and removal of stale assessments. Implementation remains in Settlement Approvals → Automatic approval history. No new UI page, Recovery action, execution permission, pagination policy or financial rule is authorized or introduced.

The bounded projection loader now reads complete exact persisted evidence, validates frozen references independently per Settlement and retains all existing pure classifier semantics. Indexed in-memory grouping avoids repeatedly searching unrelated records; HTTP projections are computed only for requested page/exact rows, while every assessment receives the whole applicable chain. The existing read-only Repeatable Read transaction owns all associated reads. Separate pages remain separate snapshots. Missing historical evidence is not reconstructed; complete retrieval can still yield unsupported or contradictory evidence under the unchanged rules.

The UI clears a selected assessment before exact verification and replaces it even when the response is null. Loading or failure cannot preserve an obsolete verified conclusion. Additive evidence coverage distinguishes complete evaluation from raw page coverage. Existing attempt, event, operational-error and exact financial-detail access, canonical Vendor/session generation, manual switching and Admin authorization remain intact. “More events” clarifies the existing ascending event continuation; no page size changes.

Focused local evidence covers original caps, corrected boundaries on PostgreSQL 16.15/18.3, independent histories, committed success, exact normalized refund relationships, raw pagination, actual authorization, read/transaction failure, deterministic concurrent snapshot isolation, frontend regressions and guarded before/after browser behavior. Original fixture/harness failures and corrected partitions are retained. The final external report determines local acceptance and counts; planned broader financial writer or production acceptance is not implied. No Recovery/Approval/payout/scheduler writer was executed for validation.

The previous 23 LOCAL PASS issues and their release limitations remain. Newly accepted Recovery issues are registered separately only in the final evidence package: restricted evidence evaluation, cross-Settlement contamination and stale assessment presentation. Production occurrence/exposure, deployed Recovery configuration, external consumers/retention, production-scale classification cost, historical missing evidence, prior financial activation/provider obligations, FIN-DESIGN-011 and later Finance roadmap boundaries remain open. No source ownership, financial eligibility, formula, execution policy, writer isolation, lock, schema, migration, Shopify, Logo or P05 change. Stop for owner review; no next package starts automatically.


### R04I2A — Complete successful-repair detection

The owner approved removal of the single 20-job cap in `findSuccessfulCurrentStateRepair`. Existing exact external Order, job type/status/date predicates, selected fields, newest-completion ordering and payload parser remain unchanged. The evaluator's serial lifecycle and reconciliation/observability GET contracts are preserved. No financial, ownership, authorization, execution, transaction or schema rule changes.

Focused evidence is published in `FIN_HOTFIX_01B3_6_R04I2A_SUCCESSFUL_REPAIR_DETECTION_CORRECTION`: fresh PostgreSQL 16.15/18.3 original mutation reproduction, corrected population/semantic/route tests, independent unrelated-state preservation, actual frontend with synthetic before/after HTTP, performance observations and build results. Acceptance is limited to this lookup correction; consult the package's final verified result rather than treating this note as production acceptance.

Carry forward all 26 preceding local corrections and their original release obligations. Register successful-repair detection as one additional local issue only after focused acceptance; continuation and reactivation share one retrieval root cause. R04I2B lost acknowledgement, first-detection inconsistency and partial-update review remain OPEN. Existing permissive repair metadata/freshness, original separate GET approval, external consumers, production occurrence/configuration/workload/retention, R04I3, R04I4, combined Diagnostics acceptance and earlier Finance roadmap/release obligations remain unresolved. No next package starts automatically.


### R04I2B — Processing-review concurrency correction

Owner-approved Options A preserve existing GET evaluation and independently committed signals while rejecting invalidated conditional mutations through the existing unsuccessful-evaluation channel. Existing frontend retry/refresh remains; no server retry or stronger coordination is added. The statement verifies observed signal and applicable operational evidence; no post-snapshot cross-record freshness guarantee is claimed. Original detection remains anchored to persisted triggeredAt. No historical remediation, schema or financial authority change.

Focused evidence is published in `FIN_HOTFIX_01B3_6_R04I2B_SIGNAL_CONCURRENCY_IMPLEMENTATION`. Actual focused local acceptance passed 58 expanded PostgreSQL cases on each of PostgreSQL 16.15 and 18.3, 121 unit/component/route/transport cases, backend/frontend typechecks and builds, guarded browser states and diff checks. Three independently validated roots are registered: lost meaningful lifecycle updates, inconsistent original detection evidence, and stale operational decisions within the approved statement snapshot. Original barrier-hook/fixture-isolation failures and corrected reruns are retained; they are not hidden by the final pass. Register the lost lifecycle update, inconsistent first-detection and stale operational-evidence roots independently only after their actual PostgreSQL16.15/18.3 acceptance. Preserve all27 preceding accepted issues, including complete R04I2A repair detection. Partial progress is preserved, not reclassified as a fixed atomicity defect. R04I3 history, R04I4 payload security, combined Diagnostics acceptance, post-snapshot coordination, permissive repair metadata/freshness, GET architecture, production occurrence/configuration/workload/retention/external consumers and earlier Finance release obligations remain open. No next package begins automatically.


### R04I3 — Diagnostics history completeness local implementation

Owner direction: every authorized persisted diagnostic record remains discoverable; existing financial/operational authority, Admin global inspection, selected-Vendor Finance work and R04I2A/B remain intact. Existing summaries are not total-history limits. New Order histories and independent current-reconciliation continuation reuse the proposed established 50-record page size; landing reuses its existing default 100. No maximum total records/pages, age restriction or new storage/context mechanism was introduced.

Locally corrected: raw FinanceEvent access/count interpretation, complete Order-webhook matching/discovery, all-status signal history, repair-history pre-filter omission/false absence, global Return-window false conclusions, landing search/navigation, linked-job display, sync display, reconciliation evidence continuation, and mixed-time Inspector webhook evidence. Existing exact payload inspection, financial review predicates and processing-review conditional writes remain unchanged.

Validation: 154 focused unit/presentation/context cases; 31 distinct history scenarios per PostgreSQL major (29 history/boundary scenarios plus two standalone-reader concurrency scenarios); 58 accepted repair/concurrency cases per major; actual before/after guarded browser scenarios with synthetic HTTP, screenshots, network records, history errors/retry, delayed Order isolation, narrow layout and cross-tab logout. Four Return cases were repeated after adding owning read snapshots and are not additional unique scenarios. Original fixture/configuration failures, initial frontend integration failures and corrected reruns are retained externally. No financial operation was executed.

Publication: `FIN_HOTFIX_01B3_6_R04I3_DIAGNOSTICS_HISTORY_COMPLETENESS_IMPLEMENTATION`; complete source dispositions, exact commands, hashes and remaining obligations are retained there. Local scope is not production or combined Diagnostics acceptance. R04I4 preview-security correction, GET mutation architecture review, permissive repair metadata/freshness, historical no-op timestamp inconsistencies, stronger post-snapshot coordination, production exposure/configuration/scale/retention/contention and external consumers remain unaccepted. Preserve all earlier financial, provider, historical, activation and roadmap obligations; WP2's locally closed reconciliation assertion gap stays closed. No WP5 or other roadmap package is started.

### R04I6A — resolved processing-review historical discovery

Owner-approved OPEN-I5-01 correction preserves the original processing-review signal rather than recreating/reactivating it or inventing Vendor/allocation/ledger ownership. Existing Order signal history now includes exact, verified unscoped signal/webhook associations. A narrow independent Admin-only historical processing-review reader and same-page history section retain discoverability when Order evidence is missing or conflicting. Original persisted ID/status/timestamps/explanation and allowlisted repair references remain accessible. Existing ACTIVE-default operational attention, current financial review and financial authority remain separate.

Local validation uses fresh PostgreSQL16.15/18.3 with unchanged141 migration identities, actual evaluation for original resolution, read-only history and committed-state/SQL evidence, complete stable traversals through1000 records, authorization, snapshot, financial-review and existing concurrency regressions, plus guarded actual-backend before/after browser evidence. Exact commands/results, failures and limitations are published in `FIN_HOTFIX_01B3_6_R04I6A_RESOLVED_PROCESSING_REVIEW_SIGNAL_DISCOVERY_CORRECTION`; no live provider, operational repair or financial writer execution is part of this correction.

The original40 LOCAL PASS issue identities and obligations are preserved. Issue41 is the single historical processing-review discovery root cause, accepted locally as `R04I6A_RESOLVED_PROCESSING_REVIEW_SIGNAL_DISCOVERY_CORRECTED_LOCAL_PASS` in this package. It does not close OPEN-I5-02 long Sync-text overflow, R04I7 combined Diagnostics acceptance, R04J incomplete Logo discovery/matching, provider clarification, potential invoice-execution concurrency/interruption risk or F19's immutable-reference disposition. Existing repair metadata/freshness policies, independent multi-signal partial progress, post-statement-snapshot boundary and mutation-capable reconciliation GET architecture remain unchanged. Production workload, retention, security/external-consumer verification, historical gaps, remaining Finance restrictions, WP5–WP7,01C/01D and separate P05 remain open; no release or next package is authorized.

### R04I6B — Diagnostics long-text page overflow

Owner-approved OPEN-I5-02 is corrected locally as `R04I6B_DIAGNOSTICS_LONG_TEXT_LAYOUT_CORRECTED_LOCAL_PASS`. The existing Sync event grid could leave its middle text track nearly zero-width while long unbroken descriptions painted beyond the row. The original retained error reproduced document widths5471/5471/5471/5815/6191 at360/390/430/768/1280px. The retained long reference reproduced1918px at390px.

The correction is scoped to Diagnostics event rows: allow full text to wrap and grid children to shrink. A wrapping-only intermediate version removed page expansion but failed glyph/container bounds at360px. At the existing640px narrow breakpoint, the Sync-only row now places its timestamp below the description, preserving readable text width. Desktop grid, typography, spacing, page hierarchy and other application layouts remain unchanged. No clipping, hidden overflow, ellipsis, character restriction, inserted identifier characters, masking or data/API modification is used.

Final original error and reference fixtures produce document widths exactly360/390/430/768/1280 at the corresponding viewports. Browser checks compare complete original text, glyph bounds, exact clipboard output, all4existing event-row consumers, local table scrolling, loading/data/resize phases, filters/history navigation/retry, recorded RESOLVED signal evidence and payload disclosure. Existing Admin Diagnostics component tests, frontend typecheck/build, isolated frontend compilation and patch/diff checks passed; exact counts/failures are retained externally in `FIN_HOTFIX_01B3_6_R04I6B_DIAGNOSTICS_LONG_TEXT_LAYOUT_CORRECTION`.

Issue42 — Diagnostics long-text page overflow — is one locally corrected root cause. The original41entries and their production obligations remain unchanged. All479backend identities, schema and141migrations remain byte-identical to R04I6A. No PostgreSQL or backend campaign was repeated for this presentation-only correction. No mutation/provider request was executed; mutation-capable GETs were intercepted with synthetic HTTP.

R04I7 combined Diagnostics revalidation remains pending separate authorization. R04I4 security disposition, R04I6A historical discovery, R04J Logo/provider clarification, potential invoice concurrency/interruption risk, F19 immutable-reference disposition, earlier Finance/non-Finance restrictions, financial/operational safeguards, production workload/security/retention/external compatibility, WP5–WP7,01C/01D and separate P05 remain preserved. Local closure of OPEN-I5-02 is not combined Diagnostics or production acceptance and authorizes no release or next package.


## R06 — Permanent obligations and Finance-focused combined accessibility acceptance

The owner selected Option A: continue the original Finance Workspace pathway after Finance-focused combined acceptance. Independent Orders, Support, Automation, generic Signals/Notifications, Operations, Vendor/Integration audit, Logo/provider and residual legacy findings remain open for their relevant chapter reviews. This is not a permanent approval of arbitrary limits, a correction claim, or a release waiver. All legitimately authorized records must remain discoverable through appropriate complete navigation; authorization, lifecycle restrictions, internal batching and execution safeguards remain separate.

`R06_FINANCE_RECORD_ACCESSIBILITY_LOCAL_ACCEPTANCE_PASS` covers the corrected Finance contracts only. Fresh PostgreSQL 16.15 and 18.3 each passed 58 reader/authorization cases: registry/source/Payout/Adjustment/Debt traversal, full position independence, Transactions and ambiguous references, exact recorded relationships, 61 periods, complete job children, and Recovery evidence. All 95 observed public tables were unchanged during applicable reader checks; application connections enforced read-only mode. Supported snapshot bootstrap and 141 migration baselines were verified, not sequential historical SQL replay.

The focused suite passed 576 unit/component cases. Fourteen guarded synthetic HTTP browser scenarios passed, including one external selector synchronization rerun; these are frontend/transport proof, not actual browser/backend financial execution. Both builds/typechecks and dependency-isolated frontend compilation passed. Original external observation-order, request/fixture and selector failures remain in the publication. No application, test, backend, schema or migration change was made. No financial or operational writer, scheduler, backfill, payment, Recovery or live provider operation was executed.

The authoritative portable cross-module register is [FINANCE_WORKSPACE_OBLIGATIONS.json](FINANCE_WORKSPACE_OBLIGATIONS.json). It preserves all 25 Finance, 15 non-Finance and five shared groups, subsequent findings, the exact 42-entry LOCAL PASS register and reverse mapping, J01–J06 with all seven provider questions, and inherited financial/release obligations. It adds no issue 43. [FINANCE_WORKSPACE_HANDOFF.md](FINANCE_WORKSPACE_HANDOFF.md) supplies the reading order and chapter-entry checklist; `FINANCIAL_BUGS.md` remains the monetary bug/policy authority. Older pending decisions in historical sections are not reopened by this entry. R04I7 Diagnostics acceptance and the locally closed narrow WP2 UNKNOWN/period-continuation obligations remain closed in their exact scopes.

Evidence publication: `FIN_HOTFIX_01B3_6_R06_FINANCE_RECORD_ACCESSIBILITY_ACCEPTANCE_AND_PERMANENT_OBLIGATION_REGISTER`; its manifest and complete report retain exact executions, original failures, preservation and patch identities. Stop for owner review. The next possible step is a separately authorized pre-WP5 readiness review using the original Payment detail/history requirements and FIN-DESIGN-011 visibility/adoption gates. WP5, WP6, WP7, further Logo work, independent remediation, 01C/01D, P05 and release are not started or authorized by this acceptance.

## Intermediate release final preparation — local test contract

The owner approved one cumulative release, synthetic disposable validation, backend-first deployment and frontend-first rollback, subject to enforceable controls. Final preparation corrects only the existing paid-Debt `after-selection-before-commit` test: its barrier establishes preparation as the first owner; the competing Serializable Correction must reject the stale Vendor snapshot with the actual PrismaPg `P2010` / driver `40001` write-conflict evidence. Independent observations require unchanged PAID176.00, prepared400.00 and no partial authority, baseline claim or Debt. A separate fresh invocation and exact replay establish one17.60 Debt without changing either payment. The existing Apply-first382.40 and competing identical-Apply controls pass on PostgreSQL16.15 and18.3. No writer, retry, isolation, lock, formula or ownership rule changes.

Previously accepted combined evidence remains applicable to unchanged production sources. The corrected identity brings the scoped cumulative financial definitions to57 passing per major by retained plus focused evidence; this is not a new execution of all57. Original failed runs, an initial adapter-metadata assertion correction and subsequent passing outcomes are retained externally. Earlier full-file shared-fixture interference remains documented: per-case results do not prove the default full-file CI invocation. Green final-commit checks and any necessary reviewed fixture/invocation preparation remain pre-merge gates; no CI setting or assertion is waived.

New frontend/old backend incompatibility remains. Proposed frontend Auto-Deploy Off plus a manual exact-commit deploy after authenticated backend readiness is an operational ordering control, not new backward compatibility. No Render setting or deployment changed. Backend rollback remains conditional on migrated-schema and newly committed-record compatibility; application rollback is not financial reversal. Effective activation values, connection budget, production migration/constraint evidence, recoverability, FIN-DESIGN-011 and01C/01D gates remain. All42 LOCAL PASS entries, independent obligations, completed WP5 readiness and separate P05 remain preserved. Evidence: `FIN_HOTFIX_INTERMEDIATE_RELEASE_FINAL_PREPARATION`; publication, merge, deployment and activation require their separate authorizations.

## WP5 payment visibility — approved implementation disposition

The owner approved all four WP5 decisions: extend existing Admin Payment Preparation detail; add Vendor Payments between Settlements and Adjustments & Debt; include the existing limited DRAFT/REVIEW financial subset alongside PAID/CANCELLED/CASHLESS_COMPLETED; apply WP5D Option A without credential-bound pagination or authentication redesign. Earlier proposal/pending labels above remain historical evidence, superseded only for these decisions.

The implementation adds two scoped read-only `/finance/payments` readers and one bounded Vendor panel. Admin operational Payout DTOs, registry/filter/count/page contracts and financial actions remain separate and unchanged. One transaction-scoped evidence composition produces Vendor-safe financial fields plus an allowlisted Admin banking/attestation section. Existing contract, monetary application and source identity readers are reused; no monetary calculation engine, writer, schema, migration, lock or activation change is introduced.

Exact selected membership, not whole pooled headers or current page contents, establishes relationships. Incomplete historical approved attribution stays UNKNOWN. Frozen/executable-at-preparation and recorded amounts retain their distinct meanings. Compatible frozen membership conflicts fail closed. Finalized financial applications remain finalized after payment cancellation. Actual cashless Payout evidence is distinct from no-Payout zero Settlement closure. Captured bank provenance and current profile remain separate; no historical reconstruction occurs. Unsupported transition dates are no longer inferred from generic updatedAt.

API details and disclosure fields are recorded in API_CONTRACTS.md. Focused disposable PostgreSQL 16.15/18.3 acceptance and guarded synthetic-HTTP UI acceptance are separate evidence classes. Local acceptance does not activate target operations, authorize publication/deployment or close WP6/WP7, FIN-DESIGN-011 integration/adoption, historical UNKNOWNs or inherited release obligations. The unchanged historical writer campaigns are retained, not counted as newly executed WP5 tests.

The WP5 final consistency check additionally distinguishes recorded source claim status from existing authoritative source verification. The existing transaction-scoped `sources` reconciliation supplies coverage without new arithmetic. Exact recorded Debt offsets are exposed as corroborating R1 evidence or unallocated historical aggregates; no fabricated individual-source attribution or double consumption is implied. This read-only completion does not change writer or source lifecycle semantics.


## WP6 local implementation disposition

The owner approved WP6B O1–O3. Financial-record creation, recorded payment, current authority and existing UTC operational periods remain distinct. API_CONTRACTS.md records the actual optional half-open interval contracts and cursor compatibility. Complete matching happens before presentation pagination; activity pages never supply financial execution authority. No accounting recognition policy, reporting page, date-basis selector, credential coupling, new schema or financial writer change is introduced.

G01 corrects the inactive Transactions period and primary date mismatch; G02 completes existing Admin exact payment/reference search; G03 supplies the authorized single Vendor recorded-paid interval; G04 clarifies unchanged UTC date predicates; G05 scopes Istanbul instant presentation and fixed UTC month labels without changing generic operational formatting. These five roots are tracked separately from the preserved42 and WP5-TIMELINE-01. Local validation evidence and original failures/reruns are retained in FIN_HOTFIX_01B3_6_WP6_SEARCH_DATE_FILTER_IMPLEMENTATION. WP5 and WP6 still require separately authorized combined acceptance/publication; WP7 and production acceptance remain open.


### Combined WP5/WP6 acceptance and publication boundary

Combined local reader, authenticated route, frontend, actual local backend browser and build acceptance is recorded in FIN_HOTFIX_01B3_6_WP5_WP6_COMBINED_ACCEPTANCE_AND_GITHUB_PUBLICATION. Exact payments/source/Settlement inspection remains independent of active history pages and paid intervals; current unpaid authority is not constrained by activity filtering. All 48 existing LOCAL PASS roots remain preserved. The additional corrections are CI/browser test infrastructure only; no application production code differs from the accepted cumulative WP5/WP6 checkpoint as a result of this campaign.

One Draft PR is authorized; final-head build-and-test and postgres-18-finance jobs, including two complete pinned Docker campaigns, remain publication/review gates. Both jobs now explicitly execute identity-guarded WP5/WP6 reader acceptance. No credential binding, financial writer, formula, bank policy, lifecycle, ownership, schema/migration or provider change. New frontend functionality depends on the new read APIs; backend-first sequencing may be appropriate for a separately authorized deployment. No merge, Render operation, financial activation or WP7 is authorized by local acceptance.


## 01C local candidate — operational integration

The target composer connects manual, Admin-scheduled and autonomous creation with the existing automatic Approval mechanism. A qualified Replacement reuses the released original. The direct refund parent extends existing Settlement monetary applications. Approved net is copied into one exact payment. Historical contracts remain identifiable and an already approved target amount stays immutable. OP-01 reflects actual cancellation permissions, OP-02 checks the released predecessor sources and OP-03 distinguishes first-payment coverage from target carry-forward. No finalized reversal is introduced.
