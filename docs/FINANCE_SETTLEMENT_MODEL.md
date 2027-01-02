# Finance Settlement Model

## Purpose

This document defines the finance settlement foundation for marketplace-style vendor operations. It documents the implemented settlement and Manual EFT payout evidence model; it does not make the platform a bank-transfer or accounting authority.

The platform remains an operational control center. It records operational finance evidence, produces payout previews, prepares review workflows, and records Manual EFT payment confirmation evidence. It is not the authority for executing bank transfers, generating accounting documents, or deciding tax treatment.

## Terminology Rules

- Use `estimated`, `preview`, or `projected` for values that are calculated but not reviewed and approved.
- Use `payable` only when the platform has explicit settlement readiness or approval evidence.
- Do not call a value `balance` unless it is a confirmed payable or a legacy API field being described by its current name.
- Unknown fields must render as `Unknown`, `Pending`, or `Not configured`, not `0`.
- Refund impact must be shown separately from sales, commission, and shipping deductions.
- Draft payout batches are review artifacts, not payment promises.
- `PAID_PLACEHOLDER` is not real payment confirmation.
- Manual EFT Mark Paid evidence semantics are defined in `docs/product/ADMIN_FINANCE_ARCHITECTURE.md`.

## Current State

### Persisted Operational Finance Data

The current backend already persists finance-relevant records:

- `VendorFinancialProfile`
  - commission percent
  - commission VAT percent
  - shipping deduction enabled flag
  - shipping deduction mode: `DISABLED`, `FIXED`, or `EXTERNAL_PROVIDER`
  - optional fixed shipping fee
  - active profile flag
- `FinanceLedgerEntry`
  - vendor-scoped sale and refund rows
  - amount
  - payout status
  - immutable commission, VAT, and shipping profile snapshots
  - settlement status and readiness timestamps
  - optional payout batch references through `PayoutBatchLine`
- `ShipmentShippingCost`
  - confirmed or pending shipping cost evidence
  - provider/source metadata
- `PayoutBatch`
  - vendor-scoped draft or review batch totals
  - gross, commission, VAT, shipping deduction, refund, and net amount snapshots
- `PayoutBatchLine`
  - links each newly prepared payout line to its exact approved `SettlementApprovalLine`
  - copies `SettlementApprovalLine.payableImpactMinor` into `amountSnapshot`
  - retains the related finance ledger reference for existing operational evidence

### Approved Settlement Monetary Authority

An APPROVED `SettlementApprovalLine` is the monetary source of truth for payout. Payout preparation propagates its `payableImpactMinor` rather than recalculating the approved vendor amount from `FinanceLedgerEntry`.

The implemented flow is:

```text
APPROVED SettlementApproval
→ exact SettlementApprovalLine records
→ exact payableImpactMinor snapshots
→ PayoutBatchLine.amountSnapshot
→ approved payout base
→ vendor debt offset
→ PayoutBatch.netAmount
```

`SALE`, `REFUND`, and `REFUND_ADJUSTMENT` lines propagate independently. A partial or carried refund adjustment therefore contributes only its exact approved application slice. The linked settlement line is also revalidated before REVIEW and Mark Paid.

An approved settlement line already linked to an active payout is excluded from another payout. Under the current lifecycle, `CANCELLED` is not an active payout state, so cancellation permits re-preparation without changing settlement approval history. The database relation is transitional nullable for non-destructive compatibility, while application code requires it for every new payout line and rejects missing linkage during later transitions.

### Pending customer cancellation hold

A persisted pending customer-cancellation item is a non-monetary, allocation-scoped finance hold identified by `CUSTOMER_CANCELLATION_PENDING`. `APPROVED_FOR_REFUND` retains the same hold because it means refund authorization exists (from Admin review or the default-disabled clean pre-shipment processor); Shopify refund execution and reconciliation are still pending. Customer intake is full-order only, so an accepted request creates internal child holds for every affected allocation or creates nothing. Each affected allocation is excluded from new settlement drafts, settlement approval, payout preparation and payout transitions; economic transfer is also blocked. Final child `APPROVED` requires verified monetary refund evidence for the exact derived line-item quantity, and the parent becomes `APPROVED` only when every required child succeeds. Final approval and payout transitions revalidate persisted request state so a hold created after an earlier preview still wins.

The hold creates no ledger, refund, vendor-debt, settlement-payment, payout-payment, or Shopify mutation. It disappears when the existing customer-cancellation lifecycle no longer grants pending hold authority; any separate refund, return, Vendor Reject, reconciliation, or post-payment rule still applies. Historical paid records are not rewritten.

Admin Operations surfaces only cancellation exceptions that cannot safely finish automatically; visibility does not release the finance hold, retry a job, or create a refund. `CUSTOMER_CANCELLATION_AUTO_REFUND_ENABLED` remains production-disabled unless separately authorized. The Customer Account extension is not live, and Shopify's native cancellation behavior is unchanged.

### Real Values Today

These values are based on persisted operational records:

- vendor allocation sale amounts ingested from accepted Shopify order allocation data
- refund ledger rows created from `refunds/create`
- active or snapshot vendor commission profile values
- stored settlement lifecycle fields on finance ledger rows
- stored payout batch draft/review rows
- stored external shipping cost records when confirmed or manually attached

These values are real operational records, but they are not automatically final payout authority.

### Estimated Or Preview Values Today

These values are calculations over current persisted evidence:

- `payoutEstimate`
- per-record `estimatedPayout`
- payout batch `netAmount`, composed from exact approved settlement line amounts and then reduced by any existing vendor debt offset
- `accruedBalance`, `payableBalance`, `heldBalance`, and `pendingSettlement` as currently named legacy API fields
- order detail finance ledger preview output
- dashboard finance snapshots

Until a payout is explicitly approved and paid by a future payout workflow, these must be presented as estimates or review amounts.

