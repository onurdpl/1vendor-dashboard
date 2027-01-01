# Financial Bugs & Automation Blockers

> Finance Workspace handoff: read [FINANCE_WORKSPACE_HANDOFF.md](FINANCE_WORKSPACE_HANDOFF.md) and the portable [obligation register](FINANCE_WORKSPACE_OBLIGATIONS.json) before the next chapter. Owner Option A preserves independent findings for their relevant chapters without correcting, waiving or permanently accepting them. Existing financial/automation decisions and dated evidence below remain unchanged.


Status:
- Living discovery document.
- Implementation was frozen during the initial discovery/audit phase; this is not a current global implementation freeze.
- Findings are evidence from repository audits unless otherwise stated.
- UNKNOWN means unknown.
- Product decisions are not treated as bugs.
- Do not mark an item fixed without implementation and validation evidence.

Current audited repository baseline: `456a7ec9d759b48649057ff01f4be53c315ad281`.
This SHA is where the initial findings were identified; it is not necessarily a future HEAD. Production incidence is **UNKNOWN** unless explicitly stated otherwise. Evidence paths for initial findings refer to this audited baseline. Initial entries are `OPEN`, except the potential multi-return issue, which is `NEEDS_RUNTIME_PROOF`. Allowed statuses are `OPEN`, `NEEDS_RUNTIME_PROOF`, `BLOCKED_BY_PRODUCT_DECISION`, `BLOCKED_BY_EXTERNAL_INFO`, `FIXED_NOT_VERIFIED`, and `CLOSED`. IDs are stable and must not be renumbered.

Audit C added Logo İşbaşı/accounting findings at repository baseline `f4e92d37de4465ab50a514d64a6ebe55c922ae83`. That SHA identifies the evidence reviewed for those additions; it does not replace the original audited baseline or assert a future HEAD.

Audit D added payment-operations evidence at repository baseline `783064da24bb62150609b85cc3c274bd239b87b1`. It did not establish bank/EFT facts or approve a payment-ready rule.

Audit E added finance-orchestration evidence at repository baseline `af59454e0084f20473e3a64a6cff38b5779d4712`. It did not enable a scheduler, approve unattended financial transitions, or establish provider/bank retry guarantees.

Audit F supplied read-only production-state findings for this register. The reported inspection used `BEGIN READ ONLY` / `ROLLBACK` with `transaction_read_only = on`; this documentation update does not reconnect to production. Production counts below are Audit F-reported observations, not independent queries performed for this edit. Absence of a current instance does not close a static finding.

Later Sopyo Delivered commits `1c94e9c5877170f095ebc08d061b7cf7512c353a` and `8ca18a4dbe91921e6f0960db16cc27931ed1d30f` add operational and downstream Shopify delivery projections, not a new finance clock, finance automation approval, or monetary verification. The historical audit baselines above remain unchanged.

## Confirmed functional defects

### FIN-AUTO-001-P1 — Settlement APPROVED header monetary totals lacked full frozen-line reconciliation