### Currently Hardcoded Or Inferred

The current implementation includes deterministic defaults and inferred readiness:

- default finance profile when no profile exists:
  - 10 percent commission
  - 0 percent commission VAT
  - shipping deduction disabled
- shipping deduction applies only after fulfillment/shipping lifecycle evidence exists.
- refund impact fully reduces the vendor payout preview.
- sale settlement readiness is inferred from fulfillment/shipping evidence.
- draft payout batch eligibility requires an approved settlement line, vendor/currency scope, current independent safety checks, and no active payout membership for that exact settlement line.
- missing provider shipping cost in external-provider mode remains pending evidence and must not be treated as a final zero unless policy confirms it.

### Missing Or Not Yet Finalized

The following are not implemented or not confirmed as final authority:

- payout execution
- bank transfer integration
- automatic payout execution confirmation
- final vendor statement generation
- accounting/ERP export
- invoice or e-fatura authority for vendor payouts
- tax reporting treatment
- chargeback/dispute settlement policy
- negative payout recovery policy
- payout reversal workflow
- late provider shipping cost reconciliation policy
- manual finance adjustment workflow
- seller-of-record responsibility

Manual EFT Mark Paid payment confirmation is implemented and governed by `docs/product/ADMIN_FINANCE_ARCHITECTURE.md`.

## Proposed Minimal Domain Model

The next finance model should make the existing implicit concepts explicit while preserving vendor isolation and allocation-level traceability.

### OrderFinancePreview

Purpose: show a per-order or per-allocation estimate before final settlement.

Suggested fields:

- `orderId`
- `allocationId`
- `vendorId`
- `currency`
- `grossAmount`
- `commissionRateSnapshot`
- `commissionAmount`
- `commissionVatRateSnapshot`
- `commissionVatAmount`
- `shippingDeduction`
- `refundDeduction`
- `netPayoutEstimate`
- `status`
- `unknowns`
- `calculatedAt`

Rules:

- It is read-only.
- It must be labeled as a preview.
- It must not be used as a payment instruction.
- Missing commission, shipping, refund, or allocation evidence must be listed in `unknowns`.

### SettlementLine

Purpose: represent one vendor-scoped settlement-relevant line derived from an order, refund, shipping cost, or future adjustment.

Suggested fields:

- `id`
- `vendorId`
- `allocationId`
- `shopifyOrderId`
- `shopifyOrderLineItemId`
- `sourceType`: `sale`, `refund`, `shipping_deduction`, `manual_adjustment`
- `sourceReference`
- `currency`
- `grossAmount`
- `commissionRateSnapshot`
- `commissionAmount`
- `commissionVatAmount`
- `shippingDeduction`
- `refundDeduction`
- `netPayoutEstimate`
- `settlementStatus`
- `payoutStatus`
- `createdAt`
- `evidenceSnapshot`

Rules:

- Lines are vendor-scoped.
- Lines should be allocation-scoped whenever possible.
- Existing lines should not be rewritten to change financial history.
- Corrections should use reversal or adjustment lines.
- Snapshots must preserve the rules used at the time the line was created.

### PayoutActivity

Purpose: represent the admin-controlled workflow around grouping, reviewing, approving, scheduling, and recording payout activity.

Suggested fields:

- `id`
- `vendorId`
- `status`
- `currency`
- `lineIds`
- `grossAmount`
- `commissionAmount`
- `commissionVatAmount`
- `shippingDeduction`
- `refundDeduction`
- `netPayoutEstimate`
- `approvedPayableAmount`
- `createdByUserId`
- `approvedByUserId`
- `scheduledAt`
- `paidAt`
- `paymentReference`
- `blockedReason`

Rules:

- Draft and review states remain estimates.
- `approvedPayableAmount` can exist only after admin approval.
- `paidAt` requires an explicit payment confirmation source.
- A future accounting or bank provider may attach references, but this model does not require one.

### FinanceEvent

Purpose: append-only audit of finance decisions and operational finance evidence.

Suggested event types:

- `order_sale_recorded`
- `fulfillment_evidence_received`
- `refund_recorded`
- `shipping_cost_confirmed`
- `settlement_line_reviewed`
- `payout_activity_created`
- `payout_approved`
- `payout_scheduled`
- `payout_paid`
- `payout_blocked`
- `payout_reversed`
- `manual_adjustment_recorded`

Rules:

- Events must be idempotent where sourced from webhooks or provider callbacks.
- Events must not expose full sensitive payloads.
- Events should include actor/source context.
- Events should reference the affected vendor and allocation where available.

## Core Field Definitions

### commissionRateSnapshot

The commission rate captured when a sale or adjustment line is created. It protects historical calculations from later vendor profile edits.

### shippingDeduction

The amount reserved or deducted for shipping cost according to a configured policy and available provider evidence.

Allowed states:

- `not_applicable`
- `pending_provider_cost`
- `estimated_fixed`
- `confirmed_provider_cost`
- `unknown`

### refundDeduction

The refund amount that reduces the vendor payout estimate for the affected allocation or line item. Pending return requests are not refund deductions until money refund evidence exists.

### netPayoutEstimate

Calculated preview:

`grossAmount - commissionAmount - commissionVatAmount - shippingDeduction - refundDeduction`

This is not a payable amount until reviewed and approved by the payout workflow.

## Proposed Payout Status Enum

The target payout workflow should use these business-facing statuses:

- `estimated`
  - calculated from available evidence, not reviewed
- `pending_review`
  - eligible for operator review, but not approved
- `approved`
  - reviewed and approved as payable
- `scheduled`
  - approved and queued for payment execution
- `paid`
  - payment confirmation recorded
- `blocked`
  - cannot proceed due to missing evidence, dispute, hold, negative amount, or operator block
- `reversed`
  - previous approved or paid activity was reversed by a correction workflow

### Mapping From Current Statuses

Current state should be interpreted conservatively:

- `FinanceLedgerEntry.settlementStatus = PENDING` -> `estimated`
- `ACCRUING` -> `estimated`
- `PAYABLE` -> `pending_review`, not automatically approved
- `PARTIALLY_REFUNDED` -> `pending_review` with refund impact shown separately
- `HELD` or `DISPUTED` -> `blocked`
- `SETTLED` -> only `paid` if payment confirmation exists; otherwise treat as legacy settled evidence requiring audit
- `PayoutBatchStatus.DRAFT` -> `estimated`
- `REVIEW` -> `pending_review`
- `APPROVED` -> `approved`
- `EXECUTION_PENDING` -> `scheduled`
- `PAID_PLACEHOLDER` -> not final paid; show as placeholder until payment evidence exists
- `PayoutStatus.HOLD` -> `blocked`
- `PayoutStatus.PAID` -> `paid` only if paired with payment confirmation evidence

Final Manual EFT Mark Paid semantics, including the relationship between `PayoutStatus.PAID`, `SettlementStatus.SETTLED`, `settledAt`, and payment confirmation evidence, are governed by `docs/product/ADMIN_FINANCE_ARCHITECTURE.md`.

## Visibility Rules

### Vendor View

Vendors may see:

- their own vendor-scoped finance lines
- estimated payout previews clearly labeled as estimates
- refund impact separated from payout preview
- shipping deduction status
- review or payout activity status
- support-oriented explanations for blocked or unknown amounts

Vendors must not see:

- another vendor's finance lines
- cross-vendor payout batches
- raw internal diagnostic payloads
- admin-only manual adjustment controls
- accounting provider credentials or raw export artifacts

### Admin View

Admins may see:

- vendor-scoped and cross-vendor finance summaries where the route permits it
- vendor financial profile configuration
- profile snapshot values
- settlement readiness and unknown evidence
- payout batch draft/review records
- blocked or negative payout drivers
- audit events and support context

Admin controls should remain explicit and review-based. Preparing a batch must not imply payment.

### Support View

Support may see:

- read-only finance explanations
- refund impact and shipping deduction status
- support ticket context
- blocked/pending reasons safe for operational support

Support should not be able to approve payouts, mutate finance profiles, or execute payment workflows unless a future role model explicitly grants that capability.

## UI Rules

- Label all non-final amounts as `Estimated`, `Preview`, `Pending review`, or `Projected`.
- Do not show a payable amount as a final value until payout activity reaches `approved`.
- Unknown commission, shipping, tax, refund, or provider cost fields must show `Unknown`, `Pending`, or `Not configured`.
- Do not render unknown numeric values as `0`.
- Refund impact must appear as its own row or section.
- Shipping deduction must show its source:
  - fixed profile
  - confirmed provider cost
  - pending provider cost
  - disabled
  - unknown
- Draft payout batches must read as `Draft payout preview`.
- `Paid` must require payment confirmation evidence, not only local placeholder status.
- Vendor-facing pages should avoid internal jargon such as raw enum names unless paired with readable labels.
- Admin-facing pages may expose raw IDs and enum names in compact diagnostics.

## Recommended Incremental Phases

### Phase 1: Terminology And Documentation

- Add this model as the finance terminology baseline.
- Audit UI copy that uses `balance` for estimate-only values.
- Add helper labels for `estimated`, `pending review`, and `approved payable`.
- No schema change.

### Phase 2: API Compatibility Aliases

- Keep existing finance response fields for compatibility.
- Add clearer aliases such as:
  - `estimatedAccruedAmount`
  - `payablePreviewAmount`
  - `approvedPayableAmount`
  - `refundDeductionAmount`
  - `shippingDeductionStatus`
- Mark legacy balance-like fields as compatibility fields in API docs.

### Phase 3: SettlementLine And FinanceEvent Formalization

- Either evolve `FinanceLedgerEntry` into the explicit `SettlementLine` model or add a compatibility mapper.
- Add append-only `FinanceEvent` records for operational finance decisions.
- Preserve idempotency for Shopify and provider-sourced events.

### Phase 4: Payout Review Workflow

- Make payout approval explicit.
- Require admin approval before any amount is described as payable.
- Add blocked/reversed states before payment execution exists.
- Continue avoiding bank/accounting provider integration in this phase.

### Phase 5: Payment And Accounting Integrations

- Integrate bank/accounting providers only after payout approval semantics, tax ownership, and seller-of-record responsibility are confirmed.
- Add provider reconciliation, automatic payment execution confirmation, reversal handling, and export audit trails.
- Manual EFT Mark Paid payment confirmation is already governed by `docs/product/ADMIN_FINANCE_ARCHITECTURE.md`.

## Open Questions

These must be answered before payout execution or accounting integration:

- Is the platform, vendor, or Shopify store the seller of record for each transaction?
- Which party owns VAT/tax reporting for vendor payouts, commissions, refunds, and shipping?
- Who pays forward shipping and return shipping under each return reason?
- Are commission refunds proportional, fixed, or policy-driven?
- How are chargebacks, failed payments, or Shopify payment disputes represented?
- Can a vendor payout be negative, and how should recovery work?
- What is the payout cadence and approval authority?
- What evidence confirms that a payout was paid?
- Which accounting provider, if any, becomes the system of record for invoices/statements?
- How should late provider shipping costs be reconciled after payout approval or payment?

## Non-Goals

This document does not:

- create or migrate database schema
- rename existing API fields
- change finance calculations
- execute payouts
- mark payouts as paid
- create bank transfers
- generate invoices or tax documents
- integrate accounting providers
- change Shopify, return, refund, fulfillment, or shipping provider behavior
- decide seller-of-record or tax policy


## 01B3.2 owner-approved target contract — 2026-12-09