- **Domain:** Canonical Settlement DRAFT → APPROVED monetary authority.
- **Classification:** CONFIRMED_BUG; **Status:** CLOSED (2026-10-15) after local regression, GitHub CI and the live backend revision were verified. This P1 repair did not itself implement automatic approval; the later FIN-AUTO-001 activation and still-open first-approval observation are tracked in [the finance automation roadmap](FINANCE_AUTOMATION_ROADMAP.md#fin-auto-001--production-activation-and-open-observation-2026-10-18).
- **Evidence:** Step 4B Audit 03 reproduced acceptance of deliberately inconsistent ordinary SALE and SALE+REFUND headers in isolated PostgreSQL. Audit 04 independently mutated 42 legitimate subtype DRAFTs by one minor unit: 34 approvals accepted; eight were rejected by existing correction-specific guards. The accepted cases included REFUND_ADJUSTMENT, correction credit, zero/negative net and controlled replacement compositions. Neither audit established production corruption or monetary loss.
- **Repair boundary:** `approveSettlementApproval()` now compares all seven persisted monetary header fields with frozen ordinary, correction-credit and correction-deduction lines inside its existing Serializable transaction before APPROVED and approval side effects. DRAFT creation and approval reuse the same line-summary semantics. Direct REFUND contributes to `refundTotalMinor`; REFUND_ADJUSTMENT contributes only its payable impact. Existing source, correction, replacement, hold and alert guards remain in place. No historical header is rewritten.
- **Regression evidence:** Focused isolated PostgreSQL one-minor-unit mutation cases cover ordinary SALE, credit-only, deduction-bearing, SALE+REFUND_ADJUSTMENT and late-refund controlled replacement DRAFTs. Package 1B additionally covers valid and independently mutated ordinary/correction-backed zero-net, negative-net direct REFUND, and mixed SALE/REFUND/credit/deduction DRAFTs. All seven header fields are independently exercised for both correction-backed zero net and mixed correction; five ordinary header fields are exercised for ordinary zero net and negative net. On fresh isolated PostgreSQL 16.15, the four focused suites passed **137/137** and eleven adjacent finance suites passed **117/117**, with no unexpected skips. The settlement approval unit suite passed **88/88**; the standard suite passed **3,790** with **483 conditional PostgreSQL skips**. Backend typecheck/build and frontend build passed.
- **Release evidence:** Implementation commit `d7cbbca0e7d5c603383f06a6603f73c4b4c772a2` passed [GitHub CI #1429](https://github.com/onurdpl/1vendor-dashboard/actions/runs/38629929831) (`main`, completed/SUCCESS; `build-and-test` SUCCESS). On 2026-10-15, the Render production backend service `srv-d81h5a8sfn5c73a7g2p0` showed [deployment `dep-db7u3oe0tbcc73eu08k0`](https://dashboard.render.com/web/srv-d81h5a8sfn5c73a7g2p0/deploys/dep-db7u3oe0tbcc73eu08k0) as `Deploy succeeded | Live`, sourced from that exact commit; the service's latest successfully deployed commit and Live deployment both identified it. The deployment's runtime log showed `/ready` HTTP 200. Verification was read-only and made no production finance data changes.
- **Remaining unknowns:** Production incidence and any historical approved-header inconsistency are UNKNOWN. This package does not perform a production data audit, repair historical APPROVED/PAID records, or authorize unattended approval. Unsupported adjustment-only DRAFTs remain outside the testable approval matrix under current creation rules.

### FIN-BUG-001 — SALE refund impact bypasses settlement delay

- **Domain:** Settlement eligibility.
- **Classification:** CONFIRMED_BUG.
- **Status:** FIXED_NOT_VERIFIED — implementation and focused/full local tests passed, deployment was verified, and the natural AFTER_CUTOFF production runtime case passed; no safe naturally occurring BEFORE_CUTOFF case currently exists.
- **Finding:** A SALE with positive refund impact previously became `partially_refunded` before delivery/delay evaluation in preview or DRAFT selection; `rowIsEligible` accepted it while approval later evaluated delivery delay for every SALE.
- **Exact current behavior:** Refund-aware SALE status now evaluates the existing frozen SALE delay predicate before deriving `partially_refunded`. An immature SALE remains `accruing` and is excluded from manual and scheduled preview/DRAFT selection; at the exact existing cutoff it can enter with the unchanged monetary calculation. Legitimate REFUND handling is unchanged, and approval retains its independent fail-closed revalidation.
- **Current impact:** The locally reproduced preview/DRAFT versus approval eligibility contradiction is repaired. Natural AFTER_CUTOFF runtime behavior is verified; historical production incidence and the production BEFORE_CUTOFF branch remain UNKNOWN.
- **Automation impact:** The known local predicate blocker is repaired and its AFTER_CUTOFF behavior is production-verified, but the finding is not CLOSED because the BEFORE_CUTOFF runtime branch has no safe natural production case.
- **Audit F production evidence — CANNOT_PROVE_FROM_RETAINED_DATA:** Thirteen refunded SALE ledgers participate in settlements; ten had a RefundRecord before settlement creation. None of those ten settlements was created before its currently retained `settlementEligibleAt`, and none of their APPROVED subset was approved before it. Historical snapshots recorded refund detected/included and `partially_refunded`, but omit `refundOffsetAppliedBeforeSettlement`. No delay-bypass monetary incident was proven; this retained-data result does not provide runtime verification of the fix.
- **Reported production deployment and runtime verification — AFTER_CUTOFF PASS:** Production HEAD was directly verified as implementation commit `86b6f0fff0b09a0e95dfbc19ad710043717dd6cc`; later commit `6385026148f3bd9696126b6db270fc81e53645e5` changed tests/docs only. Read-only discovery reported 155 SALE ledger rows, 28 with both RefundRecord and REFUND-ledger evidence and frozen delay snapshots, and 6 fulfilled refund-aware SALE rows across 5 allocations, all AFTER_CUTOFF with persisted `settlementStatus=ACCRUING`; one was voided, leaving 5 active candidates. The authenticated read-only Admin preview was then run for natural 21-day case `vendorId=sporjinal`, `selectedOrderId=cmp7cdzp600038k233u0z7cka`, `financeLedgerEntryId=fin-sporjinal-sale-7621834670417`. It returned `ok=true`, `writesPerformed=false`, stored/current status `ACCRUING`, derived status `partially_refunded`, and no `Settlement delay period has not elapsed` exclusion. `candidateIncluded=false` was independently explained by an active settlement approval. This verifies that the elapsed delay no longer leaves an AFTER_CUTOFF refund-aware SALE runtime-ineligible merely because its persisted status remains `ACCRUING`; no production finance write was made.
- **Audit E evidence:** Before this repair, a future worker could not safely promote scheduled preview or DRAFT inclusion to approval authority; approval still performs its own revalidation and remains the final fail-closed check.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (refund-aware SALE status ordering before `rowIsEligible`); `backend/src/modules/finance/finance.service.ts` (matching `payoutReady` projection ordering); `src/settlement-approval.test.ts`; `src/finance-persisted-calculation.test.ts`; `src/settlement-schedule.test.ts`; `src/fin-bug-001-settlement-delay-parity.postgres.test.ts`. Focused tests passed 97/97; the isolated PostgreSQL 16 regression passed 2/2 on the canonical fresh bootstrap; the full suite passed 3,468 with 146 skipped. Manual and scheduled selection parity, exact-cutoff behavior, frozen `settlementDelayDaysSnapshot`, non-consumption of an immature SALE's refund adjustment, and unchanged eligible-line arithmetic are covered. No settlement formula, refund/refund-adjustment arithmetic, approval rule, API shape, Prisma schema, migration, backfill, or historical record changed. FIN-BUG-003 was separately OPEN at this implementation point; its later closure did not change this fix's delivery timestamp authority.
- **Production incidence:** AFTER_CUTOFF runtime behavior is verified on one natural production case; historical defect incidence and the production BEFORE_CUTOFF branch remain UNKNOWN.
- **Product decision required?** No decision established for this predicate mismatch; preserve legitimate REFUND authority.
- **External clarification required?** No identified external question for the local mismatch.
- **Minimum future repair boundary:** Implemented locally by ordering the existing SALE delay predicate before refund-aware SALE status derivation; do not broaden this into FIN-BUG-003 delivery-authority work.
- **Validation required before CLOSED:** Deployment and natural AFTER_CUTOFF runtime verification are complete. A safe naturally occurring refund-aware BEFORE_CUTOFF case is still required to verify that an unelapsed delay remains excluded in production; focused local and PostgreSQL regressions currently prove that branch. Do not synthesize production finance history solely for closure. FIN-BUG-003 is separately CLOSED on later evidence; this FIN-BUG-001 verification did not itself change or validate delivery timestamp authority.

### FIN-BUG-002 — Cancelled scheduled cycle appears reusable but its DB key remains reserved

- **Domain:** Settlement scheduling and cycle identity.
- **Classification:** CONFIRMED_BUG.
- **Status:** CLOSED — cancelled-cycle readiness, controlled Admin replacement, PostgreSQL/HTTP/browser lifecycle, and mandatory CI are verified.
- **Finding:** Cancellation retains the unconditionally unique `scheduledCycleKey`. Previously, ordinary schedule preview excluded CANCELLED approvals and could incorrectly report READY before insertion failed.
- **Exact current behavior:** Ordinary schedule preview reads the cycle-owning CANCELLED approval, reports `BLOCKED` with `canCreateDraft=false`, and explains that controlled replacement is required. If a linked replacement exists, the blocker names its actual DRAFT/APPROVED status and ID while the existing-approval fields continue to identify the cancelled original. Ordinary draft creation skips this cycle rather than attempting the reserved key. The Admin Scheduled Settlements page now offers a separate manual Review Replacement action only for a cancelled scheduled original. Its Admin-only read endpoint returns the existing frozen-cutoff assessment; its confirmed write endpoint calls the existing locked Serializable writer with the authenticated Admin actor, a written reason and stable request ID. That writer creates a separate audited DRAFT only for an eligible originally-DRAFT cancellation. For exact accepted post-cutoff refunds, the replacement excludes their REFUND ledgers from period T, freezes their IDs in its source snapshot, and approval revalidates them and creates existing pending refund adjustments in the same transaction. Missing or conflicting refund authority still fails closed.
- **Current impact:** The known-cancelled-cycle READY/unique-insert contradiction is repaired for sequential ordinary schedule calls. Controlled replacement is available through an explicit Admin review/create flow, without scheduler retries, automatic approval or payout. A state change between ordinary schedule preview and write still requires independent race analysis; the uniqueness constraint and create-time failure path remain fail-closed. This race is not evidence that an already-cancelled cycle is reported READY by a fresh ordinary preview, and is outside this defect's verified sequential-readiness closure.
- **Automation impact:** The original cancelled-cycle readiness blocker is resolved. Unattended replacement, same-date job retry/recovery, and automatic approval/payout remain unapproved and separately scoped.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** Eleven settlements include two scheduled DRAFTs, but no CANCELLED scheduled cycle or duplicate `scheduledCycleKey` was found. This historical absence did not establish a fix; closure relies on the implementation and validation below, not a claimed production occurrence.
- **Audit E evidence:** The scheduled DRAFT transaction rechecks active approvals, but cancellation retains the unconditionally unique cycle key. Neither a repeated job date nor a fresh preview can make that key reusable.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (`findExistingScheduledApproval`, dry-run and create flow); `backend/src/modules/finance/settlement-approval.service.ts` (scheduled precheck, cancellation); `backend/prisma/schema.prisma` (`SettlementApproval.scheduledCycleKey @unique`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** The controlled replacement identity and frozen-cutoff/late-refund treatment are approved. No approval for general scheduled retries, unattended replacement, automatic settlement approval, or automatic payout is implied.
- **External clarification required?** No.
- **Implementation evidence:** `settlement-replacement-assessment.service.ts` verifies the cancelled original and frozen source set; `settlement-replacement-late-refund.service.ts` checks exact accepted refund snapshot, REFUND ledger, historical SALE, owner and absence of competing claims; `settlement-replacement-writer.service.ts` re-assesses under a vendor lock and Serializable transaction; `settlement-approval.service.ts` revalidates the frozen refund IDs and creates existing adjustments atomically with approval. `refund-ingestion.service.ts` takes the same vendor lock before accepting refund financial rows. The isolated `src/fin-bug-002-cancelled-cycle.postgres.test.ts` suite proves a cancelled cycle is `BLOCKED`, ordinary creation skips its reserved key, the original remains CANCELLED, a linked replacement remains distinct, two independent post-T refunds retain their frozen authority, and Admin HTTP authorization, read-only assessment, confirmed creation, replay, and concurrent-request exclusivity. The Admin page requires a fresh assessment and retains the request ID on an uncertain retry. No new monetary formula, schema, scheduler retry, or PAID rewrite was introduced.
- **Validation supporting CLOSED:** Phase 2G `tests/e2e/settlement-replacement.real.spec.ts` exercises real Admin login, cancellation, assessment, written reason and confirmation, replacement DRAFT creation and navigation, refresh, linked-replacement blocking, uncertain transport reconciliation, and non-Admin denial against the real backend. Its disposable-DB post-check verifies two preserved CANCELLED originals and two distinct audited DRAFT replacements with unchanged frozen cutoff, source lineage and amount, and no approval, payout, invoice or refund-adjustment application. [Mandatory CI #1409](https://github.com/onurdpl/1vendor-dashboard/actions/runs/38159618975) completed successfully for commit `7d190e5f6dcdb7ff9ec9de5fcf9f095c382af256`, including the isolated PostgreSQL suites and real-browser smoke. Production incidence and a live cancelled-cycle observation remain UNKNOWN; neither was a documented closure prerequisite, and no production finance mutation was performed for verification. General cross-route exactly-once guarantees for unrelated refund workflows, the ordinary preview/write race, and unattended retry/recovery remain outside this closure.

### FIN-BUG-003 — Delivery eligibility timestamp can move after delivery

- **Domain:** Delivery to settlement eligibility.
- **Classification:** CONFIRMED_BUG.
- **Status:** CLOSED — natural production Sopyo delivery observation and read-only finance preview verified the provider-neutral SALE-delay path for order `#1141`.
- **Finding:** Before the Phase 4 local implementation, SALE delay calculation used `Fulfillment.shipmentUpdatedAt` as delivery-time basis, while provider refresh could update that timestamp after delivery.
- **Approved observed-delivery rule (supplied product decision):** When the approved outbound source verifies DELIVERED but provides no trustworthy actual customer-delivery time, the settlement clock may start at Sporgym's **first verified observation** of DELIVERED. This is not the customer's actual delivery time; later polls, refreshes, replays, and unrelated shipment updates must not move that observation forward. The reported Sopyo API observations showed `order_status=2` for shipped and `order_status=6` after the panel was marked delivered, with `cargo_info` retained; Sopyo support reportedly confirmed that it exposes status but no delivery timestamp. These are supplied external findings, not a new repository/API verification in this update.
- **Exact current behavior:** Phase 4 code uses the allocation's source-aligned `AllocationDeliveredObservation.firstObservedDeliveredAt` plus the frozen SALE delay. Missing/mismatched observation or NULL historical outbound snapshot fails closed; it does not fall back to mutable shipment timestamps/status. Production deployment, structural compatibility, and one natural positive observation-based finance path are verified.
- **Current impact:** The original moving-cutoff defect is repaired and its new observed-delivery authority is verified on one natural production SALE. Historical incidence and monetary impact of the former defect remain UNKNOWN.
- **Automation impact:** The FIN-BUG-003 delivery-clock blocker is closed. This does not authorize settlement/payout automation or resolve separate automation blockers and product decisions.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** Of 67 fulfillments, 58 fulfilled rows retain both `fulfilledAt` and `shipmentUpdatedAt`; the latter is later on 43 (maximum observed difference 1 day 16:25:44). Thirty-two shifted fulfilled SALE pairs have positive historical delay. Tested retained `settlementEligibleAt` values matched neither simple timestamp-plus-delay formula, so exact historical monetary impact cannot be reconstructed from these fields.
- **Audit E evidence:** Replaying scheduled selection cannot stabilize an eligibility cutoff whose underlying delivery timestamp may move after provider refresh.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (SALE timing); `backend/src/modules/shopify/fulfillment-ingestion.service.ts` (`shipmentUpdatedAt` writes); `backend/prisma/schema.prisma` (`Fulfillment.shipmentUpdatedAt`).
- **Production incidence:** Natural positive observed-delivery finance behavior is verified for order `#1141`; historical incidence of the former moving-cutoff defect remains UNKNOWN.
- **Product decision required?** The status-only first-observed fallback, outbound snapshot, one-observation/whole-allocation v1 rule, continued clock after later operational RETURNED/CANCELLED, and fail-closed missing/legacy evidence are approved. Provider actual-delivery-time precedence and any future partial-delivery/shipment-replacement model remain separate unresolved questions.
- **External clarification required?** Not for the approved status-only first-observation fallback. UNKNOWN for any future provider-supplied actual-delivery-time authority or correction semantics; do not infer it from update timestamps.
- **Minimum future repair boundary:** Implemented by preserving authoritative first-observed delivery time separately from subsequent refresh time; no historical observation backfill was performed.
- **Implementation/design boundary:** Phase 3 added immutable allocation-scoped observation with source provenance and database-enforced first-write uniqueness, and connected the exact Kargonomi delivered refresh/creation status under the allocation snapshot. Phase 3B added isolated Sopyo intake. Phase 4 consumes that provider-neutral observation in the shared SALE-delay evaluator and connected finance paths. Deployment, read-only structural verification, and one natural positive runtime verification are complete. See `docs/FIN_BUG_003_OBSERVED_DELIVERY_AUTHORITY_SPEC.md`. No historical observation backfill is authorized.
- **Vendor outbound-selection design progress:** Product approved one current vendor outbound method (KARGONOMI or VENDOR_INTEGRATION), a stable selected provider identity for Vendor Integration, separate return configuration, and creation-time allocation snapshots. The Phase 1 configuration/onboarding design is recorded in `docs/FIN_BUG_003_VENDOR_OUTBOUND_CONFIG_SPEC.md`; subsequent phases added the snapshot, observation, and finance-reader cutover without historical backfill. The natural positive production verification is recorded below.
- **Phase 1 production verification (supplied evidence):** Commit `cc4e3d848d831d17fecdc6f06a36c955b772c38d` was deployed and its migration/schema presence verified. Existing integration clients retained NULL `providerCode`; existing shipping configs remained unconfigured. No historical selection was inferred or backfilled. This paragraph records the supplied verification result; no production connection was made during Phase 2 implementation.
- **Phase 2 repository implementation and supplied production verification:** Commit `86d2b2fc1ed9f898fab65bc89b0615466dd767fe` added nullable `VendorAllocation.outboundMethodSnapshot` and `outboundIntegrationProviderSnapshot` on Shopify orders/create, current-state repair, and split allocation creation. Upsert UPDATE arms, vendor configuration edits, credential lifecycle, and operational shipment/fulfillment updates do not write the frozen fields. Split children read the assigned vendor's current selection; economic transfer only reassigns an existing allocation. The Phase 2 migration/schema was verified deployed; 162 pre-existing allocations remained NULL/NULL, with no historical backfill or unexpected pair. This production verification is supplied evidence, not a production connection in the Phase 3 task.
- **Phase 3 observation evidence:** A separate allocation-unique `AllocationDeliveredObservation` stores a database-timed, write-once `firstObservedDeliveredAt`, frozen source/provider provenance, and source reference. The canonical internal service validates the allocation snapshot and Kargonomi execution or explicitly coded same-vendor integration client, then uses PostgreSQL uniqueness for replay/concurrency. The exact Kargonomi `webservice_shipment_delivered` provider result is connected; Shopify, legacy `providerCode=NULL` clients, and projection-only shipping updates do not create this authority. Phase 3 deployment verification is supplied evidence; Phase 3B test results are local evidence only.
- **Sopyo credential-storage and Admin management progress:** A separate vendor-unique outbound credential record and internal AES-256-GCM service provide encrypted-at-rest storage, replacement, and internal retrieval using an environment-held master key. The foundation commit `55784d6fce5bcd1256e98ab1bba6e02dce15b951` and its key/schema were production-verified per supplied evidence, with zero credential rows and no historical backfill at that point. A later incremental repository step adds Admin-only configured-state read and token add/replace through the existing secure service and Admin vendor profile; the saved plaintext and encrypted fields are never returned by those APIs. Vendor users have no credential access. This remains independent of inbound `VendorIntegrationClient` tokens and current outbound selection; that credential-management step did not itself add polling, delivered intake, or finance cutover.
- **Phase 3B repository implementation evidence:** The isolated Sopyo client authenticates per credentialed vendor and queries the documented tracking-filtered orders API; polling requires the frozen SOPYO allocation snapshot, exact current allocation/event tracking, and an active same-vendor SOPYO-coded shipment client. Exact-one local/provider matching and numeric `order_status=6` call only the canonical recorder, with the Sopyo order ID as source reference. A dedicated opt-in 30-minute scheduler left other providers untouched at this historical Phase 3B implementation point; the later current Sopyo polling cadence is one minute, as documented in `docs/SHOPIFY_DISCOVERIES.md`. Mocked HTTP and isolated PostgreSQL regressions cover replay, ambiguity, provenance, and vendor isolation. These are local tests, not a live Sopyo or production rollout verification.
- **Additive push-identity implementation evidence:** A successful allocation-scoped `SopyoOrderPush` may establish Sopyo delivery through the assigned vendor credential and an exact numeric-ID detail read (`id`, `order_code`, `order_type=SOPYOAPI`, `order_status=6`), without tracking, shipment event, or inbound client. A restrictive push FK and mutually exclusive source CHECK/insert guard preserve durable provenance; unresolved pushes block tracking authority, and successful pushes require tracking results to reference the same Sopyo ID. The allocation-unique immutable DB observation clock and provider-neutral finance evaluator are unchanged. This implementation evidence is supplemented by the natural production verification below.
- **Phase 4 local implementation/test evidence:** The shared SALE evaluator requires a canonical observation matching allocation ID and frozen outbound method/provider, then applies the existing frozen delay and exact cutoff. Missing evidence fails closed. Operational status reversal alone does not revoke the clock; independent refund/return finance remains. SALE materialization/transfer, settlement preview/DRAFT/approval/scheduling, finance projections, payout preparation/revalidation, and allocation summary load the observation. Focused service tests and an isolated PostgreSQL suite cover missing evidence despite old shipment timestamps, exact cutoff, later non-delivered projection, multi-line allocation, snapshot mismatch, and preview→DRAFT→approval→payout parity. These local tests predate the natural production verification below.
- **Phase 4 production structural verification (supplied read-only evidence):** Production `/version` reported `gitCommit=125a9634693a` and `environment=production`. All 162 allocations retain legacy NULL/NULL outbound snapshots; KARGONOMI and VENDOR_INTEGRATION/SOPYO snapshots are both zero, with zero unexpected pairs. `AllocationDeliveredObservation` has zero rows; unexpected authority, orphan allocations, snapshot mismatches, observations on legacy NULL/NULL allocations, and invalid source-link combinations are all zero. Among 148 current non-terminal SALEs, zero have an evaluator-valid observation, 148 have none, zero have an observation mismatch or missing allocation link, and five without observation retain stored `settlementEligibleAt`. Stored states are 143 `ACCRUING` and five `PAYABLE`; all five stored `PAYABLE` rows also retain `settlementEligibleAt` and `payableAt`. These stored/materialized values are **not** fallback delivery authority: all 148 currently fail closed under the Phase 4 reader. Historical finance context: 155 SALE ledgers (seven voided, none PAID or SETTLED), eight APPROVED settlements, and three payout batches (none PAID or with `paidAt`). No historical delivery backfill occurred and no production finance data was changed for this verification. Structural compatibility passed with zero structural/integrity mismatches; no positive natural observation-based finance path could be checked because production has zero authoritative delivered observations. This paragraph records supplied results, not production access during this documentation edit.
- **Phase 4 structural-verification flags (historical, before order `#1141`):** `PHASE_4_DEPLOYED=YES`; `PHASE_4_PRODUCTION_STRUCTURAL_VERIFICATION=PASS`; `STRUCTURAL_MISMATCHES=0`; `CURRENT_NONTERMINAL_SALES_WITH_OBSERVATION=0`; `CURRENT_NONTERMINAL_SALES_WITHOUT_OBSERVATION=148`; `HISTORICAL_BACKFILL=NO`; `NATURAL_POSITIVE_RUNTIME_PATH_VERIFIED=NO` at that earlier inspection. These counts are not current production counts.
- **Natural production E2E closure evidence (supplied operator verification):** Automatic Sopyo push `cmuv8h9hy000cje2cc0jg29qg` for allocation `alloc-yalispor-8272455762257` / Shopify order `#1141` succeeded as Sopyo order `38154205`. Numeric detail verified the exact ID, allocation order code, `SOPYOAPI` type, and later `order_status=6`. The natural poller created immutable `AllocationDeliveredObservation` `cmuvmtom60000i82cv4egr7pk`, linked to that push with `sourceReference=38154205` and `firstObservedDeliveredAt=2026-10-05 19:17:48.132`. Cargo diagnostics reported `TESTKARGO1234` / Sürat Kargo, but cargo/tracking was **not** delivery authority; neither mutable `shippingStatus` nor Shopify fulfillment timing supplied the finance clock. No synthetic observation was inserted.
- **Natural production finance verification (supplied read-only evidence):** SALE ledger `fin-yalispor-sale-8272455762257-alloc-yalispor-8272455762257` has frozen `settlementDelayDaysSnapshot=0`; the observation matches its allocation's frozen source, so expected `eligibleAt` equals `2026-10-05 19:17:48.132` and the delay had elapsed. The queried Shopify cancellation, refund, approved return, customer-cancellation hold, integrity alert, active settlement approval, and payout-batch blockers were absent. The existing Admin selected-order preview returned `ok=true`, `writesPerformed=false`, `candidateIncluded=true`, `excludedReason=null`, and a final included SALE line. Its derived status was `payable` even though stored `settlementStatus=ACCRUING`; the line reason was “Derived payable because delivery evidence satisfies settlement delay.” Preview totals were gross sales 199995, commission 29999, commission VAT 6000, net payable 163996 minor TRY, with one eligible row. No production financial mutation was needed for verification.
- **Closure result:** `NATURAL_POSITIVE_RUNTIME_PATH_VERIFIED=YES`; `FIN_BUG_003_CLOSED=YES`. This closes the observed-delivery settlement-clock defect, not separate provider actual-time, partial-delivery, or shipment-replacement product questions. FIN-TEST-003 was a separate OPEN provider-refresh-to-finance test-coverage gap at this closure point; its current status is CLOSED on later integrated regression evidence recorded below.
- **Validation supporting CLOSED:** Focused and isolated PostgreSQL implementation regressions, deployed structural verification, natural status-6 observation creation, frozen-source/delay read-only SQL, and a read-only Admin preview demonstrating the final included derived-payable SALE line. No historical finance rewrite or synthetic production observation was performed.
- **Later Sopyo operational propagation (not additional finance closure evidence):** Phase 1 commit `1c94e9c5877170f095ebc08d061b7cf7512c353a` projects verified Sopyo `order_status=6` into `VendorAllocation.shippingStatus=delivered`, including a bounded forward repair for existing source-aligned observations, without changing the immutable `AllocationDeliveredObservation` ID or `firstObservedDeliveredAt`. Phase 2 commit `8ca18a4dbe91921e6f0960db16cc27931ed1d30f` projects that already-verified delivery to the **existing** Shopify fulfillment via `fulfillmentEventCreate(DELIVERED)`; Shopify webhook/reconciliation does not create another finance observation in this flow. The four distinct concepts are provider status-6 evidence, finance clock authority (`AllocationDeliveredObservation.firstObservedDeliveredAt`), local operational status (`VendorAllocation.shippingStatus=delivered`), and downstream Shopify Delivered projection. Neither local status nor Shopify Delivered replaces or moves the finance clock; later operational delivery/status changes after first observation do not move it. Supplied operator visual checks found orders `#1144` and `#1145` Delivered in Sporgym, Shopify Admin, and the Shopify customer account. This is **operational propagation evidence only**, not settlement eligibility, payout, shipping-deduction, or new FIN-BUG-003 finance-closure verification.

### FIN-BUG-004 — Selected-order diagnostic can contradict actual preview inclusion

- **Domain:** Settlement preview diagnostics.
- **Classification:** CONFIRMED_BUG.
- **Status:** FIXED_NOT_VERIFIED — implementation and focused/full local tests passed; production deployment was verified, but case-specific runtime verification remains outstanding.
- **Finding:** The selected-order diagnostic previously set `candidateIncluded = true` while a blocking `FinanceIntegrityAlert` removed the row from actual preview candidates.
- **Exact current behavior:** Diagnostic inclusion now derives from final filtered preview-line membership. A selected row removed by the existing integrity-alert filter reports excluded through the existing `excludedReason` field, using the observed alert category; a surviving row reports included. Economic eligibility, line membership, and settlement amounts are unchanged.
- **Current impact:** The local diagnostic/preview contradiction is repaired; historical production incidence and live alert-filtered behavior remain UNKNOWN.
- **Automation impact:** Explanation/triage blocker; not itself proof of duplicate monetary authority.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (final line IDs and observed alert category passed to selected-order diagnostics); `src/settlement-approval.test.ts` (selected alert, same-order multi-row, and DRAFT membership regressions); `backend/prisma/schema.prisma` (`FinanceIntegrityAlert`). No API shape, Prisma schema, migration, or production-data change.
- **Reported production deployment and read-only discovery:** The supplied deployment check directly verified production `git rev-parse HEAD` as implementation commit `9d8d778053c00a35af1e7251d0b65566e434e13d`. A separate production PostgreSQL inspection used `BEGIN READ ONLY` and `ROLLBACK`; it found one `FinanceIntegrityAlert`, linked through both `vendorAllocationId` and `allocationEconomicTransferId`, with `status=resolved`, `category=transfer_failed`, `severity=critical`, and `resolvedAt` present. Zero active/unresolved alerts were observed. No synthetic alert, reopened alert, settlement/order mutation, or financial-history mutation was used for verification. These are supplied observations, not production access performed for this documentation update.
- **Production incidence:** UNKNOWN.
- **Product decision required?** No identified new product rule.
- **External clarification required?** No.
- **Minimum future repair boundary:** Implemented locally within selected-order diagnostics; no economic-selection repair was made.
- **Validation required before CLOSED:** Focused selected-order/blocking-alert and broader preview/DRAFT tests passed locally, and deployment of the implementation commit was verified. No suitable active/unresolved alert case existed in the reported production inspection, so the live diagnostic/preview comparison was not exercised. Read-only runtime comparison of diagnostic, resulting preview lines, and totals remains pending until a safe naturally occurring case exists; do not manufacture a production finance mutation.

### FIN-BUG-005 — One correction deduction can abort a whole scheduled dry-run

- **Domain:** Settlement scheduling and Financial Correction.
- **Classification:** CONFIRMED functional failure.
- **Status:** CLOSED — isolated PostgreSQL and browser regressions, mandatory GitHub CI, and both Render production deployments passed for implementation commit `2e6dd0700f47604eb2b35b1ddc26b50b7fe2066b`.
- **Finding:** Before the fix, scheduled settlement used date-range scope while a pending before-settlement deduction required vendor-wide scope; its preview exception was not isolated per vendor and could abort the multi-vendor dry-run.
- **Exact current behavior:** The shared dry-run isolates only the proven vendor-wide deduction scope exception as `BLOCKED`, with `preview=null`, `canCreateDraft=false`, and the actual reason. The affected vendor receives no DRAFT and its deduction remains unconsumed; independently eligible vendors continue in deterministic order. Unexpected preview and create-time failures retain their failure behavior. The job reports the second dry-run's actual vendor results and counts, so a completed run can truthfully include blocked/skipped vendors without claiming they were drafted.
- **Current impact:** The cross-vendor abort is repaired; this does not make correction-bearing vendors generally schedulable or resolve FIN-DESIGN-008.
- **Automation impact:** This exception-isolation blocker is closed. It does not authorize unattended settlement approval, payout, or correction-to-cycle attribution.
- **Audit E evidence:** Before the fix, individual DRAFT-creation exceptions were caught but both multi-vendor dry-runs lacked per-vendor isolation.
- **Implementation and validation evidence:** Commit `2e6dd0700f47604eb2b35b1ddc26b50b7fe2066b` added the narrow shared dry-run boundary, second-pass job reporting, Admin blocked-reason display, and real-authority A/B/C regression. The supplied local Package C results were canonical bootstrap PASS, 153/153 isolated PostgreSQL tests PASS, 2/2 advisory-lock tests PASS, 3,692 standard tests PASS, backend/frontend builds and backend typecheck/smoke PASS, 9/9 mock browser and 5/5 real browser scenarios with 5/5 DB post-checks PASS. [GitHub CI run #1385](https://github.com/onurdpl/1vendor-dashboard/actions/runs/37829169549) passed the fresh bootstrap/catalog, isolated PostgreSQL suites, builds/tests, backend smoke, and real-browser smoke for that exact SHA. Render showed that SHA `Live` for both the [backend](https://dashboard.render.com/web/srv-d81h5a8sfn5c73a7g2p0/deploys) and [frontend](https://dashboard.render.com/static/srv-d81h233bc2fs7390gvpg/deploys); production `/ready` returned HTTP 200 with `status=ready`. No production financial write-run was performed for verification.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (specific scope exception in shared dry-run); `backend/src/modules/finance/settlement-schedule-job.service.ts` (second-pass result); `src/fin-bug-005-settlement-preview-isolation.postgres.test.ts` (A blocked/unchanged authority and B/C DRAFT/source lineage); `src/settlement-schedule.test.ts`; `src/settlement-schedule-job.test.ts`; `src/pages/AdminScheduledSettlementsPage.tsx` (blocked reason and unevaluated amount). The deduction scope guard and monetary selection in `backend/src/modules/finance/settlement-approval.service.ts` were not changed.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Not for this isolation fix. How correction sources enter future scheduled cycles remains unresolved under FIN-DESIGN-008; no correction is bypassed here.
- **External clarification required?** No.
- **Minimum future repair boundary:** Implemented for the specific fail-closed deduction scope conflict only; FIN-DESIGN-008 and job retry/recovery remain separate work.
- **Validation required before CLOSED:** Met by the isolated A/B/C PostgreSQL regression, job/route/Admin tests, mandatory CI run #1385, and verified production deployments/readiness. No synthetic production correction or settlement was created.

### FIN-BUG-006 — Inactive VendorFinancialProfile can be unintentionally reactivated

- **Domain:** Vendor financial profile.
- **Classification:** CONFIRMED_BUG.
- **Status:** FIXED_NOT_VERIFIED.
- **Finding:** Before the fix, normal profile GET selected active profiles only. An existing inactive profile appeared to the edit flow as no active profile; UI omitted `active`; upsert used `input.active ?? true` and could save defaults/form values over existing policy.
- **Pre-fix behavior:** Saving finance settings could silently reactivate an intentionally inactive profile and replace prior settings.
- **Current impact:** Vendor finance policy can change beyond the Admin's stated edit.
- **Automation impact:** CRITICAL BLOCKER before any scheduler relies on `active=true`.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** Both production VendorFinancialProfile rows were active; no inactive profile exposed this edit-flow bug. Historical silent reactivation was not proven.
- **Audit E evidence:** Schedule profile enumeration filters for `active=true`; the inactive-profile edit/reactivation defect therefore directly affects which vendors a future worker would consider.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`getVendorFinancialProfile`, `upsertVendorFinancialProfile`, `input.active ?? true`); `src/pages/VendorProfilePage.tsx` (finance-policy form/payload); `backend/prisma/schema.prisma` (`VendorFinancialProfile`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No identified new business rule; inactive-state preservation is required.
- **External clarification required?** No.
- **Minimum future repair boundary:** Correct inactive-profile read/update semantics and add targeted regression coverage; no implementation chosen here.
- **Validation required before CLOSED:** Inactive profile read/edit/save regression with real persistence, unchanged inactive state and policy unless explicitly changed.
- **Implementation evidence:** The Admin-specific GET now reads the persisted row regardless of `active`; the Admin page uses that GET and keeps its cache separate from the vendor-facing read. Ordinary upsert reads persisted settings and omits `active` from an existing-row update when input omits it, while new-row default and explicit Admin input remain unchanged. Focused service/route/UI tests and an isolated PostgreSQL 16 read/edit/reload/scheduler regression passed. The scheduler's `active=true` predicate and historical finance records were not changed; there was no schema change, migration, or backfill. Production runtime verification remains pending; do not treat Audit F's absence of inactive rows as a live regression case.
- **Deployment/runtime verification:** Implementation commit `f6d3e450e0f156ed299382c827ceb6a1611b47ed` is deployed to production; the deployed Git SHA was directly verified. A production PostgreSQL check was performed inside `BEGIN READ ONLY` and rolled back: 2 `VendorFinancialProfile` rows were active and 0 were inactive. Therefore no safe naturally occurring inactive-profile case was available to exercise the regression. No profile was deactivated or created for testing, and no production mutation occurred. Local focused tests (133/133), isolated PostgreSQL regression (2/2), full suite (3,461 passed; 144 skipped), backend typecheck/build, frontend build, and `git diff --check` remain the implementation proof. Runtime closure remains pending until a safe naturally occurring inactive profile exists.

### FIN-BUG-007 — Concurrent Logo create can send the same invoice request more than once

- **Domain:** Logo İşbaşı invoice execution.
- **Classification:** CONFIRMED_BUG.
- **Status:** OPEN.
- **Finding:** Two create operations can load the same executable `PENDING` or `FAILED` local invoice record before either external request completes. No pre-send row lock, atomic execution claim, `EXECUTING` state, or demonstrated provider idempotency key prevents both HTTP requests from leaving the application.
- **Exact current behavior:** The partial unique DB index protects against a second active **local** invoice record for the settlement/provider, not a second provider POST for the same record.
- **Current impact:** Duplicate external create requests are possible. Whether Logo actually issues two invoices is UNKNOWN.
- **Automation impact:** CRITICAL BLOCKER before unattended Logo create.
- **Audit E evidence:** The external POST has no durable exclusive pre-send claim. A crash after provider send but before local result persistence can leave apparently executable local state despite an UNKNOWN external outcome; unattended replay is unsafe. Provider idempotency remains UNKNOWN.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-logo-commission-invoice-create.service.ts` (status read, validation, provider send); `backend/src/modules/finance/settlement-commission-invoice-record.service.ts` (status updates); `backend/prisma/migrations/20260610170000_add_settlement_commission_invoice_model/migration.sql` (active-record partial unique index).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new business rule established by this concurrency defect.
- **External clarification required?** Yes: Logo provider idempotency and duplicate-create behavior.
- **Minimum future repair boundary:** Durable exclusive execution ownership plus provider-safe idempotency/reconciliation semantics.
- **Validation required before CLOSED:** Focused service tests, real PostgreSQL concurrency test, provider contract evidence, and relevant integration verification.

### FIN-BUG-008 — Aggregated Logo line VAT can diverge from settlement line-rounded VAT

- **Domain:** Commission invoice monetary representation.
- **Classification:** CONFIRMED_BUG — local contract mismatch.
- **Status:** OPEN.
- **Finding:** Settlement commission VAT is calculated and rounded at financial-line level, then summed. The Logo payload sends one aggregate commission line and one VAT rate. VAT calculated on that aggregate is not guaranteed to equal the frozen sum of individually rounded VAT amounts.
- **Exact current behavior:** Two small commission lines can each round to a VAT amount whose sum differs from VAT rounded once on their aggregate commission. Actual Logo rounding behavior remains UNKNOWN.
- **Current impact:** Potential invoice-total mismatch between frozen settlement economics and the provider document; actual production mismatch is unproven.
- **Automation impact:** BLOCKER before treating invoice monetary equivalence as authoritative.
- **Audit F production evidence — CANNOT_PROVE_FROM_RETAINED_DATA:** All five locally CREATED production Logo invoice rows lack stored `invoiceTotalMinor` and `invoiceCurrency`; the proposed provider-total comparison cannot be performed from retained data. No production monetary mismatch is established, and the local contract finding remains OPEN.
- **Evidence / relevant code locations:** `backend/src/modules/finance/payout-calculator.ts` (per-line commission VAT rounding); `backend/src/modules/finance/settlement-approval.service.ts` (line totals summed); `backend/src/modules/finance/settlement-logo-request-snapshot-builder.service.ts` and `backend/src/modules/logo-isbasi/logo-isbasi-commission-preview.ts` (single aggregate Logo line and VAT rate).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: accounting-approved invoice representation and tolerance.
- **External clarification required?** Yes: Logo VAT rounding behavior.
- **Minimum future repair boundary:** Define approved invoice arithmetic representation and reconcile provider result against frozen settlement authority.
- **Validation required before CLOSED:** Focused small-amount/multiple-line rounding tests, approved accounting contract, Logo behavior evidence, and provider-total reconciliation verification.

### FIN-BUG-009 — Historical DRAFT payout lines cannot satisfy current REVIEW lineage validation

- **Domain:** Payout transition and historical settlement lineage.
- **Classification:** CONFIRMED_BUG — CODE-BACKED PRODUCTION EXPOSURE; no production transition attempt was observed.
- **Status:** FIXED_NOT_VERIFIED — compatibility is deployed and production read-only lineage verification passed; controlled production transition/cancellation verification remains outstanding.
- **Finding:** At the audited pre-implementation baseline, payout transition revalidation rejected any `PayoutBatchLine` without `settlementApprovalLineId`. Audit F reported three production DRAFT payouts whose 11 lines all have that direct link NULL.
- **Audited pre-implementation behavior:** DRAFT → REVIEW invoked revalidation and returned the `settlement_approval_line_missing` blocker for those historical lines. Mark Paid required REVIEW, invoked the same revalidation, and its paid-event builder also required the direct settlement-line ID. An existing focused test expected REVIEW rejection when approved settlement backing was missing. No production REVIEW or Mark Paid attempt was executed, so an actual production HTTP/database failure is **not** claimed.
- **Implementation safety regression (isolated PostgreSQL, before the cancellation fix):** A strict runtime resolver let a uniquely linked historical NULL-line payout reach REVIEW and PAID without backfilling its direct field. `cancelSettlementApproval` then cancelled the backing approval because its PAID guard joined only through that still-NULL direct field. The regression expected rejection but observed cancellation success. This is not a production transition/cancellation observation; paid-linked settlement protection is part of this same lineage-compatibility repair, not the separate payout-grouping question in FIN-DESIGN-004.
- **Local implementation evidence:** Modern non-NULL settlement-line IDs remain authoritative. A historical NULL ordinary payout line resolves only from one total local ledger-derived settlement-line candidate, with missing/ambiguous or inconsistent lineage rejected and no historical backfill. REVIEW and Mark Paid reuse the effective line for validation and paid-event identity. Settlement cancellation now locks potential historical payout batches, applies the same unique-lineage/scope/type/frozen-amount checks to PAID/`paidAt` lines, and rejects cancellation of their backing approval. The isolated FIN-BUG-009 PostgreSQL suite passes 21 tests, including the formerly failing PAID cancellation case and both cancellation/Mark Paid race orderings; existing Financial Correction PostgreSQL suites pass 113 tests.
- **Production deployment and read-only verification (reported):** Production was confirmed running implementation commit `e225956e8fff3a94673632e83ae26ea59e70410a`. A PostgreSQL `BEGIN READ ONLY` / `ROLLBACK` inspection found three DRAFT payouts and 11 relevant lines: all 11 retain NULL `settlementApprovalLineId`, all have `financeLedgerEntryId` and an existing ledger row, and all 11 resolve to exactly one ledger-derived settlement line (zero missing, zero ambiguous; maximum candidate count one). All 11 backing settlements are APPROVED. Two payouts derive from one settlement each and one pools two. No historical link was backfilled and no production mutation was performed. This verifies structural lineage prerequisites, not every remaining REVIEW or Mark Paid blocker.
- **Controlled production write verification:** No production payout was transitioned to REVIEW or PAID, and no settlement cancellation was attempted. The three DRAFT payouts cannot be treated as test-only data: for their nine backing Shopify orders, no matching WebhookEvent or retained raw payload/test flag was found; test-only provenance for all nine remains UNKNOWN. A controlled REVIEW → PAID → cancellation test was intentionally not performed. Actual production transition behavior remains unobserved.
- **Audited production impact:** The three existing DRAFT payouts had a code-backed incompatibility with the pre-implementation REVIEW transition requirement. The deployed compatibility's lineage assumptions match the current 11-line production shape, but whether each payout passes every other transition check remains UNKNOWN without a separately authorized controlled action.
- **Automation impact:** BLOCKER for progression of these historical payouts and any automated payment-ready workflow that assumes all DRAFTs can enter REVIEW.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`validatePayoutBatchBeforeTransitionWithClient`, `markPayoutBatchReview`, `markPayoutBatchPaid`, `buildPayoutPaidEvents`); `backend/src/modules/finance/settlement-approval.service.ts` (`cancelSettlementApproval`); `src/payout-batch-preparation.test.ts`, `src/settlement-approval.test.ts`, and `src/fin-bug-009-legacy-payout.postgres.test.ts`; Audit F production-state evidence in this register. FIN-DESIGN-004 separately covers pooling and migration compatibility, not this current transition consequence.
- **Production incidence:** CODE-BACKED PRODUCTION EXPOSURE for 3 DRAFT payouts / 11 lines; actual transition failure unobserved.
- **Product decision required?** An auditable compatibility/remediation procedure must be approved before production mutation; no new finance amount or payment rule is selected here.
- **External clarification required?** No provider behavior is needed to establish the local lineage mismatch. External EFT state remains UNKNOWN and must not be inferred.
- **Minimum future repair boundary:** Preserve payout amounts, approved settlement and ledger authority, and audit history. Do not guess or silently backfill settlement lineage or mutate the three production DRAFT payouts. Any compatibility/remediation path must use the already proven deterministic ledger-derived lineage or another explicitly approved mechanism, with an auditable procedure before touching production.
- **Validation required before CLOSED:** Approved remediation/compatibility design; isolated historical fixture with NULL `settlementApprovalLineId`; proof that ledger-derived lineage remains unique and unambiguous; REVIEW transition regression; Mark Paid transition compatibility test where applicable; isolated PostgreSQL proof that a uniquely linked historical PAID payout blocks backing-settlement cancellation while modern direct-linked PAID protection and unrelated cancellation behavior remain unchanged; relevant cancellation-versus-PAID concurrency proof; production read-only verification before mutation; and controlled production verification after any separately authorized remediation.

### FIN-BUG-010 — Vendor-owned Sopyo outbound shipping can be deducted from vendor payout

- **Domain:** SALE shipping snapshots and vendor settlement economics.
- **Classification:** CONFIRMED_BUG / BUSINESS_RULE_MISMATCH against the approved vendor-owned Sopyo outbound model.
- **Status:** FIXED_NOT_VERIFIED — focused and isolated PostgreSQL regressions pass; no new natural production SALE has verified the guard yet.
- **Finding:** Before this guard, a new SALE copied `VendorFinancialProfile` FIXED or EXTERNAL_PROVIDER shipping authority and a confirmed `ShipmentShippingCost` without consulting the allocation's frozen outbound source. A `VENDOR_INTEGRATION` / `SOPYO` allocation could therefore deduct outbound carrier cost even though the vendor pays its own carrier directly. This is a code-capable path, not a claim of a production double charge.
- **Exact current behavior:** New SALE creation for an allocation frozen as exactly `VENDOR_INTEGRATION` / `SOPYO` persists `deductShippingEnabledSnapshot=false`, `shippingModeSnapshot=DISABLED`, zero `fixedShippingFeeSnapshot`, and NULL shipping cost, VAT, source, provider, and cost ID snapshots. The shared narrow override is applied at normal SALE creation, economic-transfer target SALE creation, and allocation-split replacement SALE creation. Other frozen outbound identities retain their existing snapshot behavior. Existing SALE rows are not rewritten.
- **Current impact:** The approved rule is that the Sopyo-integrated vendor pays its own outbound carrier; Sporgym must not deduct that same carrier charge from vendor payout. Operational carrier/tracking or `In Transit` state is not evidence that Sporgym paid the charge.
- **Automation impact:** Future settlement/payout automation must consume the frozen new-SALE authority and must not infer shipping liability from operational status or current vendor configuration.
- **Evidence / relevant code locations:** `backend/src/modules/finance/sale-shipping-snapshot.service.ts`, `sale-ledger.service.ts`, `economic-transfer.service.ts`, `backend/src/modules/orders/allocation-split.service.ts`; `src/sale-ledger-foundation.test.ts`, `src/economic-transfer.service.test.ts`, `src/allocation-split-service.test.ts`, and `src/sopyo-vendor-owned-shipping.postgres.test.ts`. Focused finance suites passed 175/175; isolated PostgreSQL 16 suite passed 5/5; full unit suite passed 3,599 with 207 skipped. The database regression persisted/reloaded SALE snapshots, verified the delivered-observation clock was unchanged, and compared settlement preview before/after `In Transit` (88.00 TRY in each state). Existing Kargonomi FIXED and EXTERNAL_PROVIDER calculations remained 63.00 TRY and 52.00 TRY respectively on the same merchandise/commission fixture.
- **Production incidence:** Read-only audit on 2026-10-06 found three frozen-Sopyo allocations and three linked active SALEs; all three had DISABLED/zero shipping deduction authority, no settlement line, and no payout line. No production monetary incidence was proven. Ownership of 164 legacy NULL/NULL allocations remains **UNKNOWN**.
- **Later Delivered-projection interaction (repository audit; not monetary runtime verification):** Sopyo Phase 1 `1c94e9c5877170f095ebc08d061b7cf7512c353a` and Phase 2 `8ca18a4dbe91921e6f0960db16cc27931ed1d30f` changed operational/Shopify delivery propagation, not `deductShippingEnabledSnapshot`, `shippingModeSnapshot`, `fixedShippingFeeSnapshot`, shipping cost/VAT/provider snapshots, the payout shipping-deduction formula, or the approved vendor-owned Sopyo carrier-cost rule. Existing finance calculation can treat `shippingStatus=delivered` as a fulfillment/shipped signal for a deduction that was **already enabled** by frozen shipping snapshots. For correctly guarded new exact-Sopyo SALEs, the disabled/zero snapshots prevent this Delivered projection alone from creating a shipping deduction. Whether any historical Sopyo-related SALE with enabled positive shipping snapshots changed its calculated amount after the local Delivered projection is **UNKNOWN**; the `#1144`/`#1145` SALE snapshots and settlement monetary outcomes are also **UNKNOWN**. Operational or Shopify Delivered status alone does not verify FIN-BUG-010 monetary correctness or establish a new finance bug.
- **Product decision required?** No for the approved exact Sopyo V1 boundary; all other provider payer rules remain unapproved/UNKNOWN.
- **External clarification required?** No for this frozen local finance rule.
- **Minimum future repair boundary:** Keep the rule on new SALE shipping snapshots only. Do not alter historical finance rows, approved settlements, payout batches, PAID history, legacy NULL/NULL ownership, Kargonomi, return shipping, or delivered-observation authority.
- **Validation required before CLOSED:** A safe naturally occurring production SALE with exact frozen Sopyo outbound identity must be inspected read-only for disabled/zero persisted shipping authority, followed by read-only finance/settlement evaluation if available. Do not create or mutate production finance history solely to close this finding.

## Potential defect requiring proof

### FIN-RISK-001 — Multiple-return hold may be released by unrelated refund evidence

- **Domain:** Return hold and settlement eligibility.
- **Classification:** LIKELY_BUG_NEEDS_RUNTIME_PROOF.
- **Status:** NEEDS_RUNTIME_PROOF.
- **Finding:** Approved-return hold logic appears to treat any refund evidence on an allocation as sufficient to suppress the hold.
- **Exact current behavior:** Code suggests that with one refunded return and another approved-but-unrefunded return on the same allocation, the latter might not hold the SALE. Whether this state is reachable is unproven.
- **Current impact:** Potential premature settlement; not confirmed.
- **Automation impact:** Potential eligibility blocker pending proof; do not turn it into a confirmed bug without evidence.
- **Audit F production evidence:** One allocation has at least two returns and a refund; zero combine multiple returns, an approved return, and a refund in the candidate configuration. One allocation has an approved return and a refund. The hypothesized hold failure remains unproven. Open-looking return/settlement overlap is reported separately below and is not automatically classified as a blocker.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (return/hold candidate logic); return/refund models in `backend/prisma/schema.prisma`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** UNKNOWN until the multi-return state and existing rule are proven.
- **External clarification required?** UNKNOWN; use local/schema evidence first.
- **Minimum future repair boundary:** Establish a valid multi-return fixture and test hold behavior before choosing any code change.
- **Validation required before CLOSED:** Runtime or production-safe schema/fixture proof of reachability, focused hold test, then implementation/integration validation if defect confirmed.

### FIN-RISK-002 — Non-2xx Logo create response is retryable FAILED without proven non-creation

- **Domain:** Logo external execution and recovery.
- **Classification:** NEEDS_EXTERNAL_PROOF / DESIGN RISK.
- **Status:** BLOCKED_BY_EXTERNAL_INFO.
- **Finding:** Thrown network/timeout ambiguity maps to `UNKNOWN`, but every explicit non-2xx provider response is persisted as `FAILED` and may be retried. Repository evidence does not prove that every non-2xx means Logo did not create an invoice.
- **Exact current behavior:** A `FAILED` record can be retried; whether a prior non-2xx response followed an external creation is UNKNOWN.
- **Current impact:** A retry may theoretically duplicate an externally created invoice; no production duplicate is established.
- **Automation impact:** BLOCKER for automatic `FAILED` retry.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** The five production Logo invoice records are CREATED; no FAILED record was found. Provider non-2xx/non-creation semantics remain unproven.
- **Audit E evidence:** Crash-after-send and non-2xx outcomes require different treatment from a proven pre-send failure; the current finance job has no general retry classification that can establish safe provider resend.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-logo-commission-invoice-create.service.ts` (non-2xx, timeout, and retry handling).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No retry policy should be selected before provider semantics are established.
- **External clarification required?** Yes: Logo error taxonomy and timeout/create semantics.
- **Minimum future repair boundary:** Classify provider outcomes using proven non-creation or reconcile ambiguous results before retry.
- **Validation required before CLOSED:** Provider contract evidence, focused response-classification tests, and safe retry/reconciliation integration verification.

### FIN-RISK-003 — Logo request snapshot creation versus settlement cancellation serialization is unproven

- **Domain:** Settlement and invoice reservation concurrency.
- **Classification:** NEEDS_RUNTIME_PROOF.
- **Status:** NEEDS_RUNTIME_PROOF.
- **Finding:** Logo request snapshot build/insert and settlement cancellation are not proven to share an atomic serialization boundary. A newly created `PENDING` record immediately becomes a settlement cancellation blocker.
- **Exact current behavior:** A concurrent cancellation/request-snapshot race is possible from the separate checks, but its durable outcome has not been reproduced against PostgreSQL; this is not classified as a confirmed bug.
- **Current impact:** Potential inconsistency in settlement cancellation versus invoice reservation; production incidence is unproven.
- **Automation impact:** Proof requirement for unattended snapshot creation, not a confirmed blocker until reproduced; automation design must account for it.
- **Audit E evidence:** A PENDING snapshot is a durable local intent and active-invoice uniqueness prevents another active record, but that constraint alone does not prove snapshot insertion and settlement cancellation serialize correctly.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-logo-request-snapshot-builder.service.ts`; `backend/src/modules/finance/settlement-commission-invoice-record.service.ts` (record insertion); `backend/src/modules/finance/settlement-approval.service.ts` (cancellation invoice check).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Reservation/cancellation policy remains unresolved if the race is confirmed.
- **External clarification required?** No; establish local DB behavior first.
- **Minimum future repair boundary:** Reproduce the race in a real PostgreSQL fixture before selecting serialization changes.
- **Validation required before CLOSED:** Real PostgreSQL concurrent snapshot/cancellation test and, if a defect is confirmed, focused regression after approved repair.

### FIN-RISK-004 — Payout `paidAt` may not represent actual EFT execution time

- **Domain:** Payment time and PAID evidence.
- **Classification:** NEEDS_RUNTIME_PROOF / POLICY_GAP.
- **Status:** NEEDS_RUNTIME_PROOF.
- **Finding:** Payment Preparation sends browser click-time as `paidAt`; Admin cannot enter the actual EFT execution time in that UI. Backend accepts any syntactically parseable date, with no established future-date or historical-distance bound.
- **Audit E evidence:** No local retry or orchestration state can reconstruct an external EFT sent while the application was unavailable. Bank/operator evidence remains necessary; PAID remains an explicit Admin action.
- **Exact current behavior:** The supplied timestamp becomes `PayoutBatch.paidAt` and ledger `settledAt`. Whether it matches the external transfer event is not verified by the application.
- **Current impact:** Historical local payment time may differ from actual bank time; production incidence is UNKNOWN. The field is not labeled wrong until its intended semantics are approved.
- **Automation impact:** `paidAt` cannot be treated as authoritative external-bank execution time without a contract and evidence.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** All three production payouts are DRAFT; none is PAID, so no local `paidAt`/payment-reference population can resolve this bank-time question.
- **Evidence / relevant code locations:** `src/features/finance/paymentPreparationApi.ts` (`markPayoutBatchPaid`); `src/pages/AdminPaymentPreparationPage.tsx` (no time input); `backend/src/modules/finance/finance.service.ts` (`parseMarkPayoutBatchPaidInput`, `markPayoutBatchPaid`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: whether `paidAt` means Admin confirmation, EFT initiation, EFT completion, or another event.
- **External clarification required?** Yes: bank/operator time evidence and reconciliation practice.
- **Minimum future repair boundary:** Establish the intended time authority and validation/presentation before altering persistence or historical records.
- **Validation required before CLOSED:** Approved time contract, focused API/UI/real-DB tests, and operational evidence where applicable.

## Design gaps and current-architecture facts

These entries identify missing or unresolved contracts. They are **not** authorization to implement a new rule.

### FIN-DESIGN-001 — Biweekly means global even ISO week, not vendor 14-day cadence

- **Domain:** Settlement cadence.
- **Classification:** BUSINESS_RULE_MISMATCH / DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** `BIWEEKLY` means configured UTC weekday in an even ISO week; no vendor-specific anchor exists.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** Both current finance profiles are WEEKLY/WEDNESDAY; no BIWEEKLY vendor is present. The future cadence contract remains unresolved.
- **Exact current behavior:** ISO week 53/year boundaries can create a 21-day gap. Current profile does not prove “every 14 days.”
- **Current impact:** Cadence expectations can diverge from schedule.
- **Automation impact:** Blocks an exact biweekly/every-14-day promise.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (due calculation); `backend/prisma/schema.prisma` (`settlementFrequencyType`, `weeklySettlementDay`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: calendar/parity versus anchored 14-day semantics.
- **External clarification required?** No.
- **Minimum future repair boundary:** Approve semantics before altering due-date calculation or labels.
- **Validation required before CLOSED:** Approved decision, ISO week-53/year rollover and vendor configuration tests.

### FIN-DESIGN-002 — Settlement frequency is not payment cadence

- **Domain:** Vendor finance policy and payout.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Weekly/biweekly settings govern scheduled settlement DRAFT due-ness, not payout/EFT frequency or due date.
- **Exact current behavior:** Payout preparation is a separate manual vendor-wide operation; no profile-driven payment cadence is established.
- **Current impact:** Settlement weekday cannot be promised as payment timing.
- **Automation impact:** Payment-ready automation lacks a cadence contract.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts`; `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`); `src/pages/FinancePage.tsx` (weekday fallback).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes if a real payment cadence is desired.
- **External clarification required?** No.
- **Minimum future repair boundary:** Decide whether payment cadence exists and distinguish it from settlement scheduling in API/UI.
- **Validation required before CLOSED:** Approved contract and tests/UI verification of resulting scheduling and payment labels.

### FIN-DESIGN-003 — Scheduled settlement is cumulative, not a closed period

- **Domain:** Settlement period.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Scheduled DRAFT has `periodStart = null` and `periodEnd` at end of UTC run date; older unclaimed eligible sources can be selected.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** Both scheduled DRAFT settlements have `periodStart = NULL`, span at least 14 days of included ledger `createdAt`, and cross calendar-week boundaries. This is actual cumulative source coverage, not a closed weekly period.
- **Exact current behavior:** “Weekly” describes a DRAFT opportunity, not necessarily a week of sales.
- **Current impact:** One settlement can cover multiple older source periods.
- **Automation impact:** Period reporting/payment claims need a decision before automation.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (run date/preview); `backend/src/modules/finance/settlement-approval.service.ts` (period filters and DRAFT creation).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: cumulative catch-up versus closed economic periods.
- **External clarification required?** No.
- **Minimum future repair boundary:** Define period ownership and reconcile selection, identity, and labels.
- **Validation required before CLOSED:** Approved period contract and boundary/missed-run tests, including actual source coverage.

### FIN-DESIGN-004 — Payout is vendor-wide and can pool settlement cycles

- **Domain:** Payout grouping.
- **Classification:** DESIGN_GAP / CURRENT_ARCHITECTURE_FACT.
- **Status:** OPEN.
- **Finding:** `preparePayoutBatch({ vendorId })` receives no settlement IDs, cycle key, period, or payment date.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** Of three DRAFT payouts, ledger-derived lineage maps two to one settlement each and one to two settlements. All 11 historical payout lines retain `financeLedgerEntryId` but have `settlementApprovalLineId = NULL`; each maps to exactly one settlement line/settlement through retained ledger evidence, with no ambiguity or orphan ledger link. Any future direct non-null settlement-line authority needs explicit backward compatibility or safe migration for these 11 rows.
- **Audit G cross-reference:** FIN-BUG-009 records the distinct current REVIEW transition consequence of those NULL direct links; this entry remains about payout grouping and historical compatibility.
- **Exact current behavior:** It can pool eligible APPROVED sources across multiple manual/scheduled settlements, cycles, correction-source settlements, and dates.
- **Current impact:** A payout is not cycle-bound even when UI language might suggest a payment period. Audit C established that pooled settlements can have different Logo invoice states—`CREATED`, `FAILED`, `UNKNOWN`, or no record. Audit D confirmed that the payment screen shows aggregate amounts and a source count, not complete per-settlement lineage or Logo evidence. This does not establish an invoice gate.
- **Automation impact:** Grouping must be chosen before payment-ready automation.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch` source selection and payout transitions); `src/features/finance/paymentPreparationApi.ts`; `src/pages/AdminPaymentPreparationPage.tsx` (no pooled Logo invoice readiness view); `backend/prisma/schema.prisma` (`SettlementCommissionInvoice`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: vendor-wide versus cycle-bound, including multi-cycle pooling.
- **External clarification required?** No.
- **Minimum future repair boundary:** Approve grouping contract before altering source selection or period UI.
- **Validation required before CLOSED:** Approved contract and multi-settlement/mixed-cycle real-DB payout plus payment-dossier UI verification.

### FIN-DESIGN-005 — Missed/failed settlement-run recovery is undefined

- **Domain:** Scheduled job recovery.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Job-run identity is unique by run date; failed/processing dates are not simply rerun.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** `SettlementScheduleJobRun` has zero rows. No persisted production PROCESSING, FAILED, or duplicate-run instance was found; the static recovery gap remains OPEN.
- **Exact current behavior:** A later due run can cumulatively collect older unclaimed sources, but this is not an explicit retry/catch-up contract.
- **Audit E evidence:** `SettlementScheduleJobRun.runDate` is unique by UTC date. PROCESSING and FAILED runs cannot resume through the same job command: any duplicate date is returned as already processed regardless of persisted status. The finance job has no lease, heartbeat, stale timeout, takeover, per-vendor checkpoint, or same-date resume. A crash before the final run update can leave committed vendor DRAFTs with a PROCESSING run and no durable per-vendor result. Later cumulative selection is not a defined recovery contract; see FIN-UI-015 and FIN-TEST-015.
- **Current impact:** Operators cannot infer whether a missed run is retried, skipped, or folded into the next cycle.
- **Automation impact:** BLOCKER for unattended scheduler recovery.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (job run, cycle key, dry-run/create); `backend/prisma/schema.prisma` (`SettlementScheduleJobRun`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: recovery/catch-up semantics.
- **External clarification required?** No.
- **Minimum future repair boundary:** Decide recovery behavior, then align job identity, retries, and cumulative selection.
- **Validation required before CLOSED:** Failed/missed/repeated-run tests and real-DB uniqueness verification.

### FIN-DESIGN-006 — Manual settlement can split a scheduled cycle

- **Domain:** Settlement grouping.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Manual vendor-wide/date-range/selected-order/selected-allocation settlements do not carry a scheduled cycle key.
- **Exact current behavior:** They can consume sources before the scheduled run; the scheduled run sees fewer available rows.
- **Current impact:** `scheduledCycleKey` does not express complete ownership of an economic period.
- **Automation impact:** Cycle completeness cannot be assumed.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (selection scopes, active-line exclusion); `backend/src/modules/finance/settlement-schedule.service.ts` (scheduled key).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes if cycles should be complete economic periods.
- **External clarification required?** No.
- **Minimum future repair boundary:** Decide manual/scheduled overlap policy before changing source claims.
- **Validation required before CLOSED:** Approved policy and real-DB overlap/race test.

### FIN-DESIGN-007 — Debt has no cycle cutoff and freezes at payout preparation

- **Domain:** Vendor balance and payout.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Debt is applied when payout is prepared; there is no established debt-cycle ownership/cutoff.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** `VendorBalanceEvent` has zero rows, so no production debt-after-DRAFT timing case was found. The cutoff decision remains unresolved.
- **Exact current behavior:** Vendor debt offset is calculated and frozen at payout preparation. New debt after DRAFT does not recalculate that batch. REVIEW and Mark Paid revalidate its attached sources but do not perform a fresh vendor-wide debt calculation.
- **Current impact:** The batch can progress with its original offset although the vendor's current outstanding debt differs. Whether that makes the batch stale, or requires cancellation/rebuild, remains an unresolved product decision.
- **Automation impact:** BLOCKER for payment-ready semantics.
- **Audit E evidence:** Payout preparation uses a vendor row lock and Serializable transaction with active-source checks, protecting local selection. It has no deterministic preparation-request identity: a retry after a successful but unobserved commit cannot identify its prior batch from a logical run key, and newly approved sources or debt can change the selection.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`, debt offset, REVIEW/PAID revalidation); vendor-balance service.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: debt cutoff and stale-payout disposition.
- **External clarification required?** No established external EFT state; that operational state remains UNKNOWN.
- **Minimum future repair boundary:** Decide cutoff/rebuild semantics without modifying PAID history.
- **Validation required before CLOSED:** Real-DB debt-before/after-DRAFT transition tests plus approved policy.

### FIN-DESIGN-008 — Financial Correction sources do not map cleanly to scheduled date ranges

- **Domain:** Financial Correction and settlement scheduling.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Before-settlement correction credits are vendor-wide; pending deductions require vendor-wide scope/full coverage; scheduled settlement is date-range scoped.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** No Financial Correction authority, claim, credit, deduction, zero-net acknowledgement, or checked downstream correction row was found. This does not weaken the static scheduling-scope mismatch.
- **Exact current behavior:** Correction sources have no scheduled-cycle attribution, and scheduled date-range cannot truthfully include complete vendor economics by silently ignoring them.
- **Current impact:** Scheduled processing cannot include every authorized correction under current scope rules.
- **Automation impact:** BLOCKER.
- **Audit E evidence:** A pending deduction's vendor-wide requirement can raise during the scheduled date-range dry-run before a job-run row or per-vendor failure record is created; this is an exception-isolation problem as well as a scope mismatch (FIN-BUG-005).
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (correction scope/selection); `backend/src/modules/finance/settlement-schedule.service.ts` (date-range call).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: correction source attribution and treatment in scheduled cycles.
- **External clarification required?** No.
- **Minimum future repair boundary:** Approve attribution/scope policy; preserve Financial Correction authority and fail-closed checks.
- **Validation required before CLOSED:** Approved contract and credit/deduction/scheduled real-DB regression.

### FIN-DESIGN-009 — Zero payout disposition is unresolved

- **Domain:** Payout.
- **Classification:** DESIGN_GAP / BACKEND_UI_MISMATCH.
- **Status:** OPEN.
- **Finding:** Settlement UI can say “Accounting Review” and “No payout amount,” yet payout preparation can create a `0.00` DRAFT and payout actions are primarily status-driven.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** All three production payouts have positive net amounts; no zero-net payout was observed. This does not select a zero-payout policy.
- **Exact current behavior:** No approved contract establishes whether a zero batch should progress to REVIEW/PAID as accounting evidence or stop before payment workflow. Audit D confirmed that REVIEW and Mark Paid are status-driven, with no zero-net transition gate; this does not prove an external EFT exists for a zero batch.
- **Current impact:** A zero-value batch can be presented within a payment process without clear meaning.
- **Automation impact:** BLOCKER until disposition is approved.
- **Audit E evidence:** The orchestration layer provides no structured policy blocker or retry class that would safely distinguish a zero accounting batch from an external payment instruction. No disposition is selected here.
- **Evidence / relevant code locations:** `src/pages/AdminSettlementApprovalsPage.tsx` (zero-payable copy); `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`, payout transitions); payout tests under `src/`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes.
- **External clarification required?** No.
- **Minimum future repair boundary:** Decide zero-batch purpose and allowed transitions; then align backend/UI.
- **Validation required before CLOSED:** Approved disposition and real-DB full-transition/browser tests as applicable.

### FIN-DESIGN-010 — Negative payout disposition is unresolved

- **Domain:** Payout.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** Negative payout paths appear in code/tests as operator-review conditions; there is no approved external negative-payment policy.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** All three production payouts have positive net amounts; no negative payout was observed. This does not select a negative-payout policy.
- **Exact current behavior:** Preparation can represent negative ordinary payout amounts, and REVIEW/Mark Paid have no general negative-net gate. Correction-deduction preparation has its own insufficient-payable check. The authorized downstream disposition of a negative ordinary batch remains unresolved; full real-DB progression has not been proven.
- **Current impact:** Admin/payment interpretation is ambiguous.
- **Automation impact:** BLOCKER.
- **Audit E evidence:** A future worker cannot infer automatic retry, REVIEW, or payment handling from a negative batch amount. No external negative-payment behavior is assumed.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`, payout status transitions); payout tests under `src/`.
- **Production incidence:** UNKNOWN; real-DB progression is not proven.
- **Product decision required?** Yes.
- **External clarification required?** External EFT behavior is UNKNOWN and must not be invented.
- **Minimum future repair boundary:** Approve negative-amount disposition before automation or transition changes.
- **Validation required before CLOSED:** Approved rule plus real-DB negative preparation/transition coverage.

### FIN-DESIGN-011 — IBAN/payment identity is not a proven payout-readiness gate

- **Domain:** Vendor billing/payment identity.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **01B3.5 post-audit owner decisions (implemented and locally validated; inactive):** Admin-managed explicit declared beneficiary, structural/checksum IBAN validation, valid IBAN before local inactive-to-active activation, bank-independent Settlement calculation/Approval, frozen attributable destination before target REVIEW, interruption of ordinary progression on relevant post-REVIEW destination change, and mandatory actual bank transaction reference for new compatible nonzero Mark Paid. Preserve historical/in-flight and cashless contracts. No independent bank verification, automatic sales suspension, automatic EFT or automatic redirection is authorized.
- **External ownership clarification:** The owner completes/verifies Dashboard onboarding and only afterward manually initiates supplier API integration in Product Panel. Disposition: `LOCAL_ACTIVATION_BOUNDARY_VERIFIED_MANUAL_EXTERNAL_RELEASE_CONFIRMED_BY_OWNER`. This is owner-confirmed procedure, not verified Product Panel bank gating or proof that local inactive prevents external sales. Existing stock-rejection integration remains unchanged.
- **Owner follow-up, superseding the former identifier gate:** Mandatory paymentReference is an application-level exact trimmed-text identity for new compatible Mark Paid, with atomic backend/database duplicate protection; historical records remain unchanged. No global banking uniqueness is claimed; no further bank receipt investigation is required. Active Admin may explicitly reconcile an actually executed EFT to the immutable frozen destination with exact amount/currency/reference and reason; uncertain EFT stays blocked.
- **Local implementation/proof:** `settlement-payment.service.ts` keeps whole-Settlement execution-only target amounts, explicit bank declaration, IBAN validation, atomic masked audit, immutable REVIEW destination, no-EFT cancellation/repreparation and attributable sent-EFT reconciliation. PG16/18 tests verify reference contention, capture/update ordering and rollback. `manual-payment-reference.service.ts` coordinates old/new manual owners; a unique compatible reference also exists in the draft schema. Production activation and Finance Workspace integration were not performed.
- **Finding:** IBAN exists in billing profile data, but payout preparation does not establish its completeness as a prerequisite.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** Both vendors have billing profiles and Logo customer-code/customer-ID bindings with e-invoice eligibility, but current IBAN presence is 0/2. Three DRAFT payouts exist. This strengthens the destination-evidence gap; it does **not** establish an IBAN-mandatory rule or prove an EFT was attempted.
- **Exact current behavior:** Audit C confirmed IBAN is outside the frozen settlement billing snapshot used for Logo invoice requests. Audit D found IBAN to be optional, mutable `VendorBillingProfile` data. Payout preparation does not require or snapshot it; PAID payout history and events do not establish which payment destination was actually used. A later profile edit can differ from that historical destination. Payment Preparation does not show IBAN.
- **Current impact:** “Payment ready” cannot be inferred solely from payout creation, and historical payout records do not prove the EFT destination.
- **Automation impact:** Future payment-ready definition needs an approved identity/completeness rule.
- **Evidence / relevant code locations:** `backend/prisma/schema.prisma` (vendor billing/payment fields); `backend/src/modules/finance/settlement-billing-snapshot.service.ts` (snapshot omits IBAN); `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`); `src/pages/VendorProfilePage.tsx` (billing profile).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Banking/readiness and frozen-destination sent-EFT reconciliation are approved. Equivalent effective IBAN/beneficiary does not manufacture a mismatch from unrelated profile edits. No new owner banking decision is required for the implemented scope. Unknown EFT does not authorize replay.
- **External clarification required?** No further bank investigation is required under the owner-approved application-reference rule. Product Panel source is not required for this local banking scope. Unverified external commerce implementation remains UNKNOWN.
- **Minimum future repair boundary:** Define readiness separately from payout DRAFT and identify authoritative payment identity.
- **Validation required before CLOSED:** Approved policy and backend/UI readiness tests; no real EFT test implied.

### FIN-DESIGN-012 — Logo UNKNOWN state lacks a reachable Admin resolution workflow

- **Domain:** Logo reconciliation and operations.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** `UNKNOWN` blocks create retry and settlement cancellation. Record-service helpers can resolve `UNKNOWN` as created or failed, but Audit C found no production Admin route/UI invoking them.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** No UNKNOWN or FAILED invoice record exists among the five production Logo rows. The missing resolution workflow remains OPEN.
- **Exact current behavior:** An `UNKNOWN` invoice record may remain operationally stranded; provider existence or non-existence is not inferred.
- **Current impact:** Admin cannot complete a proven resolution through the current invoice workspace.
- **Automation impact:** BLOCKER for automated Logo workflow and exception recovery.
- **Audit E evidence:** UNKNOWN blocks create retry and has no complete reachable operator-resolution workflow; autonomous recovery after an ambiguous provider send is therefore unavailable.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-commission-invoice-record.service.ts` (`resolveUnknownAsCreated`, `resolveUnknownAsFailed`); `backend/src/modules/finance/settlement-logo-commission-invoice-create.service.ts` (`UNKNOWN` retry block); `backend/src/modules/finance/finance.routes.ts` and `src/pages/AdminSettlementApprovalsPage.tsx` (no resolution action); `backend/src/modules/finance/settlement-approval.service.ts` (cancellation block).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Operational disposition and evidence standard remain unresolved.
- **External clarification required?** Yes: provider lookup and issuance semantics are needed to define resolution evidence.
- **Minimum future repair boundary:** Explicit authorized reconciliation workflow with durable evidence and safe state transition.
- **Validation required before CLOSED:** Provider contract evidence; Admin authorization, state-transition, retry, and cancellation-path tests, including relevant integration verification.

### FIN-DESIGN-013 — Provider monetary and issuance evidence is informational rather than authoritative

- **Domain:** Logo reconciliation and payment readiness.
- **Classification:** DESIGN_GAP.
- **Status:** BLOCKED_BY_EXTERNAL_INFO.
- **Finding:** Provider invoice identity, total, currency, and document metadata may be synced, but current finance progression does not require provider monetary equality or a proven legally issued provider state. A near-equal provider total is a candidate signal, not a mandatory acceptance gate.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE / BLOCKED_BY_EXTERNAL_INFO:** Five CREATED invoices, all older than 30 days and linked to APPROVED settlements, have provider invoice ID and UUID, but none has stored provider total/currency, ETTN, provider sync time, GIB/document status, or fetched document evidence; four have invoice number and reconciliation metadata/time. This does not invalidate the invoices or establish legal issuance criteria. One invoice-linked settlement participates in a DRAFT payout; none is linked to REVIEW/PAID.
- **Exact current behavior:** Payout DRAFT, REVIEW, and PAID remain independent of Logo invoice completion; REVIEW and Mark Paid do not gate on per-settlement Logo state. A pooled payout can therefore progress while member settlements have unresolved or mixed invoice states. That independence is not classified as a bug before an invoice-gating policy is approved.
- **Current impact:** Current data cannot by itself substantiate an invoice-backed `PAYMENT READY` claim.
- **Automation impact:** BLOCKER for claiming invoice-backed payment readiness.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-logo-outgoing-invoice-sync-preview.service.ts` (provider matching, metadata, near-total signal); `backend/src/modules/finance/finance.service.ts` (payout transitions); `src/pages/AdminPaymentPreparationPage.tsx`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: whether/when invoice evidence gates payout progression.
- **External clarification required?** Yes: Logo issuance/status and monetary field contracts; accounting/tax confirmation is also required.
- **Minimum future repair boundary:** Define required provider evidence and approved monetary tolerance before implementing a payout gate or payment-ready claim.
- **Validation required before CLOSED:** Provider and accounting contracts, approved product gate, mismatch/issuance tests, and pooled-payout integration/UI verification.

### FIN-DESIGN-014 — Payout REVIEW has no durable reviewer identity or review timestamp

- **Domain:** Payout human review gate.
- **Classification:** DESIGN_GAP.
- **Status:** OPEN.
- **Finding:** DRAFT → REVIEW performs local revalidation and a status change, but `PayoutBatch` does not persist `reviewedBy` or `reviewedAt`; no dedicated durable REVIEW event was established.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** No production payout is in REVIEW or PAID; all three are DRAFT and older than 30 days. Reviewer evidence remains an OPEN design gap, not a currently observed REVIEW-row incident.
- **Exact current behavior:** The creating and paying Admin can be persisted, but the reviewing Admin and exact review time are not. `updatedAt` is mutable and is not an authoritative review event.
- **Current impact:** The system cannot later prove who performed the human review gate or exactly when.
- **Automation impact:** BLOCKER if REVIEW remains a meaningful future human control boundary.
- **Audit E evidence:** REVIEW is currently an Admin-triggered operational boundary. Calling the same transition from a worker would materially alter its meaning while still leaving no durable reviewer/time evidence; no automatic REVIEW rule is approved.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`markPayoutBatchReview`); `backend/prisma/schema.prisma` (`PayoutBatch`); `backend/src/modules/finance/finance.routes.ts` (Admin route).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: REVIEW's intended future semantic role remains unresolved.
- **External clarification required?** No for local reviewer evidence; external EFT state remains a separate question.
- **Minimum future repair boundary:** After REVIEW semantics are approved, give any retained human review boundary durable actor/time evidence.
- **Validation required before CLOSED:** Approved REVIEW contract, focused actor/time and transition tests, relevant real-DB validation, and UI/audit verification.

## UI and API consistency findings

### FIN-UI-001 — Scheduled READY is not authoritative

- **Domain:** Scheduled settlement UI.
- **Classification:** BACKEND_UI_MISMATCH.
- **Status:** OPEN.
- **Finding:** Scheduled UI can show READY despite cancelled-cycle uniqueness, premature refunded-SALE inclusion, or later approval rejection.
- **Exact current behavior:** READY is preview-level, not durable creation/approval authority.
- **Current impact:** Admin may act on a misleading readiness label.
- **Automation impact:** BLOCKER if automation treats READY as final.
- **Evidence / relevant code locations:** `src/pages/AdminScheduledSettlementsPage.tsx`; `backend/src/modules/finance/settlement-schedule.service.ts`; `backend/src/modules/finance/settlement-approval.service.ts`; FIN-BUG-001/002.
- **Production incidence:** UNKNOWN.
- **Product decision required?** For cancelled-cycle semantics, yes; otherwise align UI with proven stage.
- **External clarification required?** No.
- **Minimum future repair boundary:** Make readiness stage/known blockers explicit after underlying predicates are resolved.
- **Validation required before CLOSED:** UI/API/backend paired tests and real-DB cancelled-cycle proof.

### FIN-UI-002 — APPROVED scheduled settlement can display “In Review”

- **Domain:** Scheduled settlement UI.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** DRAFT and APPROVED states map to the same “In Review” wording.
- **Exact current behavior:** Admin cannot infer approval authority from the displayed status.
- **Current impact:** Settlement state is obscured.
- **Automation impact:** Payment-ready triage may misclassify approvals.
- **Evidence / relevant code locations:** `src/pages/AdminScheduledSettlementsPage.tsx` (status mapping).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new finance rule.
- **External clarification required?** No.
- **Minimum future repair boundary:** Distinguish DRAFT and APPROVED labels without changing authority.
- **Validation required before CLOSED:** Focused status rendering tests for both states.

### FIN-UI-003 — Settlement Refund tab can miss detail-level refund issues

- **Domain:** Settlement approval UI.
- **Classification:** BACKEND_UI_MISMATCH.
- **Status:** OPEN.
- **Finding:** Queue-tab summary issue filtering does not emit the same Refund issue represented in detail logic.
- **Exact current behavior:** Refund-affected rows may be absent from the expected Refund tab.
- **Current impact:** Admin may miss a relevant exception.
- **Automation impact:** Exception queues are not reliable as complete classification.
- **Evidence / relevant code locations:** `src/pages/AdminSettlementApprovalsPage.tsx` (tab filters, summary issues, detail issues); settlement approvals API types.
- **Production incidence:** UNKNOWN.
- **Product decision required?** No identified new rule.
- **External clarification required?** No.
- **Minimum future repair boundary:** Align summary/tab and detail issue classification.
- **Validation required before CLOSED:** Refund-affected fixture asserting queue tab and detail consistency.

### FIN-UI-004 — “Payment Period” is not a real source/payment period

- **Domain:** Payment preparation UI.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** Existing batch “Payment Period” can derive from batch creation month, while backend payout has no period/cycle input and may pool settlements.
- **Exact current behavior:** The period key comes from the payout batch creation month, not its source dates. The batch may pool multiple settlement/cycle periods, while the screen shows a source count rather than complete per-settlement lineage. Audit C also found no payout-wide presentation of Logo readiness.
- **Current impact:** Admin may misunderstand which sales/cycles are included and cannot infer invoice readiness for every included settlement from Payment Preparation.
- **Automation impact:** Payment-ready explanations lack reliable period identity.
- **Evidence / relevant code locations:** `src/pages/AdminPaymentPreparationPage.tsx` (`getPaymentPeriodKey`, “Payment Period”, no pooled Logo invoice view); `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`); `backend/prisma/schema.prisma` (`SettlementCommissionInvoice`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes if a true period must be represented.
- **External clarification required?** No.
- **Minimum future repair boundary:** Label the actual date meaning or implement only an approved period contract.
- **Validation required before CLOSED:** Multi-settlement payout UI/backend coverage and approved wording/period rule.

### FIN-UI-005 — Settlement weekday appears in payment-date context

- **Domain:** Finance overview UI.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** With no payout, finance overview uses profile `weeklySettlementDay` as a payment-date-style fallback.
- **Exact current behavior:** That field controls settlement DRAFT schedule, not EFT date.
- **Current impact:** UI implies an undefined payment cadence.
- **Automation impact:** Cannot be treated as payment-ready schedule.
- **Evidence / relevant code locations:** `src/pages/FinancePage.tsx` (weekday fallback); `backend/src/modules/finance/settlement-schedule.service.ts`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes if future payment timing is to be shown.
- **External clarification required?** No.
- **Minimum future repair boundary:** Separate settlement schedule copy from actual payment timing.
- **Validation required before CLOSED:** No-payout UI test against backend cadence semantics.

### FIN-UI-006 — “Refund adjustment pending” may describe non-refund debt

- **Domain:** Payment waiting UI.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** Outstanding debt/debt offset can be labeled refund adjustment even when VendorBalance debt has Financial Correction or another supported provenance.
- **Exact current behavior:** Wording can overstate refund origin. The payment screen also presents batch-frozen debt offset/remaining-debt values without clearly distinguishing them from the current vendor balance after later debt arrives.
- **Current impact:** Admin may misdiagnose payment reduction or read a frozen batch offset as the vendor's current balance.
- **Automation impact:** Exception reason needs provenance before unattended routing.
- **Evidence / relevant code locations:** `src/pages/AdminPaymentPreparationPage.tsx` and `src/pages/AdminScheduledSettlementsPage.tsx` (copy); `backend/src/modules/finance/finance.service.ts` (debt offset); VendorBalance source records.
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new monetary rule.
- **External clarification required?** No.
- **Minimum future repair boundary:** Use source-accurate debt/adjustment terminology and distinguish batch-frozen amounts from any separately proven current balance.
- **Validation required before CLOSED:** UI tests for refund-origin and correction-origin debt, including new debt after a DRAFT.

### FIN-UI-007 — Period labels imply bounded coverage although selection is cumulative

- **Domain:** Settlement period UI.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** Scheduled `periodStart` is null and older unpaid sources can enter, but “Settlement Period”/“Through” can read as bounded coverage.
- **Exact current behavior:** Display does not establish a closed start-to-end source period.
- **Current impact:** Admin may misunderstand included history.
- **Automation impact:** Period-based reporting claims need product contract.
- **Evidence / relevant code locations:** `src/pages/AdminSettlementApprovalsPage.tsx` (period label); `backend/src/modules/finance/settlement-schedule.service.ts`; `backend/src/modules/finance/settlement-approval.service.ts`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes if bounded periods are desired.
- **External clarification required?** No.
- **Minimum future repair boundary:** Clarify cumulative meaning or adopt an approved closed-period model.
- **Validation required before CLOSED:** UI test with older source included and approved period semantics.

### FIN-UI-008 — Finance-policy helper overstates “future ledger rows only”

- **Domain:** Vendor finance-profile UI.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** Some policy values are snapshotted on SALE rows, but frequency, weekday, and automation flags affect future schedule evaluation immediately.
- **Exact current behavior:** Blanket “future ledger rows only” copy is false for every field taken together.
- **Current impact:** Admin may misunderstand when policy edits take effect.
- **Automation impact:** Schedule expectations can be wrong after profile edits.
- **Evidence / relevant code locations:** `src/pages/VendorProfilePage.tsx` (helper/success copy); `backend/src/modules/finance/settlement-schedule.service.ts` (current profile read); `backend/src/modules/finance/finance.service.ts` (SALE snapshots).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new rule for accurately describing existing behavior.
- **External clarification required?** No.
- **Minimum future repair boundary:** Explain field-specific timing without altering history.
- **Validation required before CLOSED:** Profile UI copy test against schedule/snapshot behavior.

### FIN-UI-009 — Inactive finance-profile state is not safely represented/editable

- **Domain:** Vendor finance-profile UI/API.
- **Classification:** BACKEND_UI_MISMATCH.
- **Status:** FIXED_NOT_VERIFIED.
- **Finding:** Before the fix, policy activity could be displayed, but the Admin used an active-only GET while the edit payload had no explicit `active` field.
- **Pre-fix behavior:** This contributed to FIN-BUG-006 reactivation risk.
- **Current impact:** Admin cannot reliably preserve or intentionally edit inactive state in this flow.
- **Automation impact:** CRITICAL when `active` controls scheduling.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`getVendorFinancialProfile`, upsert); `src/pages/VendorProfilePage.tsx` (form/payload).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new activity rule identified.
- **External clarification required?** No.
- **Minimum future repair boundary:** Resolve FIN-BUG-006 and represent activity honestly in GET/edit flow.
- **Validation required before CLOSED:** Inactive-profile API/UI/real-DB regression.
- **Implementation evidence:** Admin profile reads now use the existing Admin GET and display the persisted inactive policy; ordinary form submissions still omit `active` and the server preserves it. Focused UI/route tests and the isolated PostgreSQL regression passed. Vendor-facing read behavior is unchanged. Production runtime verification remains pending.
- **Deployment/runtime verification:** Implementation commit `f6d3e450e0f156ed299382c827ceb6a1611b47ed` is deployed to production; the deployed Git SHA was directly verified. Production read-only discovery found 2 active profiles and 0 inactive profiles, so no safe naturally occurring FIN-UI-009 runtime case was available. No production profile was deactivated or created, and no production mutation occurred. Local focused/PostgreSQL/full-suite evidence remains the implementation proof; runtime closure remains pending until a safe naturally occurring inactive profile exists.

### FIN-UI-010 — Current profile delay may not be candidate source delay

- **Domain:** Scheduled settlement UI.
- **Classification:** MISSING_UI_EVIDENCE.
- **Status:** OPEN.
- **Finding:** Scheduled UI displays current vendor delay while historical SALE rows can retain individual delay snapshots.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** Both current profiles have delay zero. Among 155 SALE ledgers, frozen delay is zero on 59, 18 on 8, and 21 on 88; 96/155 differ from the current profile. Historical SALE delay authority must not be reinterpreted from mutable current settings.
- **Exact current behavior:** Displayed profile value is not proof all candidates use it.
- **Current impact:** Admin may assume a uniform delay that is not used for every row.
- **Automation impact:** Eligibility explanation needs source-specific evidence.
- **Evidence / relevant code locations:** `src/pages/AdminScheduledSettlementsPage.tsx` (schedule delay); `backend/src/modules/finance/settlement-approval.service.ts` (SALE eligibility); `backend/prisma/schema.prisma` (`settlementDelayDaysSnapshot`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new delay rule merely to show evidence accurately.
- **External clarification required?** No.
- **Minimum future repair boundary:** Distinguish current policy from per-source historical delay.
- **Validation required before CLOSED:** Mixed-snapshot candidate fixture and UI/API consistency test.

### FIN-UI-011 — UTC schedule date may display as another local day

- **Domain:** Scheduled settlement date presentation.
- **Classification:** MISLEADING_UI / PRESENTATION_MISMATCH.
- **Status:** OPEN.
- **Finding:** Schedule identity and period end are UTC; browser-local formatting can render a different calendar date around UTC midnight.
- **Exact current behavior:** Display can diverge from the UTC run-date identity in some timezones.
- **Current impact:** Admin may misidentify a cycle.
- **Automation impact:** Calendar/cutoff communication needs an authoritative timezone decision.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (UTC run date); `src/pages/AdminScheduledSettlementsPage.tsx` and shared date formatting.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: authoritative business timezone is unresolved.
- **External clarification required?** No.
- **Minimum future repair boundary:** Approve business calendar and align date labels/formatting to it.
- **Validation required before CLOSED:** Cross-timezone boundary display tests under approved rule.

### FIN-UI-012 — Logo CREATED/Completed presentation can overstate proven invoice completion

- **Domain:** Admin settlement and Logo UI.
- **Classification:** MISSING_UI_EVIDENCE / MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** A 2xx JSON create response can produce local `CREATED` without an extracted provider identifier, and subsequent provider-list reconciliation can still fail. The UI can show successful/green Logo creation messaging. Readiness preview can also mark “Logo Ready” as completed before provider issuance is established.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** All five production Logo rows are locally CREATED with provider invoice ID and UUID, while stored provider monetary, status, and document evidence is incomplete as detailed in FIN-DESIGN-013. Missing fields alone do not establish invalidity or legal issuance status.
- **Exact current behavior:** Local readiness, accepted create response, identified provider invoice, reconciled invoice, and legally issued invoice are not presented as proven equivalent states; legal issuance evidence remains UNKNOWN.
- **Current impact:** Admin may interpret local success/readiness as stronger invoice evidence than currently established.
- **Automation impact:** Payment-ready UI cannot use these labels as issuance authority.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-logo-commission-invoice-create.service.ts` (2xx to `CREATED`, post-create reconciliation); `src/pages/AdminSettlementApprovalsPage.tsx` (success/green messaging and “Logo Ready” workflow status).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes for the future invoice-completion threshold; accurate stage wording alone adds no monetary rule.
- **External clarification required?** Yes: Logo create response and legal issuance semantics.
- **Minimum future repair boundary:** Once the provider contract is known, distinguish readiness, request persisted, create response accepted, provider invoice identified, reconciled/matched, and legally issued where such evidence exists. No new DB state is specified here.
- **Validation required before CLOSED:** Provider contract evidence and focused UI/API tests for missing IDs, failed reconciliation, and each approved completion label.

### FIN-UI-013 — Payment timeline presents non-authoritative event history

- **Domain:** Payment Preparation and payout timeline.
- **Classification:** MISLEADING_UI.
- **Status:** OPEN.
- **Finding:** The timeline uses mutable `updatedAt` as “Review started” and can show an “Approved” milestone for PAID even though the normal payout lifecycle has no payout APPROVED transition.
- **Exact current behavior:** A later status update can change the displayed review time; the “Approved” date is also derived from `updatedAt`, not a persisted payout approval event.
- **Current impact:** Admin may interpret derived timestamps and unsupported milestones as durable payment history.
- **Automation impact:** Blocks reliable operator/audit presentation for a future payment-ready flow.
- **Evidence / relevant code locations:** `src/pages/AdminPaymentPreparationPage.tsx` (timeline); `backend/src/modules/finance/finance.service.ts` (`markPayoutBatchReview`, `markPayoutBatchPaid`); `backend/prisma/schema.prisma` (`PayoutBatch`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** REVIEW's future meaning remains open; accurate labeling of current evidence requires no new money rule.
- **External clarification required?** No.
- **Minimum future repair boundary:** Render only persisted/authoritative payout events or explicitly label derived presentation values; replacement design is not chosen here.
- **Validation required before CLOSED:** Focused timeline tests for DRAFT, REVIEW, and PAID against durable event/time authority.

### FIN-UI-014 — Payment Preparation lacks a complete pooled-payout payment dossier

- **Domain:** Payment Preparation and Admin payment review.
- **Classification:** MISSING_UI_EVIDENCE.
- **Status:** OPEN.
- **Finding:** For a vendor-wide pooled payout, Payment Preparation shows aggregate amount and source count but does not consolidate all relevant settlement IDs, scheduled/manual origin, cycle identity, source-date coverage, per-settlement Logo state and identity, current versus batch-frozen debt, payment destination/IBAN, and blocker evidence.
- **Audit F production evidence — CONFIRMED_PRODUCTION_EXPOSURE:** One current DRAFT payout derives from two settlements. Its historical lines lack direct settlement-line IDs but have unambiguous ledger-derived lineage, which a future dossier or migration must account for without silently changing payout history.
- **Exact current behavior:** Some information exists elsewhere or in backend line references, but this payment surface does not present one complete payment dossier.
- **Current impact:** Admin cannot substantiate a future “READY FOR PAYMENT” claim from this screen alone.
- **Automation impact:** BLOCKER for a marketplace-style payment-ready queue.
- **Evidence / relevant code locations:** `src/pages/AdminPaymentPreparationPage.tsx` (Payment Impact and Related Records); `backend/src/modules/finance/finance.service.ts` (`mapPayoutBatch`, `preparePayoutBatch`); `backend/prisma/schema.prisma` (`PayoutBatchLine`, `VendorBillingProfile`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes for the eventual payment-ready evidence threshold and grouping; no final UI is prescribed.
- **External clarification required?** Yes where Logo issuance or bank destination evidence is required by the eventual policy.
- **Minimum future repair boundary:** Define the approved payment-ready evidence contract, then expose its provenance coherently without changing historical finance authority.
- **Validation required before CLOSED:** Approved contract and pooled-payout backend/UI/browser evidence across mixed settlement and invoice states.

### FIN-UI-015 — Duplicate finance job request can misrepresent FAILED/PROCESSING as already processed

- **Domain:** Settlement schedule job and Admin API.
- **Classification:** BACKEND_UI_MISMATCH.
- **Status:** OPEN.
- **Finding:** `SettlementScheduleJobRun.runDate` is unique. A duplicate-date request can return `ok: true` and vendor state `ALREADY_PROCESSED` without distinguishing an existing COMPLETED, FAILED, or PROCESSING run.
- **Audit F production evidence — NO_CURRENT_INSTANCE_FOUND:** No schedule-job run row exists, so no production FAILED/PROCESSING collision was available to inspect. The code/API mismatch remains OPEN.
- **Exact current behavior:** The collision path reads the existing run status but builds vendor results from a fresh dry-run, marking them `ALREADY_PROCESSED` rather than returning authoritative persisted vendor outcomes.
- **Current impact:** An operator or client may interpret unfinished, failed, or stale work as completed.
- **Automation impact:** BLOCKER for truthful unattended recovery and operator status.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule-job.service.ts` (`runSettlementScheduleAutoDraftJob`, `buildVendorResults`); `backend/prisma/schema.prisma` (`SettlementScheduleJobRun.runDate @unique`).
- **Production incidence:** UNKNOWN. **Predates proposed automation?** Yes.
- **Product decision required?** Yes for failed/stale-run recovery semantics; accurate status reporting does not select them.
- **External clarification required?** No.
- **Minimum future repair boundary:** Report authoritative persisted run status and vendor outcome instead of collapsing every run-date collision into successful already-processed behavior. Do not choose retry or takeover semantics here.
- **Validation required before CLOSED:** Real PostgreSQL duplicate-run tests for COMPLETED, FAILED, and PROCESSING; approved stale-run recovery behavior; API/UI status verification.

### FIN-UI-016 — Canonical Settlement Readiness Queue — deferred enhancement evaluation

- **Domain:** Admin Settlement Approvals queue.
- **Classification:** MISSING_UI_EVIDENCE.
- **Status:** OPEN — proposed enhancement deferred for future evaluation; not a confirmed financial-authority failure or release blocker.
- **Current limitation:** Queue workflow groups use settlement summary fields. Canonical backend approval readiness is fetched only for a selected DRAFT, so the full queue cannot claim authoritative per-row financial readiness. Step 4A UI-01 clarifies the summary-based labels without changing queue membership or approval authority.
- **Potential improvement (Option 2, not approved):** Evaluate a vendor-scoped queue classification based on the existing canonical readiness service. Potential areas are the backend settlement list service, Admin Finance API, frontend API client, Settlement Approvals UI, and focused PostgreSQL/UI tests. Do not implement uncontrolled per-row reads or infer approval authorization from a read-only result.
- **Related limitation:** The current list returns the latest 20 settlement records per vendor. Determine from actual FIN-AUTO-001 and Step 4B Finance Review needs whether older unresolved DRAFTs require server-side filtering or pagination; pagination is not assumed to be part of Option 2.
- **Current decision:** Summary-label clarification (Option 1) is approved. Option 2 implementation is not approved; reassess necessity and impact later without an assumed date.
- **Evidence / relevant code locations:** Step 4A UI-01 audit; `src/pages/AdminSettlementApprovalsPage.tsx` (`getSettlementReviewIssues`, selected-DRAFT readiness effect); `backend/src/modules/finance/settlement-approval.service.ts` (`listSettlementApprovalsForVendor`, `assessSettlementApprovalReadiness`).
- **Validation required before CLOSED:** Decide whether an authoritative queue is operationally needed; if approved, verify vendor isolation, bounded loading, accurate BLOCKED/UNKNOWN display and Admin action separation with PostgreSQL and UI tests.

## Test-quality gaps

Each entry describes absent or insufficiently proven coverage at this baseline, not a new business requirement.

### FIN-TEST-001 — Cancelled-cycle test misses PostgreSQL uniqueness
- **Domain:** Scheduled settlement tests. **Classification:** TEST_COVERAGE_GAP. **Status:** CLOSED.
- **Finding / exact current behavior:** The initial mocked cancelled-cycle expectations did not execute the unconditional `scheduledCycleKey` unique constraint. Isolated PostgreSQL tests now prove the cancelled original retains its key, ordinary scheduled creation skips it, a direct same-key insert conflicts, controlled replacement has a separate identity, and concurrent replacement requests cannot create two replacements.
- **Current impact:** The specific missing real-DB coverage is repaired. **Automation impact:** This test closure does not authorize unattended retry or job recovery.
- **Evidence / relevant code locations:** `backend/prisma/schema.prisma` (`scheduledCycleKey @unique`); `src/fin-bug-002-cancelled-cycle.postgres.test.ts` (cancelled-cycle, linked-replacement and concurrent Admin HTTP cases); `.github/workflows/ci.yml` (isolated PostgreSQL 16 suite); successful mandatory CI #1409.
- **Production incidence:** UNKNOWN. **Product decision required?** No for this test gap; general retry policy remains separate. **External clarification required?** No.
- **Validation supporting CLOSED:** PostgreSQL cancelled-key/replacement/concurrency results match the approved controlled-replacement semantics and ran in mandatory CI #1409.

### FIN-TEST-002 — No paired refunded-SALE preview/DRAFT/approval delay test
- **Domain:** Settlement eligibility tests. **Classification:** TEST_COVERAGE_GAP. **Status:** FIXED_NOT_VERIFIED — deterministic focused and isolated PostgreSQL coverage passes; production runtime verification remains outstanding.
- **Finding / exact current behavior:** Paired coverage proves refund-aware SALE behavior before, exactly at, and after the frozen cutoff across manual preview/DRAFT, scheduled preview/DRAFT, approval revalidation, and finance `payoutReady`. Approval rejection and success use a fixed test clock and preserve the same frozen ledger authority. Both snapshot directions are covered: a longer frozen delay overrides a shorter current profile, and a shorter frozen delay overrides a longer current profile. A reachable `PARTIALLY_APPLIED` adjustment is created through the real DRAFT application path before proving that an immature SALE cannot fund its remainder.
- **Current impact:** The FIN-BUG-001 predicate mismatch now has deterministic lower-level and PostgreSQL-real regression protection without wall-clock dependence or post-creation mutation of `settlementDelayDaysSnapshot`. **Automation impact:** The known local eligibility regression gap is repaired but not CLOSED pending runtime evidence.
- **Evidence / relevant code locations:** `src/settlement-approval.test.ts`; `src/finance-persisted-calculation.test.ts`; `src/settlement-schedule.test.ts`; `src/fin-bug-001-settlement-delay-parity.postgres.test.ts`; `.github/workflows/ci.yml` (guarded PostgreSQL 16 suite execution). Focused FIN-BUG-001 tests passed 97/97; the wider relevant settlement/refund set passed 141/141; the canonical fresh-bootstrap PostgreSQL 16 suite passed 8/8; and the full suite passed 3,468 with 152 skipped. Backend typecheck/build and frontend build also passed. No production finance service, eligibility rule, monetary formula, refund/refund-adjustment arithmetic, payout calculation, delivery authority, Prisma schema, migration, backfill, or production data changed.
- **Production incidence:** UNKNOWN. **Product decision required?** No new rule. **External clarification required?** No.
- **Minimum future repair boundary:** Implemented without changing product rules, monetary formulas, schema, or historical data.
- **Validation required before CLOSED:** Safe production deployment and naturally occurring case-specific runtime verification.

### FIN-TEST-003 — No delivered-refresh cutoff stability regression
- **Domain:** Delivery eligibility tests. **Classification:** TEST_COVERAGE_GAP. **Status:** CLOSED — the provider-intake-to-finance regression passed on isolated PostgreSQL; FIN-BUG-003 remains CLOSED.
- **Finding / exact current behavior:** Phase 4 evaluator and isolated PostgreSQL tests already protected the SALE cutoff against later operational status/timestamp changes. The integrated regression now persists a SALE with a positive frozen delay, creates the immutable observation through the real Sopyo push-identity poller and canonical recorder using a mocked provider response, and proves settlement-preview exclusion before delivery and one millisecond before the cutoff, then inclusion at the exact cutoff. A repeated poll retains the original `firstObservedDeliveredAt`; a later mutable `Fulfillment.shipmentUpdatedAt` change does not move preview eligibility.
- **Current impact:** The formerly missing automated provider-intake-plus-finance-eligibility link is covered. Natural production E2E for FIN-BUG-003 was separately verified with a read-only settlement preview; this local test is not a production mutation or a new automation approval. **Automation impact:** No new settlement/payout automation rule is established.
- **Evidence / relevant code locations:** `src/sopyo-delivery-poll.postgres.test.ts` (integrated real-PostgreSQL regression, 22/22 suite passed); `src/fin-bug-003-settlement-delay.test.ts`; `src/fin-bug-001-settlement-delay-parity.postgres.test.ts`; `backend/src/modules/finance/settlement-delay-eligibility.service.ts`. The focused evaluator, Sopyo client, and settlement-preview suites passed 92/92. No production application code, finance logic, schema, or migration changed.
- **Production incidence:** Historical incidence of the former delivery-clock defect remains UNKNOWN; the natural positive FIN-BUG-003 runtime path is verified separately. **Product decision required?** The status-only observed clock is approved for v1. **External clarification required?** Not for this approved fallback.
- **Minimum future repair boundary:** Completed as one test-only provider-intake plus finance-preview regression; no business-rule change.
- **Validation required before CLOSED:** Completed with real isolated PostgreSQL provider-poll/observation/SALE/preview proof, positive frozen-delay before/exact-cutoff assertions, replay/operational-refresh stability, and focused companion suites.

### FIN-TEST-004 — No proven multi-return hold fixture
- **Domain:** Return/settlement tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** No proven fixture combines a refunded return and an approved unrefunded return on one allocation.
- **Current impact:** FIN-RISK-001 remains unproven. **Automation impact:** Potential hold gap.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts`; return/refund schema and tests.
- **Production incidence:** UNKNOWN. **Product decision required?** UNKNOWN pending reachability proof. **External clarification required?** UNKNOWN.
- **Minimum future repair boundary:** Establish valid schema/runtime fixture before behavioral assertion.
- **Validation required before CLOSED:** Reachability proof and focused hold regression.

### FIN-TEST-005 — No selected-order/alert diagnostic consistency test
- **Domain:** Preview diagnostic tests. **Classification:** TEST_COVERAGE_GAP. **Status:** FIXED_NOT_VERIFIED — focused regression exists and passed locally; deployed parent-defect verification remains outstanding.
- **Finding / exact current behavior:** `src/settlement-approval.test.ts` now pairs a blocking allocation alert with final preview lines and selected-order diagnostics, including unaffected and same-order sibling rows; a DRAFT regression checks unchanged membership and money.
- **Current impact:** This local test gap is covered; FIN-BUG-004 remains pending deployed runtime verification. **Automation impact:** No automation is authorized by this test.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts` (diagnostic/filter); `src/settlement-approval.test.ts` (focused regression).
- **Reported deployment/runtime evidence:** Implementation commit `9d8d778053c00a35af1e7251d0b65566e434e13d` was directly verified as deployed. The supplied read-only production inspection found one resolved integrity alert and zero active/unresolved cases, so FIN-TEST-005 remains local regression proof; no live FIN-BUG-004 alert-filtering case was exercised or synthesized.
- **Production incidence:** UNKNOWN. **Product decision required?** No. **External clarification required?** No.
- **Minimum future repair boundary:** Completed in focused local tests without a monetary-predicate change.
- **Validation required before CLOSED:** Focused diagnostic/final-line and DRAFT membership tests passed; parent case-specific runtime verification remains outstanding until a safe naturally occurring alert case can be observed read-only.

### FIN-TEST-006 — Refund-tab classification not proven against detail issues
- **Domain:** Admin settlement UI tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** No proven Refund-tab test matches detail-level refund issue classification.
- **Current impact:** FIN-UI-003 can hide rows. **Automation impact:** Exception queue confidence gap.
- **Evidence / relevant code locations:** `src/pages/AdminSettlementApprovalsPage.tsx` and its tests.
- **Production incidence:** UNKNOWN. **Product decision required?** No. **External clarification required?** No.
- **Minimum future repair boundary:** Use one refund-affected fixture for both summary tab and detail.
- **Validation required before CLOSED:** UI test proves matching classification.

### FIN-TEST-007 — No ISO week-53 biweekly rollover test
- **Domain:** Schedule calendar tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** Current parity implementation lacks a dedicated ISO week-53/year rollover expectation.
- **Current impact:** 21-day gap may surprise operators. **Automation impact:** Cadence promise cannot rely on untested boundary.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-schedule.service.ts` (biweekly due calculation); schedule tests.
- **Production incidence:** UNKNOWN. **Product decision required?** Yes, FIN-DESIGN-001. **External clarification required?** No.
- **Minimum future repair boundary:** Add rollover test only against approved cadence contract.
- **Validation required before CLOSED:** ISO week-53 and year-transition assertions.

### FIN-TEST-008 — No real-DB manual/scheduled overlap test
- **Domain:** Settlement grouping tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** No proven PostgreSQL fixture tests manual consumption followed by scheduled selection and source-lock/race behavior.
- **Current impact:** Cycle-splitting behavior lacks durable proof. **Automation impact:** Cycle ownership uncertainty.
- **Evidence / relevant code locations:** `backend/src/modules/finance/settlement-approval.service.ts`; `backend/src/modules/finance/settlement-schedule.service.ts`; settlement PG tests.
- **Production incidence:** UNKNOWN. **Product decision required?** Yes if cycle completeness desired. **External clarification required?** No.
- **Minimum future repair boundary:** Add overlap/race fixture after grouping policy is clear.
- **Validation required before CLOSED:** Real PostgreSQL source-claim and resulting cycle behavior.
- **Audit E evidence:** Manual and scheduled DRAFT creation share a vendor row lock and Serializable creation transaction, but the preview-to-write interval and cycle result after manual consumption remain unproven in a real DB race.

### FIN-TEST-009 — No real-DB multiple-cycle-to-pooled-payout test
- **Domain:** Payout grouping tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** No proven real-DB test builds multiple scheduled/manual approvals then one pooled payout with a complete payment-review dossier or source-period lineage.
- **Audit F production evidence:** One production DRAFT payout pools two settlements, confirming actual pooling but not replacing the missing controlled real-DB regression or UI dossier test.
- **Current impact:** Current vendor-wide grouping lacks integrated proof. **Automation impact:** Payment-period claims remain unvalidated.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (`preparePayoutBatch`); payout tests under `src/`.
- **Production incidence:** UNKNOWN. **Product decision required?** Yes, FIN-DESIGN-004. **External clarification required?** No.
- **Minimum future repair boundary:** Add integrated fixture without choosing future grouping semantics by assumption.
- **Validation required before CLOSED:** Real-DB pooled mixed-cycle sources and UI payment-dossier/source-reference verification under approved contract.
- **Audit E evidence:** Vendor-locked payout preparation protects local candidate selection but has no logical payment-run idempotency key; the proposed fixture should distinguish economic source non-duplication from replaying the same preparation request.

### FIN-TEST-010 — No real-DB debt-after-DRAFT progression proof
- **Domain:** Debt/payout timing tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** No complete real-DB proof for new debt arriving between payout DRAFT and REVIEW/PAID, while the batch's frozen offset remains unchanged and transition revalidation checks attached sources rather than fresh vendor-wide debt.
- **Current impact:** Staleness/revalidation behavior is not fully established at transition boundary. **Automation impact:** Payment-ready blocker.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (debt offset, payout transitions); vendor-balance tests.
- **Production incidence:** UNKNOWN. **Product decision required?** Yes, FIN-DESIGN-007. **External clarification required?** External EFT state UNKNOWN.
- **Minimum future repair boundary:** Test transition with intervening debt under approved cutoff policy.
- **Validation required before CLOSED:** Real-DB DRAFT→REVIEW→PAID behavior and stale-money disposition.

### FIN-TEST-011 — No complete real-DB zero/negative payout progression contract test
- **Domain:** Payout amount disposition tests. **Classification:** TEST_COVERAGE_GAP. **Status:** OPEN.
- **Finding / exact current behavior:** Mocked amount cases do not prove a full PostgreSQL DRAFT → REVIEW → PAID lifecycle for zero and negative batches under approved disposition rules.
- **Current impact:** Status-based actions and operator meaning remain uncertain. **Automation impact:** Blocks unattended progression.
- **Evidence / relevant code locations:** `backend/src/modules/finance/finance.service.ts` (prepare and transitions); payout tests; `src/pages/AdminSettlementApprovalsPage.tsx` (zero copy).
- **Production incidence:** UNKNOWN. **Product decision required?** Yes, FIN-DESIGN-009/010. **External clarification required?** External EFT behavior UNKNOWN.
- **Minimum future repair boundary:** Decide zero/negative disposition before writing transition expectations.
- **Validation required before CLOSED:** Approved rule and full real-DB transition/UI proof.

### FIN-TEST-012 — No real-DB Logo concurrent-create or crash-boundary coverage

- **Domain:** Logo create execution tests.
- **Classification:** TEST_COVERAGE_GAP.
- **Status:** OPEN.
- **Finding:** Current Logo tests are principally mocked/service-level. No dedicated real PostgreSQL proof was found for two create attempts on one record, external-send/local-persistence crash boundaries, or local state after competing transitions.
- **Exact current behavior:** Test coverage does not establish exclusive provider-send ownership or crash-safe persistence.
- **Current impact:** FIN-BUG-007 and ambiguous create recovery lack DB-real regression proof.
- **Automation impact:** Blocks confidence in unattended create/retry.
- **Evidence / relevant code locations:** `src/settlement-logo-commission-invoice-create.test.ts`; `src/settlement-commission-invoice-record.test.ts`; `backend/src/modules/finance/settlement-logo-commission-invoice-create.service.ts`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** No new business rule for the concurrency test; provider recovery policy remains separate.
- **External clarification required?** Yes for provider-safe retries, not for reproducing local concurrency.
- **Minimum future repair boundary:** Add real-DB concurrency and crash-boundary coverage after an approved execution repair.
- **Validation required before CLOSED:** Relevant real PostgreSQL concurrent-create and competing-transition tests plus provider-safe integration evidence.
- **Audit E evidence:** Include the send-before-local-persistence crash window and confirm whether the same PENDING/FAILED record remains executable; do not treat a mocked provider response as proof of provider idempotency.

### FIN-TEST-013 — No aggregate VAT, provider mismatch, or mixed-invoice pooled-payout coverage

- **Domain:** Logo monetary and payout-readiness tests.
- **Classification:** TEST_COVERAGE_GAP.
- **Status:** OPEN.
- **Finding:** No focused coverage proves intended equivalence between aggregate Logo-line VAT and frozen settlement economics, provider-total mismatch handling, or a real PostgreSQL pooled payout containing settlements with mixed Logo invoice states and a payment-screen dossier.
- **Exact current behavior:** Existing tests do not establish the future accounting or pooled-payment readiness contract.
- **Current impact:** Monetary and operator-facing mismatches may remain unobserved; no payout invoice gate is inferred.
- **Automation impact:** Blocks confidence in invoice-backed payment-ready automation.
- **Evidence / relevant code locations:** `src/settlement-logo-request-snapshot-builder.test.ts`; `src/settlement-logo-outgoing-invoice-sync-preview.test.ts`; `backend/src/modules/finance/settlement-logo-request-snapshot-builder.service.ts`; `backend/src/modules/finance/finance.service.ts`; `src/pages/AdminPaymentPreparationPage.tsx`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes: accounting arithmetic/tolerance and pooled-payout invoice policy.
- **External clarification required?** Yes: Logo VAT arithmetic and provider monetary/issuance semantics.
- **Minimum future repair boundary:** Add focused and integrated tests only after corresponding accounting/product contracts are approved.
- **Validation required before CLOSED:** Approved contracts, aggregate-rounding and provider-mismatch regressions, and mixed-state pooled-payout real-DB/UI proof.

### FIN-TEST-014 — No complete payment-evidence, reviewer, and destination workflow test

- **Domain:** General payout and Admin payment workflow.
- **Classification:** TEST_COVERAGE_GAP.
- **Status:** OPEN.
- **Finding:** No complete test proves DRAFT, human REVIEW actor/time, historical payment destination, payment reference, `paidAt` semantics, pooled settlement lineage, and explicit PAID across a real PostgreSQL-backed general payout flow and Admin browser workflow.
- **Exact current behavior:** Existing Financial Correction PostgreSQL/browser tests cover their correction paths, not this complete generic payment-evidence chain. Some desired evidence is not persisted yet; this entry does not make it a current business requirement.
- **Current impact:** A future payment-ready claim would lack integrated evidence and regression proof.
- **Automation impact:** BLOCKER for confidence in an approved payment-ready workflow.
- **Evidence / relevant code locations:** `src/payout-batch-preparation.test.ts`; Financial Correction PostgreSQL suites under `src/`; real browser specs under `tests/e2e/`; `backend/src/modules/finance/finance.service.ts`; `src/pages/AdminPaymentPreparationPage.tsx`.
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes for REVIEW, destination, reference, and time semantics before complete expected outcomes can be asserted.
- **External clarification required?** Yes for EFT evidence semantics; local test infrastructure does not itself establish bank truth.
- **Minimum future repair boundary:** After those contracts are approved, add targeted real-DB and Admin browser coverage without using mocked bank success as proof of EFT.
- **Validation required before CLOSED:** Approved contract, focused backend tests, real PostgreSQL generic payout flow, relevant browser verification, and operational evidence where applicable.

### FIN-TEST-015 — No real-DB finance job crash/replay/two-instance coverage

- **Domain:** Finance orchestration testing.
- **Classification:** TEST_COVERAGE_GAP.
- **Status:** OPEN.
- **Finding:** Current finance job tests use mocked persistence and do not establish real PostgreSQL behavior for stale PROCESSING, FAILED same-date replay, crash after PROCESSING insertion, partial vendor success A/failure B/success C, crash before final run update, simultaneous starts from two backend instances, authoritative collision status, or per-vendor recovery.
- **Exact current behavior:** Existing local finance-transition tests do not prove this job orchestration layer; no per-vendor checkpoint or same-date recovery is implemented.
- **Current impact:** Duplicate-start and partial-run behavior cannot be treated as DB-verified operational recovery.
- **Automation impact:** Required validation gap for unattended finance execution; this is not a new production bug classification.
- **Evidence / relevant code locations:** `src/settlement-schedule-job.test.ts` (mocked job persistence); `backend/src/modules/finance/settlement-schedule-job.service.ts`; `backend/prisma/schema.prisma` (`SettlementScheduleJobRun`).
- **Production incidence:** UNKNOWN.
- **Product decision required?** Yes for expected retry and recovery results before closure tests can assert them.
- **External clarification required?** No.
- **Minimum future repair boundary:** Isolated PostgreSQL orchestration and crash/replay tests after recovery semantics are approved, including relevant multi-instance/concurrency coverage.
- **Validation required before CLOSED:** Approved recovery contract plus passing isolated PostgreSQL tests for the listed states and truthful API results.

## External-information-only observations

- **Audit C — Logo postal-code fallback:** The production Logo payload builder uses a hardcoded `34000` postal-code fallback because `billingPostalCode` is not modeled. **Status: EXTERNAL INFORMATION REQUIRED.** This is not classified as a legal or accounting defect without Logo/provider and accountant confirmation that the fallback is unacceptable. Evidence: `backend/src/modules/logo-isbasi/logo-isbasi-commission-preview.ts` (`readTemporaryBillingPostalCode`). No change to invoice or billing behavior is approved here.
- **Audit D — bank/EFT evidence:** Repository state does not prove whether an external EFT was sent, completed, cancelled, rejected, returned, or duplicated. FIN-RISK-004 is an evidence/policy clarification, not a confirmed monetary bug. Repository-side design can continue while the bank/operator questions below are collected, but final EFT exception and reconciliation semantics require their answers.

## Audit E orchestration facts — no automation approval

- The finance auto-draft job is triggered through an authenticated Admin route. No finance startup scheduler registration was found. It creates settlement DRAFTs only; it does not approve settlements, create Logo invoices, prepare payouts, enter REVIEW, or mark PAID.
- Settlement DRAFT creation and payout preparation use PostgreSQL-backed vendor row locks and Serializable transactions. These local economic protections are useful foundations, not an end-to-end orchestrator.
- Current classification: **PARTIAL_JOB_STATE; NO_END_TO_END_STATE**. A date-keyed job row records aggregate results, but no durable cross-step execution state correlates settlement, approval, Logo, and payout. There is no per-vendor checkpoint or finance lease/heartbeat.
- The maximum evidence-supported unattended boundary is **READ-ONLY SCHEDULE SELECTION / DRY-RUN AS ADVISORY DIAGNOSTICS ONLY**. Even dry-run may fail to return a complete all-vendor result when one vendor preview throws. This is **not** permission to enable the existing write job or any later financial transition.
- No general finance retry taxonomy reliably chooses AUTO RETRY versus ADMIN RESOLUTION for every failure. Schedule job metadata primarily persists error strings rather than complete structured failure classes. Deterministic validation, DB serialization or uniqueness collisions, stale PROCESSING, Logo UNKNOWN/non-2xx, payout source conflicts, new debt, zero/negative payout, and EFT uncertainty require distinct treatment; no new retry policy is selected here.
- Roadmap-input capability categories: durable run and per-vendor execution identities, per-vendor checkpoints, exclusive claims, lease/ownership and stale takeover, structured failure classes, safe command replay, cross-step correlation, provider reconciliation, manual takeover, operator-visible exception queue, explicit kill-switch semantics, and retry-attempt evidence. **These are capability categories only; no schema or API design is approved.**
- Evidence: `backend/src/modules/finance/finance.routes.ts` (Admin trigger); `backend/src/modules/finance/settlement-schedule-job.service.ts` (run state/replay); `backend/src/modules/finance/settlement-schedule.service.ts` (dry-run/create); `backend/src/modules/finance/settlement-approval.service.ts` and `backend/src/modules/finance/finance.service.ts` (local transactions); `backend/src/app.ts` (startup registrations); `backend/prisma/schema.prisma` (`SettlementScheduleJobRun`).

## Audit F production-state and migration compatibility — observation only

The following are Audit F-reported aggregates from a production PostgreSQL inspection conducted with `BEGIN READ ONLY` / `ROLLBACK` and `transaction_read_only = on`. Core finance schema and the recent refund-terminal and Financial Correction migrations were present; 103 applied migrations were observed earlier in that audit. This update makes no independent production connection and approves no backfill, migration, automation, or business rule.

- **HEALTHY_STRUCTURAL_EVIDENCE:** Eleven SettlementApproval rows comprise eight APPROVED manual, one DRAFT manual, and two DRAFT scheduled. No APPROVED row lacked `approvedAt`; no CANCELLED row lacked `cancelledAt`; and no DRAFT row had either timestamp. `SettlementApprovalLine` has 63 rows with no missing ledger reference. Eleven PayoutBatchLine rows have no missing ledger reference or dangling non-null settlement-line reference. Five Logo invoice rows have no missing settlement; eight SettlementRefundAdjustment rows have no missing refund-ledger or referenced settlement.
- **CONFIRMED_PRODUCTION_EXPOSURE:** Both active financial profiles are WEEKLY/WEDNESDAY with current delay zero and `autoSettlementDraftEnabled=true`; both auto-approval and auto-invoice flags are false. Both billing profiles have Logo customer code/ID and e-invoice eligibility. Current IBAN presence is 0/2, without any decision that IBAN is mandatory. The 155 SALE ledger rows include 96 frozen delay snapshots different from current profile delay; see FIN-UI-010.
- **CONFIRMED_PRODUCTION_EXPOSURE / migration compatibility:** All three payouts are positive TRY DRAFTs older than 30 days; one pools two settlements. Their 11 historical lines have null direct `settlementApprovalLineId` while retaining unambiguous ledger-derived settlement lineage. Preserve or safely migrate those rows if direct settlement-line linkage later becomes authoritative; null linkage is not automatically a bug.
- **CONFIRMED_PRODUCTION_EXPOSURE / outstanding obligation:** Eight SettlementRefundAdjustment rows comprise six APPLIED with zero remaining, one PARTIALLY_APPLIED with positive remaining, and one PENDING with positive remaining. The two outstanding records are older than 30 days, have original settlement lineage, no applied-settlement lineage yet, and their refund ledgers are not in active payouts. They must not be silently dropped or normalized by future work.
- **Legacy evidence boundary:** There are 29 RefundRecord rows (28 processed, one pending), but zero RefundEvidenceSnapshot, RefundTerminalConflictEvidence, RefundTerminalEvidenceReview, and LegacyRefundFinanceReview rows. This is a real legacy refund population predating canonical terminal evidence persistence. Do not infer or backfill historical canonical evidence from those rows by assumption. FinancialCorrectionAuthority, FinancialCorrectionBaselineClaim, FinancialCorrectionCredit, FinancialCorrectionDeduction, FinancialCorrectionZeroNetAcknowledgement, and checked related correction settlement/payout/coverage rows are all zero; deployed schema does not imply an applied production correction population or make the feature unnecessary.
- **Return/cancellation observations — BLOCKED_BY_PRODUCT_DECISION for interpretation:** Fifty-five ReturnRecord rows exist. Twenty-seven allocations have open-looking return records; 21 of those have DRAFT/APPROVED settlement linkage and five have active DRAFT/REVIEW payout linkage. In the reported return-status groups, settlement creation/approval occurred after return-known for 12 of 17 `approved/approved`, the one `approved/NULL`, the one `pending/NULL`, the one `requested/requested` with vendorDecision approved, and five of seven `requested/requested` without vendorDecision; active payout after return-known occurred in zero, one, one, one, and two respectively. These are temporal observations, **not** proof that each state is finance-blocking or a bug. The exact lifecycle/hold contract remains unresolved. Two allocations have `cancelRefundReviewStatus=PENDING_REVIEW` and finance ledgers, but neither has DRAFT/APPROVED settlement or active DRAFT/REVIEW payout linkage; these observed cases fail closed.
- **NO_CURRENT_INSTANCE_FOUND:** SettlementScheduleJobRun has zero rows; no cancelled scheduled cycle, zero/negative payout, REVIEW/PAID payout, VendorBalanceEvent, Logo FAILED/UNKNOWN invoice, or applied Financial Correction population was found. The associated static findings remain open where applicable.
- **HEALTHY_STRUCTURAL_EVIDENCE:** One critical `transfer_failed` FinanceIntegrityAlert exists and is resolved; unresolved alert count is zero. No new defect follows from that record alone.
- **Retired-integration residue / migration compatibility:** Of 162 VendorAllocation rows, 64 retain legacy Odoo sale-order ID/name/sync fields. Historical ShipmentExecution provider counts are KARGONOMI 22, NAVLUNGO 14, TRY_OTO 11, KARGO_ENTEGRATOR 6, HEPSIJET 1; ShipmentShippingCost providers are `kargonomi` 21 and manual 1. Of 55 returns, three have provider `kargonomi`, 52 have null provider, and none has `navlungoReturnCreatedAt`. Vendor integration provider is `ayensoftware-smoke-681a536b` on one allocation and null on 161. These values do not reactivate retired integrations; the current business meaning of HEPSIJET and the smoke value is UNKNOWN. Preserve history absent a separately approved migration.
- **Schema compatibility:** Production PostgreSQL still defines PayoutBatchStatus `DRAFT`, `REVIEW`, `APPROVED`, `CANCELLED`, `EXECUTION_PENDING`, `PAID_PLACEHOLDER`, and `PAID`; current payout rows use only DRAFT. Zero rows do not authorize enum removal. Observed constraints include unique `SettlementApproval.scheduledCycleKey`, unique `SettlementScheduleJobRun.runDate`, one active Logo invoice per settlement/provider via partial unique index, unique refund-evidence lineage, and unique per-vendor financial/billing profiles.
- **CANNOT_PROVE_FROM_RETAINED_DATA / BLOCKED_BY_EXTERNAL_INFO:** Provider monetary mismatch for FIN-BUG-008 cannot be evaluated because all five CREATED Logo records lack stored provider total/currency. Historical refunded-SALE snapshots omit `refundOffsetAppliedBeforeSettlement`, and shifted fulfillment timestamps do not reconstruct exact historical monetary impact. No absent field or zero current incidence closes those findings or proves external invoice/EFT behavior.

## Known automation blockers

Automation remains unapproved. OPEN unresolved code defects include FIN-BUG-007 and FIN-BUG-008. FIN-BUG-002's specific cancelled-cycle readiness and controlled-replacement defect is CLOSED, but unattended retry/recovery is not approved; FIN-BUG-005's specific cross-vendor exception-isolation defect is CLOSED, but FIN-DESIGN-008 and other scheduling gates remain. FIN-BUG-001 and FIN-BUG-006 are `FIXED_NOT_VERIFIED` verification gates, not unresolved code defects; other findings with that status, including FIN-BUG-010, also retain their entry-specific closure requirements. FIN-BUG-003 is CLOSED by natural production finance E2E and is excluded. Product-decision/design blockers include FIN-DESIGN-001, FIN-DESIGN-002, FIN-DESIGN-003, FIN-DESIGN-004, FIN-DESIGN-005, FIN-DESIGN-007, FIN-DESIGN-008, FIN-DESIGN-009, FIN-DESIGN-010, FIN-DESIGN-012, FIN-DESIGN-014, and FIN-UI-014; FIN-RISK-001 still requires runtime proof. Logo/invoice-backed automation also depends on external information for FIN-RISK-002 and FIN-DESIGN-013. Audit E added FIN-UI-015 as an orchestration/operator-truth blocker and FIN-TEST-015 as required validation coverage, **not** a production bug. FIN-RISK-003 remains a proof requirement rather than a confirmed blocker until reproduced; FIN-RISK-004 requires time/evidence policy clarification, not a presumed monetary fix. Audits F–G are incorporated where noted; their historical evidence does not itself authorize automation.

**This list is not an implementation queue yet.** Roadmap placement happens only after discovery is complete.

## Unresolved product decisions — not bugs

No answer is assigned here. The product owner must explicitly decide:

- What vendor weekly/biweekly should mean in the future, including exact 14-day versus ISO-week semantics and whether a vendor-specific anchor exists.
- Whether a real vendor payment cadence exists separately from settlement DRAFT cadence.
- Whether payout is vendor-wide or cycle-bound, and whether multiple settlement cycles may be pooled.
- Whether cancelled cycles can be replaced and how their identity is preserved.
- Whether missed/failed cycles are retried, skipped, or caught up in a later run.
- Which finance stages, if any, may operate unattended; whether automatic settlement approval has an eligible subset and a system actor.
- Whether REVIEW remains a human boundary or has another explicitly approved meaning.
- How a FAILED or stale PROCESSING run is retried or taken over, and who owns its exceptions; the current date-unique row does not define this.
- Whether manual work or automation takes precedence when both attempt the same settlement, Logo, or payout step.
- How abandoned Settlement DRAFTs and Payout DRAFT/REVIEW batches are handled; no expiry is assumed.
- What durable payout preparation replay/grouping identity, if any, represents one logical payment run.
- Who owns reconciliation and resolution of ambiguous Logo outcomes before another external send.
- How zero and negative payout amounts are disposed of and whether either enters REVIEW/PAID.
- The debt cutoff after payout DRAFT and how stale unpaid batches are handled.
- How Financial Correction sources are attributed to a settlement cycle, if at all.
- The authoritative business timezone/calendar for cycles, due dates, and display.
- Whether future/end-of-day eligibility may be drafted before real-time maturity.
- Whether unresolved terminal refund evidence must block new automation.
- What, if anything, constitutes payment-ready identity/completeness, including IBAN.
- At which approved boundary, if any, Logo invoice evidence is required: before payout DRAFT, before REVIEW, before external EFT, another boundary, or independent of payout.
- What provider evidence counts as invoice completion, and whether mixed invoice states may exist in one payment-ready pooled payout.
- The operational disposition of Logo `FAILED` and `UNKNOWN` outcomes.
- How zero or negative commission is documented for invoicing.
- How later refund commission reversals and Financial Corrections are documented/accounted for in Logo.
- Whether and how a settlement may be cancelled after an invoice is created.
- What provider-total and VAT tolerance, if any, is permissible against frozen settlement economics.
- What payout REVIEW means and whether it remains the future human control boundary.
- What evidence authoritatively makes a payout READY FOR PAYMENT; no new DB state is assumed.
- Whether new debt or newly approved settlement/correction sources after payout DRAFT make that batch stale.
- Whether stale DRAFT payouts expire or require explicit cancellation/rebuild.
- Whether payout must freeze its payment destination/IBAN and whether a payment reference is mandatory.
- What `paidAt` represents: Admin confirmation, EFT initiation, EFT completion, or another event.
- How to handle an EFT sent externally while the local payout remains REVIEW.

**THESE DECISIONS MUST NOT BE IMPLEMENTED BY ASSUMPTION.** These are not bug fixes. PAID remains explicit Admin confirmation of external payment.

## External questions register — unanswered

Logo İşbaşı clarification required:

1. Does invoice create support a client idempotency key?
2. Is there a unique external or merchant reference field?
3. What happens when an identical create POST is repeated?
4. Can an invoice be queried reliably by our reference after a timeout?
5. Can provider creation succeed despite a timeout or non-2xx response?
6. What does a successful 2xx create response mean?
7. Which identifier and status prove actual/legal issuance?
8. Which identifiers are guaranteed unique, and within what tenant scope?
9. Which cancellation, void, amendment, credit-note, and refund-document operations exist?
10. How does Logo round VAT for one aggregated line?
11. How are zero/negative totals and mixed VAT rates handled?
12. Is the current hardcoded `34000` postal-code fallback acceptable for a production invoice?

Accounting/tax clarification required:

- What event triggers the marketplace commission invoice, and how does its timing relate to vendor payment?
- How must Logo `FAILED` and `UNKNOWN` outcomes be treated operationally/accountingly?
- What documentation is required for a later refund commission reversal or Financial Correction?
- What happens to an issued invoice when its settlement is cancelled?
- How are zero/negative commission and mixed VAT handled?
- What VAT/total variance, if any, is acceptable between the frozen settlement and provider document?
- May a pooled payout have multiple settlement invoices in different states and still be considered payment-ready?
- Is the hardcoded `34000` postal-code fallback acceptable on an invoice?

No provider or accounting answer is assumed by recording these questions.

Bank/operator clarification required:

1. What operational evidence proves EFT was SENT?
2. What evidence proves EFT COMPLETED?
3. Is a unique bank/EFT reference reliably available?
4. At what point is an EFT considered irreversible?
5. Can a sent transfer still be cancelled?
6. How are rejected or returned transfers handled?
7. What is the procedure when EFT was sent but the local payout remains REVIEW?
8. What is the procedure if local PAID was recorded but EFT later failed or was returned?
9. What payment evidence/reference should be stored for reconciliation?
10. Is a zero-value payout ever considered a payment operation?

These questions remain unanswered. Repository-side design may continue while answers are collected; final EFT exception and reconciliation semantics require them.

## Maintenance rule

For every future finance audit:

1. Read this file before beginning.
2. Do not duplicate an existing finding under a new ID.
3. Update existing evidence when a later audit strengthens or weakens it.
4. Add newly discovered issues using the next stable ID.
5. Never mark an issue CLOSED from static inspection alone.
6. A bug can become CLOSED only after approved implementation, focused regression tests, relevant real-DB/integration validation where applicable, and production verification where applicable.
7. Product decisions belong in the unresolved-decisions section until explicitly approved.
8. UNKNOWN stays UNKNOWN until evidence exists.
9. Do not change existing finance business rules merely to make automation easier.
10. PAID remains explicit Admin confirmation of external payment.


## Option B checkpoint continuation — 2026-12-08

The owner explicitly permits publication of the verified technical Finance checkpoint with documented outstanding financial/concurrency regressions. Green CI is temporarily not a prerequisite for starting the existing lifecycle development. Green required checks remain mandatory before merge, release and production deployment. PR118 stays Draft and unmerged; no scheduler or deployment activation is authorized. This changes development sequencing gates, not financial architecture, recovery policy or business rules.

The complete individual classification of all53 retained failures, technical correction evidence, unchanged financial expectations and lifecycle assignments is in [the Option B classification](FINANCE_CHECKPOINT_OPTION_B_FAILURE_CLASSIFICATION.md).18 original failures have focused passing technical corrections;10 credit/DRAFT assertion violations are retained,24 financial/concurrency failures remain unresolved and one read-only metadata-pagination failure has an unresolved root cause. These counts describe the retained53-case set, not a fresh full CI result.

The independently verified100.00TRY credit omitted from a150.00TRY DRAFT belongs to01B2B5 and is cross-referenced to01B2C. Both operations committed, but no payout occurred. Serializable Apply retained a pre-lock snapshot while waiting on Vendor coordination. Introduction by C3 is UNKNOWN; no architecture fix or changed isolation is made here. FIN-DESIGN-007 remains open for later liability against already selected payout authority.

Existing recovery contracts are not reopened or declared violated merely because older tests expected two events, both competing workers to return fulfilled, or permanent stalling of every STARTED attempt. Tests now preserve exact owner/authorization evidence and, for the current approved interrupted protocol, exact old retirement plus separately attributed bounded successor authority. Unproven replacement/ownership schedules remain explicitly unresolved. No financial assertion is silently removed or marked expected-to-fail.

The next existing Finance task remains01B2B4 — R1 Financial Lifecycle. This checkpoint does not start it.01B2B5,01B2B6,01B2C,FIN-DESIGN-007,01B3,01C,01D and P05 retain their existing scope. Original reports, archive, consolidated register and historical ADR artifacts remain preserved.


## 01B2B4 R1 lifecycle validation — 2026-12-08

Local classification: **R1_FINANCIAL_LIFECYCLE_DEFECTS_CONFIRMED**, on exact Option B checkpoint `ad6f86c099cd09e6ea0941ef06b973fa7aede8c0`. See the appended current-validation section in [the existing R1 lifecycle/design document](audits/R1_PAYOUT_OFFSET_COMPATIBILITY_DESIGN.md) for all callers, conditions, tests and scope. No new defect identifier is assigned.

Confirmed retained-capacity/caller blocker: exact Vendor Debt100.00 is RESERVED against400.00 approved capacity (net300.00), then finalized once through existing Review/Mark Paid. Reconciliation is VERIFIED with zero remaining/reserved/unreserved debt. A separate88.00 approved line remains unowned by a payout. Admin fallback and ordinary preparation nevertheless reject `R1_VENDOR_DEBT_RESERVATION_REQUIRES_SOURCE_LEVEL_RECONCILIATION` because the legacy guard counts historical FINALIZED debt claims. Isolated R1 rejects `R1_PAYOUT_NO_VERIFIED_OFFSET` and rolls back. The two initial preparation owners reproduce this on PostgreSQL16/18. The first payout remains frozen/PAID and no double consumption or production loss is demonstrated. Introduction by C3 and historical-main runtime behavior are not established. No speculative financial correction is made. Responsibility remains01B2B4 finding, applicable later correction01B3/01C and final acceptance01D; broader writers remain01B2C.

Refund Adjustment claimless continuation succeeds. Partial Adjustment and refund-origin Debt88.00/100.00 finalization retain12.00 and subsequent400.00 R1 preparation/finalization succeeds with388.00 net. Cancellation/release/repreparation and both finalization/Settlement orderings preserve exact nonzero source accounting. New scope:26 executed tests,22 passed,4 failed,0 skipped,240 filtered;80 independent consistent snapshots and1516 applicable arithmetic/identity/history checks with0 reconciliation issues. Repeated checkpoints are not unique lifecycle tests, and conserved money does not close the availability defect. Original54 regressions remain intact.

C3, its four explicit RC owners, existing Vendor FOR UPDATE coordination, lifecycle isolation/locks, all137 migrations and numerical recovery policy remain unchanged. The literal Serializable helper preconditions documented in C3.1.2 are not silently replaced or declared globally equivalent. General/REVIEW cancellation restrictions are preserved; bank EFT remains manual and is not proved by synthetic Mark Paid attestations.

Option B's confirmed credit/DRAFT defect and35 open cases remain open.01B2B5, FIN-DESIGN-007,01B2B6 and01B2C keep their existing separate responsibilities. No new roadmap stage, recovery investigation, source fix, schema/index change, staging, commit, push, deployment, Render change, P05 change or scheduler activation occurred. The next existing task remains01B2B5 for owner review; it is not started here.


## 01B2B5 — Financial Correction Credit and Deduction validation (2026-12-08, local only)

**FINANCIAL_CORRECTION_DEFECTS_CONFIRMED.** Exact production baseline `ad6f86c099cd09e6ea0941ef06b973fa7aede8c0`; the three cumulative R1 test/documentation files were copied from their verified patches into an isolated worktree. No production financial, isolation, lock-order, schema, migration, dependency or policy changes were made.

### Disposition of the 25 Option B cases

The ten Credit/DRAFT cases retain their confirmed status. One deterministic representative per previously unresolved boundary on PostgreSQL16.15/18.3 now establishes Deduction/DRAFT (five existing cases), approved Credit/payout (five), and approved Deduction/payout (five) as existing-contract violations. The same source families and unchanged loop assertions group the cases; exact historical interleavings of every unsynchronized repetition were not reconstructed.

One shared stale-Serializable-snapshot mechanism affects four financial contracts. DRAFT/preparation holds Vendor FOR UPDATE; Apply starts/waits with a snapshot that excludes the holder's transaction; after that transaction commits, Apply retains the snapshot and misses the new DRAFT/payout. Lock acquisition does not refresh its snapshot. Retained Credit/DRAFT trace:100.00TRY credit,150.00 DRAFT, correctionCreditMinor0, no credit line, both fulfilled/no payout. New Deduction/DRAFT:100.00 deduction persists but1150.00 DRAFT has correctionDeductionMinor0/no deduction line (1050.00 with included deduction). New approved Credit/payout:100.00 credit Apply commits despite its same historical SALE/refund now having payout history; payout1000.00, credit remains unattached. New approved Deduction/payout:100.00 ACTIVE coverage commits but same-source payout remains1000.00 with0 deduction instead of900.00. These are not separate subsequently arising liabilities and do not require FIN-DESIGN-007 to classify as defects. Apply-first and fully committed writer-first controls preserve their existing success/rejection contracts.

New actual waits/PIDs and transaction snapshots prove the three representative boundaries on both versions. Example PG16 holder→waiting Apply snapshots:920:920→920:920 (DRAFT),1037:1037→1037:1037 (Credit/payout),1095:1095→1095:1095 (Deduction/payout). Both operations commit in each counterexample. No new counterexample was progressed through Approval/payment merely to demonstrate synthetic loss; downstream monetary impact/production incidence is not invented. Whether C3 introduced the defects is UNKNOWN. Responsibility:01B2B5; bounded proven corrections01B3; combined writer substitution/lock-snapshot proof01B2C; permanent01C/final01D unchanged.

### Paid authority and correction-origin R1

Retained unchanged Paid Credit5, Paid Debt4, zero-net7, DRAFT-correction13 and REVIEW-correction17 current-runtime passing cases, selected corrected rollback proof and six browser scenarios are reused, not counted as new executions. Admin-only routes require resolved CORRECTION_REQUIRED evidence, exact hashes/fingerprint/baseline and reason. Paid debt and Paid Credit lock review→accepted snapshot→historical PAID payout; they do not acquire an explicit economic Vendor lock. Their distinct source contracts must remain visible.

New actual paid-debt Apply:200.00 historical sale/176.00 paid; accepted100.00 refund becomes120.00; commission delta2.00, VAT delta0.40, additional debt17.60. Exact repeat Apply returns one authority/source; PAID history unchanged. R1 source reconciliation verifies correction-origin PAID_VENDOR_DEBT linkage (not refund-origin snapshot authority). Actual service-created10.00 capacity cashless finalizes10.00, leaves7.60; later400.00 payout reserves/finalizes7.60 and pays392.40. Finalized source reaches17.60 once; next88.00 claimless preparation rejects `R1_VENDOR_DEBT_RESERVATION_REQUIRES_SOURCE_LEVEL_RECONCILIATION`. This extends the existing01B2B4 blocker to correction-origin debt; ownership stays01B2B4, cross-reference01B2C. Its guard was not removed. C3.1.2 helper Serializable contract dependency remains open.

### FIN-DESIGN-007 — decision evidence, not adopted policy

Separate liability affects a different historical PAID authority than the new400.00 payout. Debt17.60 committed before selection gives382.40. Attempting to publish it after selection but before preparation commit is blocked at VendorBalanceEvent INSERT by the existing Vendor/FK lock dependency; after preparation commits, debt commits and frozen payout stays400.00. The claimed precommit-publication ordering is therefore not reachable in that tested schedule. DRAFT and REVIEW remain400.00 and can advance through existing manual Review/Mark Paid despite outstanding17.60; REVIEW status is not bank evidence. PAID400.00 remains immutable; a subsequent88.00 payout can consume17.60 and net70.40 via the ordinary route. This does not cancel/recalculate every payout, and does not settle the same-authority defects above.

Technical recommendation for owner decision: policy A for a genuinely separate liability committed after valid selection—preserve the frozen400.00, retain attributable17.60 debt for the next eligible payout, explicitly disclose outstanding debt and no-future-payout exposure. Before selection, include debt. Same-authority corrections retain existing exact cancellation/rebuild and REVIEW no-EFT attestation contracts; they are not covered by this recommendation. Policy B is possible but requires safely blocking progress, exact cancellation/release/rebuild ownership and externally reliable EFT disposition. If EFT is uncertain, never infer not-sent from REVIEW or cancel/rebuild automatically. Neither policy was selected/implemented. Owner must decide whether to accept deferral/non-recovery exposure for separate later liability; no low-level isolation choice is requested.

Required safeguards before any adoption: preserve exact source attribution/claim conservation, prevent duplicate consumption, fail closed on unknown ownership, preserve PAID history and explicit EFT evidence, fix the proven stale guards via existing roadmap, validate affected concurrency, retain recovery policy. These are technical safeguards/proposals, not new financial business rules.

### Executions, preservation and remaining scope

30 invocations produced54 selected test results:22 pass/32 fail/0 skip/482 filtered.18 failures stopped at unchanged exact-name database guards (wrong driver database names);6 were new schedule/fixture issues (two expired lock-impossible precommit schedules, two invalid allocation-field helpers, two ordinary-fixture approvedAt-null R1 lineage rejections). Failed evidence retained; only affected probes corrected, no timeout/assertion weakening.30 valid financial scenarios yield22 pass/8 fail: six representative stale-snapshot failures plus two correction-origin reproductions of the existing R1 final-debt exit blocker. No actual40001/40P01 occurred in these new successful/financial-failure schedules; no global deadlock claim.

70 independent consistent snapshots and1032 applicable arithmetic/source/identity checks report0 arithmetic/identity issues; six semantic omission counterexamples remain explicitly recorded. Correct internally recorded totals do not prove inclusion of the right authority.32 final task-database snapshots include empty guard-failure environments and retained failed probes; every task schema/all137 migration identities match its fresh baseline. Original assertions preserved; all54 original R1 bodies/helpers unchanged. No whole standard suite, full financial matrix, browser rerun or redundant production build was performed.

Existing R1 evidence, other nine combined-writer cases, metadata-pagination failure, FIN-DESIGN-007/008,01B2B6,01B2C,01B3,01C,01D and P05 stay open/preserved as applicable. Existing recovery architecture was not reopened. No production incidence, global writer safety or full monetary acceptance is inferred. Next01B2B6 can proceed under Option B after owner review, without declaring corrections accepted or starting it automatically.

Stable evidence: `/Users/onur/SPORGYM_FINANCE_PUBLICATIONS/FIN_HOTFIX_01B2B5_FINANCIAL_CORRECTION` contains all25 individual dispositions, caller-authority map, source versions, commands, actual waits/snapshots, raw original/corrected failures, fresh committed records, independent reconciliation and hashes. Historical reports/archive/register/ADR are unchanged.

## 01B2B6 — Return and Cancellation Hold investigation (local evidence; no production fix)

### Scope, preservation and owner clarification

The exact original standalone 01B2B6 brief was not located. Retained roadmap records establish Return/Cancellation Hold lifecycle and current financial interpretation; the current owner brief bounds this investigation. The isolated worktree starts at Option B `ad6f86c099cd09e6ea0941ef06b973fa7aede8c0` with all nine cumulative 01B2B4/01B2B5 investigation files preserved. Historical findings above remain unchanged.

The owner now approves FIN-DESIGN-007 Option A **only** for a genuinely separate Financial Correction-origin liability arising after valid payout selection: retain the selected payout and carry the liability to the next eligible payout. Corrections affecting authority already included in a payout retain existing applicable Correction contracts. This approval does not extend to ordinary refunds, R1 rules or holds, and does not mean permanent implementation or formal FIN-DESIGN-007 closure.

### Existing authority and participating writers

Return Hold is nonmonetary, SALE/allocation scoped: canonical `returnLifecycleStatus` takes priority over legacy status; an approved Return with no allocation refund effect holds financial progression. Current `hasApprovedOpenReturnHold` suppresses the predicate if **any** RefundRecord or Return refund ID exists on the allocation. A hold is not a Refund Adjustment, Vendor Debt or Correction amount.

Actual Return request/status ingestion and canonical reconciliation can publish ReturnRecord status without joining the economic Vendor financial coordination. `reviewReturn` changes Vendor inspection fields, not canonical Return approval. Status webhook approval activates the predicate; decline/close/cancel remove approved status subject to existing canonical/topic guards. Automatic abandoned-return cancellation has its own existing evidence gates; it was source-inspected, not newly executed here.

Customer cancellation uses an order advisory lock and exact full-order line/quantity identity. Parent and child pending states define its financial hold. APPROVED_FOR_REFUND still holds; REFUNDED_AWAITING_ORDER_CANCEL still holds. Canonical full-order cancellation completion sets terminal APPROVED through existing processors. Terminal hold release is not proof of payable eligibility: refunds, cancellation and other restrictions still apply. The actual request caller rejects already unsafe shipment/return/refund/Settlement/payout states; a late request cannot simply be fabricated against prepared financial authority.

Cancellation/refund review is a separate allocation mechanism: PENDING_REVIEW, CUSTOMER_CONTACTED and SHOPIFY_ACTION_PENDING hold. Its creation requires an already blocked/reassignment allocation and existing no-shipment/no-return/no-refund/no-transfer guards. Accepted refund/postcheck resolution may set RESOLVED without erasing the refund's monetary consequences. Terminal customer cancellation and review resolution were source-inspected, not newly proven end to end under financial concurrency.

### Four confirmed Return Hold revalidation counterexamples

Both PostgreSQL16.15 and18.3 reproduced these existing-service outcomes after real Return approval committed before later financial validation:

| Financial boundary | Committed result with applicable hold | Established mechanism |
|---|---|---|
| Canonical Settlement Approval | APPROVED400.00 | Earlier Serializable frozen-header snapshot excludes later Return publication; no starting Vendor lock or matching Return-writer coordination |
| R1 Review | REVIEW;400.00 base,100.00 RESERVED,300.00 net | Serializable operation waits for Vendor, then uses its earlier snapshot |
| R1 Mark Paid | PAID300.00;100.00 FINALIZED | Same stale hold revalidation; synthetic earlier EFT attestation, no actual bank evidence |
| Cashless completion | CASHLESS_COMPLETED;100.00 base,100.00 FINALIZED,0.00 net | Same stale hold revalidation; no EFT |

These are newly evidenced hold-specific boundaries sharing a stale-snapshot mechanism, not additional executions of the Correction defects. Source inspection, actual pg_stat_activity/blocking PID observations, server statements, independent before/after consistent snapshots and immutable claim events are retained. The Return writer committed without waiting on the financial Vendor barrier. Acquiring that lock did not refresh the financial Serializable snapshot. Both operations fulfilled; no technical40001 was mistaken for a financial failure.

Prepublished Return Holds correctly reject Settlement DRAFT, Approval, ordinary preparation/Review/Mark Paid, R1 Mark Paid and cashless completion; real decline then a fresh invocation restores the otherwise eligible route. RC preparation waiting for Vendor sees the newly published hold and rejects. RC release during wait permits correct preparation. A Serializable R1 Review that started while the hold existed conservatively rejects after concurrent release; a separately labelled fresh manual invocation succeeds. Different-Vendor progress and separate-allocation eligibility passed in the bounded controls; global independence/deadlock freedom is not claimed.

Mark Paid qualification: the test's synthetic Admin attestation says EFT was executed before hold publication. This proves an existing revalidation guard can be bypassed, not real bank loss, a new policy for late holds, or permission to reverse/cancel an external transfer. REVIEW alone establishes neither sent nor not-sent EFT. Cashless explicitly has no EFT. No automatic payout cancellation/rebuild policy was introduced.

### Multiple returns: qualified predicate evidence, not an invented monetary rule

Two separate actual Return request ingestions plus real status publication produced one CLOSED Return, a different APPROVED Return without a refund ID, and an independent accepted10.00 refund/Adjustment on the same allocation. Predicate=false confirms allocation-wide suppression. Exact refund attribution to the first Return was not established. Actual payout preparation nevertheless rejected `Refund after settlement approval requires adjustment before payout`; no invalid payout committed in this probe.

FIN-RISK-001 / FIN-TEST-004 therefore gain runtime evidence of predicate suppression/local reachability, but per-Return versus allocation-wide intended resolution remains a narrow contract/identity dependency. They are not silently closed or promoted to a proven payout loss. If canonical external attribution is essential, clarify which supported Return/ReturnLineItem/refund identity and quantity proves discharge when several Returns or ordinary refunds share an allocation; no Shopify mutation or new external assertion was made.

### Cancellation controls, reconciliation and execution accounting

Real pending customer request creation is idempotent and holds both exact allocations. Approving one item for refund preserves the hold on that item and the other PENDING item. With later synthetic external-delivery observation (not outbound shipment execution), actual Settlement DRAFT remains blocked without creating RefundRecord, monetary debt or Settlement. An actual late request against mature approved/shipped financial authority rejects and creates no hold. Successful terminal cancellation/refund review release under financial concurrency remains unexecuted; no generic DECLINED writer was inferred from an enum.

Six invocations:68 selected results,28 pass,40 fail,0 intentional skip,432 filtered. Initial28 failures were a synthetic full-GID versus extracted-order-ID lookup mismatch; four later failures were missing ShipmentExecution fixture IDs. These32 infrastructure results remain preserved. Only affected fixtures/probes were corrected; no timeout increase, production change or assertion weakening. The other8 failures are the four financial counterexamples on both versions. Final valid scenario set:36 results,28 pass/8 fail; two passes are multi-return diagnostic observations, not financial acceptance.

Independent analysis:78 fresh consistent checkpoint snapshots plus four final snapshots (two task DBs and two empty templates);9434 applicable arithmetic/source/identity checks,0 arithmetic/identity issues. All8 semantic counterexamples remain explicit. Nonzero Adjustment RESERVED/FINALIZED authority is covered; no nonzero ACTIVE Settlement application, Vendor Debt, full Correction/R1 lifecycle or bank transfer is inferred. Released claims are not active consumption. All137 migration identities and each final schema match the corresponding fresh baseline.

Production source/runtime/schema/migrations/isolation/lock strength are unchanged. Test provider boundaries supply synthetic Return details and suppress pickup; local service ingestion, financial services, transactions and lock waits are real. No new HTTP/HMAC/live Shopify proof is claimed. No full matrix, production build, recovery reinvestigation, CI or Git publication was performed.

Existing finalized-debt claimless exit blockers (refund and Correction origin), four Correction stale-snapshot contracts, other combined-writer/pagination cases, C3.1.2 dependency and P05 remain preserved. The hold counterexamples require participating-writer analysis in existing01B2C and any approved proven correction in01B3; no fix is authorized here. Proceeding to01B2C is technically useful after owner review, not financial acceptance or automatic task start.

Stable publication: `/Users/onur/SPORGYM_FINANCE_PUBLICATIONS/FIN_HOTFIX_01B2B6_RETURN_AND_CANCELLATION_HOLDS` retains caller map, exact tests/commands/source versions, initial/corrected failures, waits, committed records, independent reconciliation, patch and manifest. Previous worktrees/evidence/archive/register/ADR are preserved.

## 01B2C — Combined participating-writer safety and bounded 01B3 correction scope

The current owner brief authorizes investigation/correction preparation, not production fixes. The exact original standalone01B2C brief was not located; retained ADR/C3.1.2 scope is combined writers, absent/new source protection, snapshot/lock ordering and helper contracts. Exact Option B production checkpointad6 and all cumulative B4/B5/B6 findings/assertions are preserved in an isolated task worktree. No main/P05/Recovery architecture change occurs.

### Consolidated cause and authority boundaries

Four Correction contracts (25 old cases) and four Return Hold boundaries share a visibility/participation failure: financial decisions can use a Serializable snapshot established before/during a Vendor wait, while an RC consumer or uncoordinated publisher commits a material change. Acquiring Vendor FOR UPDATE does not refresh that snapshot. Distinct authorities remain distinct: same-source Credit/Deduction routing and exact frozen totals, nonmonetary Return Hold eligibility, Adjustment conservation and debt claims are not interchangeable. The synthetic earlier EFT attestation in the R1 Mark Paid hold probe is not a real transfer or authority to reverse EFT.

The finalized-debt continuation blocker is a separate liveness/reconciliation correction: a VERIFIED fully consumed source with zero remaining/reserved/unreserved capacity is rejected solely because historical FINALIZED debt claims exist. A lock/visibility fix alone will not correct this guard. Preserve RESERVED/unknown/ambiguous-source protections and exact claim-linked offset evidence; do not delete claim history or allow a second aggregate consumption.

A55-row combined map extends retained C3.1.2/B5/B6 maps, with current functions/hashes/callers/owners/read/snapshot/commit and coordination evidence. Invoice/Logo is excluded; transfer/delivery/canonical cancellation are retained eligibility dependencies, not newly accepted lifecycle packages. Source-row locks cover existing selected Adjustment rows, not absent future debt/Credit/hold predicates. Backfill lacks explicit Vendor coordination before its source reads; paid Correction has review→snapshot→PAID payout order without a Vendor-first financial protocol; incidental FK insertion waits do not establish complete current-state revalidation. Accepted refund own-RC publication uses sorted economic Vendor locks; supplied owners inherit their snapshot and must satisfy the same contract.

### New bounded proofs, not a financial fix

Seven actual managed/header-write controls per PostgreSQL version preserve exact successful actor, attempt link, frozen lines, duplicate prevention and cancellation rollback. Two corrected Replacement orderings per version establish: refund first is visible in both bridge reads and Approval rejects; actual canonical Approval write first blocks ingestion, then creates one exact880-minor pending Adjustment. Existing separate fresh Serializable bridge remains unchanged.

The old nine combined failures are reconciled individually in the publication. Managed claim/header/owner waits were mistaken for canonical update order. An uncommitted attempt holds header FK KEY SHARE, so the first managed claim blocks on header FOR UPDATE before INSERT; a second managed owner rejects rather than producing a second INSERT waiter. A fixture holding Vendor while awaiting managed Approval cannot release that same required Vendor lock. The original10008ms STACK_TRACE_ERROR remains a preserved runner report; no production defect is inferred from that stack alone. Original nine test bodies/financial assertions remain unchanged and were not relabelled passing; exact new schedules supply the scoped financial proof. The separate seven-versus61 metadata-pagination issue remains open with UNKNOWN cause, not a financial-concurrency defect.

One additional test-only actual-service diagnostic per version inserted a physical `UPDATE Vendor SET id=id` within the RC DRAFT holder, retaining the existing FOR UPDATE strength/isolation and all logical Vendor fields. Vendor xmin changed; waiting Serializable Apply rejected through actual P2010/adapter originalCode40001, with no Correction authority/Deduction committed. A separately labelled fresh Apply rejected ACTIVE_SETTLEMENT_EXISTS. This demonstrates one useful mechanism, not a production implementation or full equivalence proof.

### Proposed bounded correction scope for owner authorization at01B3

1. Common economic Vendor coordination **with a physical row-version fence before financial decision reads**, used by relevant consumers and publishers. Keep four C3 owners RC and existing S owners S. The objective is a fresh valid transaction or confirmed stale-transaction abort, never pretending a lock refreshes a snapshot. Normal Approval needs compatible Vendor coordination before current validation. Provisional ownership must be revalidated; multi-Vendor locks remain ordered. Add missing publication participation for relevant refund/backfill, Correction and hold writers rather than locking only existing source rows. Preserve current source locks, conditional writes, exact claim accounting, frozen history, selected400-then88 rule and Replacement lineage/cutoff/fresh bridge.
2. Separate source-aware finalized-debt no-offset fallback: allow only fully attributable VERIFIED consumed history to cease blocking a genuinely claimless subsequent payout; RESERVED, residual, conflicting or unknown authority remains protected. Reuse the existing reconciler, including Correction-origin source identity; no blanket removal of FINALIZED checks.
3. Refresh obsolete test schedules around actual canonical ownership/write boundaries, preserving all financial assertions, exact actors/history and required CI gates. No skip/xfail or changed monetary expectation.

Physical Vendor fencing is a proposed engineering candidate, not adopted code.01B3 must prove all affected publisher/consumer orderings, absence protection, identity revalidation, multi-source lock order, rollback, supported abort representation and same/different Vendor behavior. Check row churn/WAL, Vendor triggers/updatedAt and FK effects; no production performance improvement is claimed. Do not introduce a global lock or weaker Vendor mode. Do not add a fence after taking review/attempt/source locks. Existing managed ownership, retirement/success reconciliation, attempt authorization and approved recovery budgets remain distinct and unchanged. More legitimate40001 failures do not authorize a new generic retry policy.

C3.1.2's two literal Serializable helper preconditions still conflict with current RC owners. Five supporting helper files remain byte-identical to retained C3.1.2; finance/Approval whole files differ in integrated runtime/Recovery, so their actual owners were reinspected. B4 supplies nonzero release/finalization/application evidence, but B5/B6 establish current eligibility failures. Public RR diagnostics are read-only, not writer authority. Do not delete the contract comments until a precise replacement protocol and affected runtime proof are approved/implemented. No global Serializable equivalence is declared.

### Execution and remaining decisions

Eight invocations:24 selected results,20 pass/4 fail/0 intentional skip/600 filtered. Four initial Replacement results failed on a direct-root-versus-queued blocker assumption and resulting pending-work/spying contamination; corrected only wait-chain observation and cleanup, then reran only those two affected probes. No timeout/assertion weakening. Final valid set20/20 passes covers10 bounded scenarios per version, not the old full suites.24 independent checkpoints plus8 final snapshots;162 arithmetic checks and306 additional exact source/identity/attempt checks found0 mismatches. New nonzero money proof is pending880 Adjustment creation, not new nonzero R1 consumption; B4/B5 lifecycle evidence is explicitly reused. All137 migration hashes/final schemas match the new disposable baselines. Both task clusters retained/stopped at completion.

Multiple-return refund attribution remains a separate narrow contract uncertainty: allocation-level refund impact does not prove every Return discharged. The B6 payout still rejected another guard; no invalid-payment defect is invented. FIN-DESIGN-007 Option A remains only separate later Correction-origin liability, not ordinary refunds or holds. Terminal customer cancellation/review release and broader eligibility-writer permutations are not silently accepted. No additional business decision is needed to correct the eight existing guard/authority failures or the proven debt blocker; attribution clarification must not block unrelated proven engineering work.

The correction boundary is sufficiently grounded for owner-reviewed bounded01B3 work, not permanent implementation/release or complete combined safety acceptance. No automatic01B3 start occurs. Existing01C/01D/P05 and other obligations remain unchanged. Stable evidence: `/Users/onur/SPORGYM_FINANCE_PUBLICATIONS/FIN_HOTFIX_01B2C_COMBINED_PARTICIPATING_WRITER_SAFETY`.


## 01B3.2 common transaction safety disposition — 2026-12-09

Owner-approved K01–K04 target is recorded in `FINANCE_SETTLEMENT_MODEL.md` and is not activated. The full historical register and01B2C118-artifact evidence remain authoritative history; the following is a scoped implementation disposition, not deletion/closure of earlier evidence.

|Finding|01B3.2 disposition|
|---|---|
|Original stale-refund preparation|Existing C3 protection preserved; accepted refund publication now also physically versions coordinated Vendor. No new monetary formula.|
|Missing backfill coordination / absent Adjustment|Explicit Vendor participation + exact post-lock accepted source owner check; focused real backfill/R1/duplicate proof on PG16/18. Not global absent-source proof for uncoordinated publishers.|
|Shared reservation/application overlap|Exact source locks, conservation and C3 order retained; matched source-order controls executed.|
|Before Credit/DRAFT; before Deduction/DRAFT; approved Credit/payout; approved Deduction/payout|Stale waiting Apply is fenced and rolls back in four defined families; reverse contracts retained. Historical monetary assertions remain; future destination changes are not active.|
|Return Hold/normal Approval, R1 Review, R1 Paid, cashless|Actual coordinated hold publication fences stale waiting S consumers; no partial financial transition. Existing prepublished/release and meaningful reverse controls. Synthetic EFT evidence is not bank activity and a rejected Mark Paid cannot undo EFT.|
|Fully finalized refund-origin debt continuation|UNCHANGED:100 debt from400 gives300, fully finalized source then separate88 incorrectly blocked. Distinct reconciliation responsibility.|
|Fully finalized Correction-origin debt continuation|UNCHANGED:17.60 consumed via10+7.60, later88 incorrectly blocked. Same distinct fallback responsibility.|
|C3.1.2 helper contract mismatch|OPEN; literal Serializable preconditions retained pending complete participant/absence/ownership substitution.|
|Nine historical canonical/managed races|Obsolete phase barriers adapted to actual canonical/header or managed-owner boundaries. Preserve exact money, actor/link, unique success and cancellation history. Managed rejection before second attempt is not a second canonical execution.|
|Metadata pagination7 versus61|UNCHANGED, separate UNKNOWN cause; not executed here.|
|Multiple-return discharge attribution|UNCHANGED narrow contract/identity dependency; no speculative per-return monetary rule.|
|Logo/accounting: concurrent creation, VAT rounding, provider UNKNOWN/cancellation/issuance|UNCHANGED; no provider calls, invoicing development or tax-policy inference.|
|Historical minimum21-day interpretation|Corrected by explicit01B3.3 owner clarification: no mandatory floor exists. Vendor-specific configured maturity/default/range/frozen snapshots remain; not an active enforcement defect.|
|Historical compatibility/activation|OPEN: exact old monetary applications/claims/paid facts preserved; target not activated.|
|Remaining participating writer/lock composition proof|Partial: explicit reviewed publisher participation; no global deadlock freedom or all-writer equivalence claimed.|

Original observations are not attributed to C3 introduction without baseline proof. Operational40001 rejection is safe rollback, not financial completion. Noncanonical Correction/R1 callers gain no automatic generic retry. Existing recovery policy, source reconciliation, operational visibility and later acceptance obligations remain.01B3/01C/01D are not complete. Stable01B3.2 evidence is retained under `SPORGYM_FINANCE_PUBLICATIONS/FIN_HOTFIX_01B3_2_COMMON_TRANSACTION_SAFETY`.


## 01B3.2.1 completion disposition — 2026-12-09

Preserve all earlier entries and reports. The following updates the affected current dispositions without rewriting historical counterexamples or assigning new permanent identifiers.

|Finding|Current local candidate disposition|
|---|---|
|Finalized refund-origin debt blocks next88|Corrected: VERIFIED100 fully consumed through completed300 payout permits new claimless88 on registered Admin preparation service; historical claims/events/payment retained.|
|Correction-origin17.60 fully consumed then88 blocked|Corrected with exact10+7.60 consumption and unchanged authority/claim-linked events; no repeated deduction.|
|C3.1.2 Serializable/RC helper mismatch|Resolved for explicitly documented supported same-transaction owners/publishers and exact source contracts. No blanket arbitrary-caller equivalence; public diagnostics grant no mutation permission.|
|Automatic terminal cancellation / abandoned Return release proof|Actual local transaction publication and waiting-owner boundaries verified; synthetic provider evidence only, no live request or new cancellation rule.|
|Economic transfer/reassignment and split/new SALE participation|Existing order advisory ownership→sorted historical/prospective Vendors→existing source/assignment writes; eligibility unchanged, exact owner revalidation and rollback. Transfer commit/rollback/opposing-owner waiting and inherited new SALE publication exercised.|
|Integrity activation/resolution|Scoped publication/version fencing and scanner revalidation in owning transaction; missing-SALE future owner coordination included. Callable transaction-method detection was an unsafe experimental implementation and was replaced; failure evidence preserved.|
|Order/Vendor composition inherited from01B3.2|Corrected actionability order at reject/return-to-Vendor; no Vendor→order inversion. Complete order batch acquired before inherited financial publishers.|
|Original stale refund/backfill/shared authority; four Correction/four Hold families; nine historical race tests|Prior verified protections preserved; only materially affected focused controls repeated.|
|Pagination, multi-Return discharge, Logo/accounting, Workspace, P05|Unchanged/open within established scopes. The earlier minimum21-day interpretation is withdrawn by explicit owner clarification; historical evidence is preserved.|
|Historical activation and Settlement-attributed source application|Future01B3.3 dependency; target not active, no schema/data conversion.|

Negative debt fixtures preserve residual, RESERVED, partial, RELEASED, mixed/foreign/UNKNOWN and duplicate attribution controls. A deliberately seeded duplicate offset remains invalid evidence and is not reported as valid conservation. Exact unsafe fallback is rejected, not financially repaired here. No synthetic evidence is a claim of production financial loss or real EFT.

Full333-artifact01B3.2 evidence and its complete findings/register remain unchanged. Full integration/release acceptance remains mandatory; no current task closes01B3/01C/01D.


### 01B3.3 owner maturity clarification

There is no mandatory minimum21-day Vendor payment maturity. Admin configures each Vendor under its commercial agreement. Preserve current delivery-based evaluation, default, supported validation/range and frozen historical delays. Earlier reports calling the absence of a minimum floor a defect are historical incorrect interpretations, not current implementation obligations. No maturity code, customer-return policy or legal-compliance conclusion is changed.


### 01B3.3 local implementation disposition

The Settlement-centric contract remains inactive. Exact application version, provisional/finalized/released slices, authority-date FIFO, automatic residual discovery and mixed-contract guards are implemented locally. All prior concurrency/findings remain preserved; previous financial counterexamples are not erased or reclassified by future semantics. The minimum21-day interpretation is withdrawn by explicit owner clarification, not by changing code. Remaining historical adoption, execution-only Payout, Workspace, metadata pagination, multi-Return attribution, Logo/accounting, Recovery and P05 obligations retain their established scope. Runtime counts and original/corrected probes live in the dedicated01B3.3 evidence publication.


### 01B3.4 compatibility status — local, inactive

Durable historical/target contract resolution and exact target-membership exclusion for legacy payout transitions are implemented in the isolated candidate. New-preparation fence remains; existing historical continuation/cancellation/finalization retain exact ownership. No new permanent defect identifier, source conversion, activation policy or approved-target reversal is introduced. Fixture/mocking failures and their corrected controls remain in the task evidence; they are not historical financial defects. Exact final counts and financial results belong to the01B3.4 publication. Prior findings and withdrawn minimum21-day interpretation remain as recorded. Full target payment execution remains01B3.5, visibility01B3.6 and integration/final acceptance01C/01D.

The01B3.4 malformed-history counterexample is preserved: calculation RELEASED/header DRAFT/application PROVISIONAL returned successfully from the old preparation fence. The local compatibility correction exempts only coherent CANCELLED/RELEASED ownership. No ordinary application schedule or committed duplicate payment was demonstrated; do not infer production loss or invent a new permanent defect identifier.


### 01B3.5 owner clarification status — inactive

Whole target Settlement payment units and separate Payout/EFT per Settlement are now owner-approved. Prior payment-unit/mixed-group questions are resolved; historical in-flight combined batches remain preserved. The distinct historical preparation allocation question is now resolved by explicit owner approval: current eligible debt is assigned oldest-approved eligible historical Settlement first in new separate payments, preserving source reconciliation. Old aggregate history remains untouched. No production implementation or activation occurred.


## WP7 consolidated timezone and Payment Preparation corrections — local acceptance

Owner decisions D1/D2/D3 are implemented in the isolated unstaged candidate derived from released `97f48334e5d2c0465f61d98bceec3143e37c9d59`. Applicable human business-event presentation uses explicit Europe/Istanbul helpers. The generic formatter keeps its legacy default for explicit exceptions. Literal calendar dates use a separate validated UTC-literal formatter. Existing UTC Settlement/preparation/run/cycle and Adjustment updated-day identities, approved Finance calendar filters, Support reporting predicates, technical evidence, explicit-offset EFT declarations and provider values remain unchanged. Runtime TZ, database sessions, dependencies, scheduler03:00UTC/06:00Istanbul, Logo serialization and source timestamps are not changed.

Admin candidate discovery uses existing eligible ledger/whole-Credit counts independent of latest Payout existence. The `ready` response field and `ready_to_prepare` query key remain compatible; visible wording is To prepare / Preparation estimate. Request preparation invokes the unchanged guarded writer and confirmations. The M2 values are Ledger / Credit net estimate, Debt offset preview and After debt preview. They are explicitly limited estimates, not complete checked quotes, frozen Payouts or payment permission. Deduction/approved-coverage/R1/target and whole-approved-unit safeguards remain in preparation authority. A candidate may be rejected by those existing validations. All-time Vendor gross is no longer the candidate amount; persisted payment gross/components remain.

`blockedRowCount` retains its existing API population but no longer creates user-facing Needs review, Hold or Missing payment evidence warnings. Exact hold/dispute/refund-evidence explanations and actual preparation errors remain. UI and backend search share a pure presentation helper, with no financial selection/calculation. Debt preview and remaining debt are not labelled refund-specific without proof; execution pending is an existing lifecycle, not an export assessment. Negative draft review guidance remains.

Vendor Transactions retains V1: a small read-only ledger/Credit preview, balance debt and applicable current R1 outstanding/after-reservation aggregates. It removes operator workload counts, duplicated current policy and repeated historical payment evidence. Existing own-profile link and Overview/Payments/Settlements/Adjustments & Debt/Transactions remain. Current obligations never replace frozen offsets; unavailable evidence stays UNKNOWN. No Vendor financial action is added.

Focused local acceptance: PostgreSQL16.15 and18.3 each passed13 lifecycle/safeguard/pagination scenarios, five exact guidance controls, one repository-owned new reader regression and five actual authenticated route assertions. Reader observations and independent committed membership preserve financial authority. Candidate500 after paid500 remains distinct from historical gross1000. An unrelated Settlement problem permits healthy500 while same-Settlement unverified refund evidence still rejects. Whole Credit ownership and prior11 WP7 financial cases per major are retained where unchanged rather than repeated.

Targeted component/unit suites passed after explicit timezone/copy expectation updates; original failures and corrected executions are retained. The implemented guarded browser scenarios cover four viewer timezones, literal Support dates, Admin M2, Vendor V1/current R1, exact records, genuine holds/waiting/debt and three existing portable context/history cases. All66 retained browser identities and seven synthetic fixture hashes remain unchanged; the full two pinned Docker campaigns remain mandatory at separately authorized GitHub publication. Synthetic HTTP screenshots are separate from actual PostgreSQL/route evidence.

Local writer-body comparison verifies111 unchanged Finance service functions; only nine read-only presentation/queue function bodies differ. All141 migrations, schema, other financial writers, provider integrations, operational deadlines/schedules, authorization and activation configuration are unchanged. No production access, provider call, commit/push/merge or deployment occurred. Local acceptance does not constitute formal Finance Workspace closure or production acceptance.

Evidence publication: `FIN_HOTFIX_01B3_6_WP7_CONSOLIDATED_TIMEZONE_AND_PAYMENT_GUIDANCE_IMPLEMENTATION`. Six independently evidenced local roots are recorded separately from all48 prior entries. The FIN-UI-006 entry is explicitly payment-scope only; broader Scheduled Settlements/frozen-versus-current obligations are not silently closed. Conditional non-UTC Prisma risk, canonical runtime-calendar dependency, exact Logo questions, historical UNKNOWNs, external consumers, production workload/retention, FIN-DESIGN-011, activation/reversal, invoice concurrency/interruption, Recovery/provider requirements,01C/01D and P05 remain.


## 01C local candidate — FIN-BUG-002 compatibility evidence

Retain the seven signed historical refund checks on the historical contract. The target uses capacity-limited direct refund applications and preserves the exact residual. The independent corrupted-header control requires rejection and unchanged DRAFT, provisional applications and payment state. The original signed obligation and resulting target payment remain separately inspectable. A proven prior omission restricts the affected payment before preparation, REVIEW or completion. Incomplete historical provenance and potential production occurrences remain subject to separate review. The previous LOCAL PASS register is retained.