**Approved target, not operationally activated.** K01–K04 below are local descriptive labels from the owner's authorization, not new permanent FIN-DESIGN identifiers. Earlier sections describe historical implementation or prior design phases; these decisions define the future activation contract without converting existing records.

### K01 — Financial consumption finalization

DRAFT selects and provisionally reserves eligible monetary sources. APPROVED finalizes financial application; approved amounts and exact source attribution remain immutable. Payout allocates and executes approved payable authority. Cancelling a payout must not reopen an approved monetary application. Financial calculation closure and payment completion remain separate. EFT and Mark Paid remain manual. Existing controlled Settlement cancellation/reversal remains; no unrestricted cancellation right is introduced.

### K02 — Cutoff and carry-forward

Keep existing cutoffs and Controlled Replacement lineage. Record accepted facts promptly, preserving original dates and acceptance times. Eligible adjustments accepted within the applicable cutoff can participate subject to existing source eligibility and DRAFT revalidation. Those after cutoff, and ordinary monetary differences arising after APPROVED, enter a subsequent eligible Settlement. Never silently rewrite frozen DRAFT/APPROVED amounts. Invalid authority and safety holds remain actionable after cutoff. Exact manual/scheduled scope assignment and invalidated-DRAFT handling require a defined activation contract; this approval does not invent a timestamp or silently rebuild a DRAFT.

### K03 — Partial consumption and residual obligation

Eligible negative sources can be consumed partially up to available eligible capacity, with exact remainder carried to later eligible Settlements. No negative bank payment and no fictitious EFT for zero-payable completion. No future capacity means an outstanding obligation remains. External collection, write-off and a new negative-Settlement representation are not authorized. Existing whole-source Correction consumers have not yet been converted.

### K04 — Monetary difference versus integrity exception

Ordinary verified post-approval monetary adjustments carry forward without recalculating already approved payout amounts solely for that difference. Return/Cancellation Holds, source identity, duplicate prevention, Vendor/currency validation and integrity checks remain mandatory. Invalid/duplicate authority is not made payable by Approval. Missing/conflicting evidence or destination problems retain safety controls. Uncertain EFT requires reconciliation; confirmed completed EFT is immutable. No universal integrity-exception cancellation mechanism is implied. Existing controlled reconciliation, cancellation and Replacement contracts remain until compatibility is explicitly established.

### Historical FIN-DESIGN-007 and activation boundary

Historical Scenario A preserves a selected400.00 payout when a genuinely separate later Correction liability17.60 arises. Historical Scenario B permits conditional cancellation/correction for the same included authority under the existing contract, including explicit no-EFT evidence where required. Preserve both historical decisions and their tests. The newly approved target routes ordinary monetary differences in both scenarios to subsequent eligible Settlement accounting after financial closure. It is not yet executable policy. No ordinary-refund timing ambiguity is retrospectively resolved by the earlier narrow Scenario A approval. The selected400.00 versus later-approved88.00 rule remains unchanged.

Activation requires an explicit compatible source-application representation, provisional-to-approved finalization, exact residual attribution, historical source ownership/versioning and safe handling of in-flight DRAFT/APPROVED/RESERVED/FINALIZED/PAID records. No schema, monetary routing, R1 removal, data conversion or activation is implemented by01B3.2.

### Future Admin and Vendor Finance Workspace

Required read models distinguish pending maturity, eligible/unapproved authority, approved/unpaid, payment preparation, held authority, positive/negative pending adjustments, outstanding debt, completed bank payments and noncash completion. Show original and consuming Settlement identities, payment/invoice references and audit history. Overlapping amounts must not be added as independent balances. Maintain strict Vendor isolation. This task adds no UI or projection. Owner clarification (01B3.3): payment maturity is Vendor-specific and configured by Admin under the commercial agreement. There is no mandatory minimum21-day floor. Preserve the existing default, supported range, delivery-based evaluator and frozen historical snapshots. The earlier minimum-floor interpretation was incorrect; historical reports remain unchanged. No customer-return policy change is authorized.


### 01B3.2.1 readiness boundary

Common current transaction safety and exact consumed-debt continuation are completed in a separate local candidate. K01–K04 remain approved and **not activated**. Current payout/R1/source monetary behavior remains, except that exactly reconciled fully consumed historical debt no longer blocks a later valid claimless payout.01B3.3 must implement explicit Settlement calculation and source-attributed provisional/approved application with exact remainders and historical compatibility. No future application schema or Vendor Debt movement into Settlement occurs in01B3.2.1.


### 01B3.3 owner FIFO clarification — target inactive

Eligible negative sources share oldest-established-authority-first ordering across categories. Refund Adjustment and refund-origin Vendor Debt use exact accepted RefundEvidenceSnapshot.capturedAt; Correction-origin debt and eligible negative Correction use exact authorized FinancialCorrectionAuthority.appliedAt. Record/source insertion, backfill, reservation, release and residual carry-forward must not change that date. Equal dates use a permanent deterministic category-independent technical order, not proportional sharing. Eligibility and exact historical ownership precede ordering. This approval does not change historical Payout/R1 ordering or activate the target lifecycle.


## 01B3.3 inactive Settlement-owned source consumption

Owner authorization: K01–K04, common category-independent FIFO, exact accepted/authorized dates, stable equal-time order, explicit-or-captured manual cutoff, and automatic outstanding/residual carry-forward. No mandatory minimum21-day maturity exists; current Vendor-specific delay/default/0–365 validation/delivery evaluation/frozen snapshots remain unchanged.

### Contract and representation

`SettlementMonetaryCalculation` extends only an explicitly created target Settlement with `SETTLEMENT_SOURCES_V1`, persisted effective cutoff/origin, PROVISIONAL/FINALIZED/RELEASED lifecycle and exact base/negative totals. Existing rows without an extension retain historical semantics; dates never infer contract version. `SettlementMonetaryApplication` stores one exact positive Credit or negative source slice, typed original FK, Vendor/currency, original amount, signed net effect, authoritative establishment date, stable ordering identity, source evidence snapshot and lifecycle timestamps. No historical monetary rows are converted.

The extra records are necessary because existing Refund Adjustment ACTIVE application and payout-owned claims cannot express target DRAFT reservation versus APPROVED closure across debt and partial Correction sources. Existing source records remain financial authority; this is not another monetary engine. Existing calculator/eligibility and canonical Approval/cancellation are reused.

### Eligibility, FIFO and automatic carry-forward

Refund Adjustment/refund-origin debt use exact accepted `RefundEvidenceSnapshot.capturedAt`. Authorized Correction debt/Deduction use exact `FinancialCorrectionAuthority.appliedAt`. Refund gross is not Vendor-net: frozen historical commission/VAT component calculation is verified. Missing/conflicting attribution fails closed. Historical source consumption and active RESERVED claims reduce availability; RELEASED history does not consume. Query all outstanding verified source obligations on every target calculation, not only those created in the newest period. No expiry, write-off, manual transfer or source recreation occurs.

Eligible negative sources are ordered by establishment date, then persisted SHA-256 digest of a fixed protocol namespace plus exact typed source identity. This is a category-independent technical order, not lexical source-type priority. It is not regenerated randomly per calculation; residual/release/backfill/cancellation and process restart cannot change it. A detected digest collision fails closed. Positive Credits retain existing whole-source semantics, including Credit-only calculation; no proportional allocation rule is added.

Manual explicit end dates retain existing exact Date interpretation. If absent, capture selection time once after Vendor ownership and persist it as effective cutoff. Financial cutoff never advances during Approval/Recovery. Manual maturity retains current/asOf evaluation; scheduled UTC asOf/cutoff remains unchanged. Apply cutoff to carried source established dates before FIFO. Frozen DRAFTs do not silently append newly accepted ordinary sources.

### Lifecycle and conservation

DRAFT provisionally owns exact applications in the same RC Vendor/source transaction. APPROVED revalidates exact source identity, original amount, establishment date, availability, Credit source line and totals; changes applications and canonical Approval/automatic success atomically in existing S transaction. No bank completion is required. Cancellation releases only its own provisional slices in the existing cancellation transaction. Duplicate Approval/cancellation cannot add consumption or restoration. Finalized target reversal fails closed; no new compensation or approved-history rewriting is authorized.

For negative source `O`: exact historical finalized/applied use `H`, historical RESERVED `R`, live target PROVISIONAL `P`, target FINALIZED `F`, freely available `A` satisfy `O = H + R + P + F + A`, subject to source-specific exact historical reconciliation. RELEASED rows are excluded. Refund Adjustment's original historical counters keep their meaning (`original=applied+remaining`); target-owned amounts are tracked separately and cannot be added twice to historical `applied`. Vendor Debt uses exact claim-linked offsets; no universal aggregate-balance assumption. Credit target application is whole and backed by its existing ACTIVE exact Credit Settlement line; it is not counted twice as a second economic effect.

Zero-payable target Approval is financial closure only. No payout, EFT reference, paidAt or reused R1 cashless record is fabricated. No capacity leaves obligations outstanding.

### Inactive operational boundary and compatibility

`createSettlementMonetaryDraft` is an internal non-routed, non-scheduled production-service entry for controlled local tests. Existing public/manual/scheduler creators keep historical behavior. A live target calculation fences historical preparation for that Vendor with `SETTLEMENT_MONETARY_TARGET_REQUIRES_COMPATIBLE_CONSUMER`; existing vendors without target records retain their behavior. This conservative isolation prevents a historical consumer from double-spending target monetary slices or interpreting target zero/net totals through old payout formulas. Existing payout cancellation may still release its own historical reservations; finalized target applications remain finalized.

An ordinary post-closure Deduction originating from a finalized target Settlement uses the distinct `SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1` authority route and no historical approved-payout coverage. Original approved amounts stay frozen; exact source becomes available to a subsequent eligible target calculation. Existing historical approved/DRAFT/REVIEW/PAID routing remains. DB route/direction/exclusive-economic-effect checks are extended only for this verified target-origin route. No simultaneous old coverage and new source claim is allowed.

Controlled Replacement uses the original target cutoff and exact released predecessor negative-source slices/Credit identities, checks current availability, and retains existing fresh Serializable late-refund bridge. Distinct late refunds remain separately attributable. No new source can join merely because Replacement occurred later.

### Migration and later obligations

Three forward-only focused migrations create the two records and extend existing Correction route/direction guards. All137 original migrations remain unchanged. Candidate bootstrap snapshots/manifests are refreshed using the existing controlled tool for PG16/18; original published snapshots remain preserved in the prior worktree/evidence. Fresh schema and populated historical-record preservation must pass locally. Creating tables/restrict FKs and replacing CHECK/trigger functions requires database DDL locks during later controlled deployment. No production migration is authorized. Roll back application activation first; retain audit/application rows. Do not drop populated target tables or rewrite history as an automatic rollback.

01B3.4 still owes comprehensive historical/in-flight compatibility and adoption proof.01B3.5 must implement compatible payout allocation/execution projections and zero-payable payment-facing representation before removing the conservative legacy-preparation fence.01B3.6 owns authoritative Admin/Vendor visibility: exact original/consuming source, dates/order, cutoff, provisional/finalized/released amounts and residual, components, invoices/payments/audit. No frontend or Logo/tax-netting behavior is implemented here. Global deadlock freedom, production load and provider/legal accounting remain unclaimed. Target is not operationally activated.


## 01B3.4 historical compatibility — inactive foundation

Contract identity is durable, not inferred from amount, date or payment status. `resolveSettlementFinancialContract` reads the exact Settlement and optional `SettlementMonetaryCalculation` extension inside the caller transaction/consistent read snapshot. No extension retains HISTORICAL ownership and the existing payout-side calculation responsibility; it does not mean target finalization. A target extension must match SETTLEMENT_SOURCES_V1, header/application lifecycle, exact Vendor/currency and negative totals. Unknown/inconsistent target metadata rejects; it never falls back to historical. No historical relabeling or conversion is performed. Classification is read-only and grants neither activation nor replay/mutation permission.

| Historical authority | Compatibility meaning |
|---|---|
| Settlement DRAFT | Frozen historical selected lines/cutoff and existing ACTIVE source applications remain; existing Approval/cancellation contract continues. It is not converted. |
| APPROVED, unpaid | Preserve header net/components/attribution. Existing payout-side offsets/Correction coverage may still apply; net must not be interpreted as target execution-only money. |
| DRAFT/REVIEW Payout | Preserve exact selected lines and RESERVED claims; REVIEW does not establish external EFT disposition. No-EFT attestations remain required where applicable. |
| PAID Payout | Preserve paid amount/reference/time, membership, claim FINALIZED history and component evidence. Local synthetic tests are not proof of actual bank transfer. |
| CASHLESS_COMPLETED | Preserve explicit R1 nonbank completion and finalized claims; no paidAt/EFT/reference is manufactured. |
| CANCELLED Settlement/Payout | Preserve audit and lineage. Only the exact owner's permitted applications/claims release. RELEASED history is not consumption. |
| Correction authority/coverage | Whole Credit active ownership and approved-Deduction coverage remain distinct from target slices. Target-origin carry-forward never also creates historical approved coverage. |

For exact eligible negative source O, H is its reconciled historical consumed amount, R its active historical reservation, P/F target provisional/finalized, and A available: O=H+R+P+F+A. ACTIVE legacy Adjustment applications and FINALIZED payout claims are already represented in legacy applied counters; do not add them twice. Debt offsets must match exact FINALIZED claim-linked balance events. Aggregate/unattributed offsets remain UNKNOWN and do not authorize target use. Positive Credit remains whole and bound to its ACTIVE Settlement line. No aggregate balance is a source grant.

Existing historical continuation is distinct from new preparation. The temporary Vendor-level new-preparation scope is retained. A confirmed malformed-history probe showed that RELEASED calculation metadata alone could bypass it. The exemption now additionally requires CANCELLED header and coherent RELEASED applications with matching Vendor/currency. No public writer was shown to create that inconsistent shape, and no payout was executed by the counterexample. `assertHistoricalPayoutFinancialContract` additionally rejects target-selected membership at existing Review/Mark Paid/cashless validation, including legacy no-direct-FK ledger membership and Credit/Deduction/coverage paths. It checks the selected authority, not all other target Settlements of the Vendor. Thus legitimate historical continuation/release can coexist with disjoint target slices. It does not implement a target Payout consumer or permit deliberate historical data fabrication.

Ordinary accepted refund ingestion preserves its exact snapshot/idempotent source across replay/payment-status changes. Frozen historical commission/VAT determine Vendor-net, not gross refund/current rates. The tested unpaid-to-PAID historical route keeps its one Adjustment rather than adding debt on replay; target post-Approval refund creates one outstanding Adjustment and later target consumption. Actual target payment execution remains unavailable until01B3.5; its payment-state handoff must be separately integrated and tested.

01B3.4 adds no migration. All140 migrations remain unchanged. Disposable populated137-migration histories are seeded through preserved historical services, then migrated forward with exact historical row comparisons. Fixtures do not prove every production shape/distribution/duration.

Activation remains prohibited. No drain-first, mixed-mode, per-Vendor/date activation or automatic conversion policy is selected. Before activation: historical/in-flight classifications and unresolved evidence require readiness review;01B3.5 must implement compatible payment-facing authority without double offsets, membership expansion or fictitious cashless payment;01B3.6 must expose attributable balances/history;01C/01D retain integrated migration, deployment and full acceptance. Approved target reversal remains fail-closed. Removing code/schema/fences after target finalization is not automatically a safe rollback: legacy counters alone do not include target applications. Preserve those rows and prevent incompatible execution.

FIFO establishment dates/equal-time digest, explicit-or-captured frozen manual cutoff, scheduled UTC semantics, automatic residual discovery and configured Vendor-specific maturity remain unchanged. No mandatory minimum21-day rule exists. Existing multiple-Return attribution, accounting/Logo, metadata pagination, Recovery and P05 findings remain open in their established scopes.


## 01B3.5 owner payment-unit and grouping approval — target inactive

The owner explicitly approved each target APPROVED Settlement as an indivisible payment unit. A genuine applicable hold on any included allocation pauses that Settlement's whole payment; other independently eligible Settlements remain payable, subject to genuine established Vendor-wide restrictions. No proportional or arbitrary distribution of Settlement-level deductions across order lines is authorized. Ordinary post-Approval monetary adjustments still carry forward and do not alone become payment holds.

Each independently payable Settlement must have its own Payout and its own manual EFT. No multiple-target or mixed historical/target batch is authorized in the future compatible workflow. Existing historical multi-Settlement Payouts retain their original membership and continuation/cancellation rules; no retrospective splitting or conversion is authorized. Order/allocation/item traceability must remain without invented per-item shares. Zero target financial closure does not require an EFT. No route, scheduler or operational target activation follows from this approval.

New historical separate preparation must preserve historical monetary semantics. Source review confirms ordinary preparation calculates one aggregate Vendor Debt deduction against combined eligible capacity, while R1 separately allocates exact claims by approvedAt/ID. The owner subsequently approved oldest-approved currently eligible historical Settlement first for current eligible debt in new separate preparations. Existing source reconciliation remains mandatory; target-approved money is not reduced again. No historical UNKNOWN offset may be reconstructed from amounts or this future allocation policy.


### 01B3.5 compatible payment and banking implementation — local, inactive

The new internal `settlement-payment.service.ts` allocates one whole exact APPROVED Settlement per new Payout. `SETTLEMENT_SOURCES_V1` preparation copies frozen financial components and approved net; REVIEW and manual Mark Paid revalidate identity/current holds without consuming monetary sources again. FINALIZED applications stay finalized after payment cancellation. Zero approved payable returns financial closure without Payout, PAID evidence or EFT. Negative/inconsistent authority rejects. No target route, default preparation path or scheduler was enabled.

New compatible historical payments retain existing monetary calculations, filtered to the exact selected Settlement. Outstanding debt is assigned oldest-approved eligible historical Settlement first, including eligible credit-only approvals. Target-reserved/finalized debt authority is excluded from historical aggregate availability. Old combined Payouts, claims, cashless completion and aggregate UNKNOWN protections retain their existing contract; no historical rows or source attribution are converted. The old public target fence remains; only the internal exact compatible consumer replaces it within its own validated boundary.

The Admin-managed bank beneficiary is an explicit declaration associated with Vendor/IBAN/actor/time/version, never inferred from company name or independently bank-verified. Bank changes are made atomically with masked audit evidence under economic Vendor coordination. IBAN validation normalizes whitespace/case, checks registered country structure/length and MOD97 using SWIFT IBAN Registry release103. This proves structural validity, not account existence/ownership or currency acceptance. Restricted provisioning requires no bank data. Local inactive→active requires valid IBAN plus existing shipping/integration checks; REVIEW additionally requires attributable beneficiary. Trusted seed/direct database writes remain outside the operational activation guard. Bank removal does not automatically suspend sales.

Settlement calculation/Approval, automatic/Replacement owners, FIFO, cutoff, source consumption and Vendor-specific maturity remain bank-independent. There is no mandatory minimum21-day floor. Product Panel external release is manually controlled by the owner after successful Dashboard onboarding; no Product Panel banking gate or universal external-commerce prevention is claimed. Preserve `/internal/availability/disable-variant` unchanged.

Successful compatible REVIEW freezes destination, exact financial membership and capture provenance on `SettlementPaymentAllocation`. Later unrelated contact/legal edits do not create a destination mismatch; actual effective IBAN/beneficiary change blocks ordinary Mark Paid without redirecting or rewriting the snapshot. REVIEW cancellation requires explicit no-EFT attestation; it releases payment allocation only, retains original destination/history and permits legitimate repreparation. Unknown EFT grants no cancellation/replay authority.

The owner separately approved explicit active-Admin reconciliation when EFT was already sent to frozen A and the profile later changed to B. The Admin must attest execution to frozen A, exact amount/currency, bank reference and written reason. That evidence and original Payout completion are atomic. This does not authorize redirecting or sending again. PAID here records Admin-attested synthetic/manual execution, not independent bank confirmation.

The owner superseded the former bank-identifier evidence gate: mandatory trimmed reference text is an application-level safety identity for new compatible Mark Paid; do not claim global bank uniqueness and do not request another receipt. A database unique constraint covers compatible references; compatible and existing manual completion owners also coordinate exact reference text, reject reuse of a compatible claim, and compatible completion rejects an already-paid historical reference. Historical records are not backfilled. Counts/amounts/dates/actor remain mandatory under applicable contracts. Actual target EFT amount is retained in immutable completion evidence and allocation, not the existing R1-only `eftAmountMinor` field.

Admin-only Payout detail can return `compatiblePayment` with exact Settlement/contract/amount, frozen destination/provenance and cancellation evidence. List/Vendor projections do not gain full banking instructions. Historical detail never reconstructs a destination from current profile. 01B3.6 must integrate appropriate authorized views/actions and preserve these distinctions; no workspace redesign was started here.

New local PG16/18 acceptance covers 2640, exact Credit200+capacity3000−Adjustment880−Debt100=2220, residual220, selected400 then88, historical1000→900, oldest historical debt allocation including credit-only authority, frozen destination changes/reconciliation, concurrent reference ownership, current restrictions and actual ordinary-refund DRAFT/REVIEW/PAID continuity. Prior target Correction carry-forward/FIFO/cutoff and historical compatibility evidence remain applicable; they are not reported as new runs. Local migration, runtime and full failure dispositions are retained under `FIN_HOTFIX_01B3_5_PAYOUT_SEPARATION/post-audit-resume-20261210`.

FIN-DESIGN-011 remains OPEN for integrated visibility/adoption and operational validation. Production installation/activation, final integrated acceptance, approved-target reversal, multiple-Return attribution, metadata pagination, Logo/accounting/provider requirements, recovery limitations and P05 remain separate. No commit, release or production acceptance is inferred.


### R01A — complete historical pending Refund Adjustment evaluation (local correction)

R01 confirmed that the historical pending financial query's default 100 candidate cap affected preview, DRAFT membership, canonical Approval and ordinary payment-facing authority. The isolated 150-source example approved/prepared 10,000.00 TRY instead of 5,000.00 TRY despite 20,000.00 TRY capacity and 15,000.00 TRY applicable obligations. Synthetic completion was reachable; production exposure and actual affected payments remain UNKNOWN.

R01A removes only the `take` from `previewPendingRefundAdjustmentApplication`'s pending financial query. Vendor/currency, PENDING/PARTIALLY_APPLIED, positive remaining and `createdAt ASC` order remain. Existing DRAFT processing, RESERVED subtraction, FINALIZED-in-counter interpretation, partial consumption, conditional writes, conservation, Approval and payment contracts remain unchanged. No new equal-time priority or target ordering is introduced. Complete pending count/amount precedes capacity selection; the informational net-after-pending value can be negative and is not executable payment authority. It is not a reservation-adjusted aggregate.

The separate diagnostic exclusion sample remains bounded by the existing `limit`/default 100. Its categories are sampled diagnostic evidence, not complete financial counts or authority. The existing Admin application-preview endpoint's `limit` now affects only this diagnostic sample; it cannot truncate financial records/counts/amounts. No record-display pagination or other audit remediation is included.

Direct retrieval adds linear candidate materialization; existing source coordination already locks all applicable pending parent rows. There is no replacement financial cap or new batching policy. Fresh PostgreSQL 16.15/18.3 correction validation covers 99/100/101/150 sources (nets 10,100/10,000/9,900/5,000 TRY), reserved-window net 15,000 TRY, capacity 5,050 partial 51 applications, mixed historical/R1/target completion and release, and 350-source workload observations. Local observations are not production performance acceptance. Historical paid records are not rewritten. Full results and failures are retained in `FIN_HOTFIX_01B3_6_R01A_HISTORICAL_REFUND_ADJUSTMENT_AUTHORITY_CORRECTION`.

F06 is locally corrected but remains open for independent R01B acceptance. All other Record Display Limitations Audit findings remain open, including F01–F05. No R01B, historical remediation, target activation, R02 or WP5–WP7 work is authorized or completed here.


## 01C local candidate — direct refund ownership

The accepted refund ledger, original SALE, economic Vendor and normalized evidence identify a single financial obligation. For an independently outstanding signed historical refund, retain the original REFUND line and header. Use the existing frozen payable effect. An exact fully covered SALE/refund pair in the same selection can remain signed ordinary membership. A nonnegative historical approval already incorporating a refund retains that membership. The direct application never adds a second Debt or Adjustment.

Use the frozen cutoff, establishment time and existing typed FIFO tie-break. An eligible direct source competes for remaining capacity with other negative sources. Preview is read-only. DRAFT reserves a slice and Approval revalidates and finalizes it. Cancellation releases only the predecessor's provisional amount. Qualified Replacement must reuse the exact released slice. A finalized application survives payment cancellation.

Original = historical consumption + target finalization + outstanding. Available = outstanding − historical reservation − target provisional amount. Released amounts are history only. No earnings means no refund-only target DRAFT. At TRY 5.00, a TRY 8.80 refund leaves TRY 3.80 outstanding and zero payable. The next TRY 20.00 yields TRY 16.20. With TRY 20.00 initially, the approved and prepared amount is TRY 11.20. Zero closure creates no Payout or EFT evidence.

The single additive migration 20261210120000_direct_refund_monetary_application extends the five-way exclusive parent check and the typed reference to FinanceLedgerEntry. It preserves the nonnegative base, inherited 141 migrations and existing rows. No backfill is required.

### 01C local historical Adjustment compatibility

The owner authorized one historical exception for Sporjinal Adjustment cmql9ifdy000bbd3n3kamvc5d. Its verified insertion timestamp 2026-06-19T18:28:36.839Z is an explicit historical establishment basis. The original refund ledger, approved SALE, signed application, synchronized refund line and retained webhook digest must match the pinned evidence. The source retains its original identity. Its 299792 minor units include 262400 already assigned to a historical DRAFT and 37392 remaining. No accepted snapshot is synthesized. The original rule for current Refund Adjustments, Debt and Corrections continues to apply.

For this exact Adjustment only, a null original Order currency requires the pinned processed orders/create event. The stored and recomputed digest must match the pin. The external Order ID, order currency, shop-money currency, single original line identity, shop-money price and TRY 3,399.00 amount must agree. The original refund event and all prior ownership requirements remain mandatory. An explicit conflicting currency, a missing event or altered evidence fails closed. The null field stays intact. The proof is recorded with the source and checked again at Approval.

Settlement composition and financial inspection distinguish signed historical DRAFT and approved ownership from positive available capacity. A proven fully owned Adjustment can have zero available capacity without an accepted capture. A released amount must qualify again before use. The historical split is already included in the applied subtotal. The ordinary payout claim lifecycle retains its original evidence requirements. Target source slices preserve the historical basis and use the existing cutoff, typed order key, reservation, Approval and exact payment rules.

This is local candidate behavior. The exact test Order #1001 has a separately authorized offline correction. No production execution is authorized by this change. Retain the controlled stop-before-start deployment requirement.

### 01C one-time test Order #1001 disposition

The only permitted data correction is the exact set in order-1001-scope.ts. The procedure in order-1001-correction.ts requires the original Order and both economic owners, exact parent and line identities, signed minor-unit amounts, an active Admin, a fresh preflight digest and independent no-EFT evidence for each existing DRAFT batch. It is an offline operation with no route, worker or startup invocation. It does not create financial sources or recalculate genuine financial authority.

The original seed records refund-sporjinal-1001 as pending and refund-yalispor-1001 as processed. The offline procedure requires those exact statuses and rejects unexpected webhook, job or outbound refund activity. It records each original refund identity and status in the audit event. The disposition retires only the test financial authority. It leaves both refund records intact and performs no customer refund.

One Serializable transaction coordinates both Vendors, validates all linked facts, archives the original test membership, cancels the two specific Adjustments, removes the test-only application and five active membership lines, and voids the four original ledgers. Only the exact mixed headers and affected snapshot fields change. The original signed evidence remains recorded in the two ADJUSTMENT_CANCELLED events. Both approved headers retain status and approval evidence. All 43 remaining memberships, the unrelated TRY 3,027.38 reservation and the separate TRY 675.30 slice are preserved. The independent before and after ownership digests must match.

Current eligibility ignores the retired pairs only with exact evidence. Replays use the same operation identities. A missing or conflicting marker fails closed. No ordinary cancellation, reversal, Approval, payment or monetary policy is extended. Do not execute against production without the separately authorized procedure, verified backup, independent transfer evidence and a stopped old backend.
