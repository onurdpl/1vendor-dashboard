# API Contracts

This document describes the backend contract expected by the current frontend.
The frontend currently uses mock transport in local/demo mode, but the same route and data shapes are intended for a real backend later.

## Authentication and Session Assumptions

- The frontend sends an `Authorization: Bearer <token>` header when a session token exists.
- The backend is responsible for validating the token.
- The frontend also sends `X-Vendor-Id` as a contextual hint for the current selected vendor.
- The backend must not trust `X-Vendor-Id` blindly.
- The backend must derive the allowed vendor scope from the authenticated user/session.
- If the authenticated session is invalid or missing, the backend must return `401 Unauthorized`.

## Vendor Scoping Rules

- Vendor access is a backend enforcement concern.
- Vendor users must only read data for their own vendor.
- Admin users may access vendors they are allowed to access.
- Cross-vendor access must not leak data.
- If a resource belongs to another vendor, the backend should return `403 Forbidden` or `404 Not Found` consistently across the API.
- The frontend treats cross-vendor access as unavailable data, not as a different UI flow.
- Allocation records include:
  - `originalVendorId`: mapped from Shopify variant/product metafield.
  - `assignedVendorId`: operational owner responsible for fulfillment/shipping.
- Assigned vendor owns fulfillment responsibility and can report allocation blocking issues.
- Current compatibility field `vendorId` aliases `assignedVendorId`.

## Role and Permission Rules

- The frontend already models roles and permissions for:
  - `admin`
  - `vendor`
  - `support`
  - `finance`
- The backend should use its own authorization source of truth, but it must align with the frontend’s route and action expectations.
- Route-level access is currently expected for read-only pages.
- Action-level permissions are expected for write operations and operational actions.
- The backend must apply permission checks server-side even if the frontend hides or disables actions.

## Error Conventions

- `401 Unauthorized`
  - Session missing, expired, or invalid.
  - The frontend treats this as a logout/session reset case.

- `403 Forbidden`
  - Authenticated user does not have permission for the requested operation or vendor scope.

- `404 Not Found`
  - Resource does not exist, or the backend intentionally hides cross-vendor resources behind not-found semantics.

- `5xx` or network failures
  - Unexpected server failures or infrastructure issues.

## Implied Endpoints

### Finance Transactions exact relationship scope (backend read contract)

`GET /finance/transactions` accepts at most one of `localOrderId`, `sourceShopifyOrderId`, `refundRecordId`, or `sourceShopifyRefundId` as an optional exact reference filter. `localOrderId` is `ShopifyOrder.id`; `sourceShopifyOrderId` is the external Shopify Order ID. `refundRecordId` is `RefundRecord.id`; `sourceShopifyRefundId` is the external Shopify Refund ID. Multiple reference parameters, empty values, and invalid values return 400. Unknown or foreign references return an empty page without exposing the record.

The selected authorized Vendor's active ledger rows are filtered before the existing search, status, category, workflow, and 100-row keyset pagination. Order scope follows the ledger's allocation to the local Order; ledger `vendorId` remains the historical economic ownership boundary. Refund scope includes only refund ledgers with an exact, valid persisted `RefundEvidenceSnapshot`; sale rows that merely display a refund reference and legacy refund rows without such evidence are excluded. Reference type and value bind the continuation cursor. Requests without a reference retain the existing contract. Display order numbers and untyped Support snapshot references are not resolved by this contract.

The Finance Transactions page accepts `/finance?localOrderId=...`, `/finance?sourceShopifyOrderId=...`, `/finance?refundRecordId=...`, or `/finance?sourceShopifyRefundId=...` for the corresponding typed collection. It shows the active scope and separate matching rows; clearing the scope restores the ordinary list. The existing `/finance?ledgerId=...` exact-record link remains separate. Legacy `orderId`, `refundId`, display order numbers, and untyped Support references retain their previous loaded-record behavior; they are not converted into typed relationship filters.

The current frontend directly or indirectly expects the following read endpoints:

- `GET /orders`
- `GET /orders/workflow-summary`
- `GET /orders/:orderId`
- `GET /admin/orders/:shopifyOrderId` (admin operational view)
- `GET /returns`
- `GET /returns/:returnId`
- `GET /finance`
- `GET /automation`

No write endpoints are currently wired in the frontend, but future write actions are expected to follow the same auth, vendor, and permission rules.

Backend-only integration skeleton endpoints also exist for future Shopify ingestion:

- `POST /webhooks/shopify/orders-create`
- `POST /webhooks/shopify/orders-paid`
- `POST /webhooks/shopify/orders-cancelled`
- `POST /webhooks/shopify/refunds-create`
- `POST /webhooks/shopify/returns-request` (pending-return ingestion path)
- `POST /webhooks/shopify/returns-approve` (lifecycle status update)
- `POST /webhooks/shopify/returns-decline` (lifecycle status update)
- `POST /webhooks/shopify/returns-close` (lifecycle status update)
- `POST /webhooks/shopify/returns-cancel` (lifecycle status update)
- `POST /webhooks/shopify/fulfillments-create` (inbound fulfillment sync)
- `POST /webhooks/shopify/fulfillments-update` (inbound fulfillment sync)
- `POST /webhooks/shopify/fulfillment-events-create` (inbound delivery/event sync)
- `POST /webhooks/shopify/fulfillment-orders-cancelled` (inbound fulfillment cancellation sync)

`POST /webhooks/shopify/orders-create` keeps its synchronous contract by default. When the default-disabled `SHOPIFY_ORDERS_CREATE_ASYNC_ACK_ENABLED` flag and the executor are both enabled, a new delivery returns `202` only after the webhook envelope and immediately-due executor enrollment are committed atomically. Durable intake failure returns retryable `503`. Duplicate `PROCESSED`, enrolled `RECEIVED`, `PROCESSING`, and retry-scheduled `FAILED` events return state-aware `202` outcomes; terminal or legacy unenrolled events return `202` needs-attention without being silently enrolled.
- `POST /fulfillments/:allocationId/tracking`

Admin Vendor Reject refund review also exposes authenticated, admin-scoped `POST /admin/orders/:shopifyOrderId/allocations/:allocationId/shopify-refund-preview` and `POST /admin/orders/:shopifyOrderId/allocations/:allocationId/shopify-refund`. The request keeps `refundShipping` non-authoritative: the backend decides order-level pre-shipment eligibility. Preview separates product refund, customer checkout shipping refund, and Shopify-suggested total. Execution acquires the durable order shipping claim, reads Shopify's current refundable shipping immediately before submission, and maps Shopify `suggestedTransactions`; it does not accept an operator-entered shipping amount.

Webhook processing lifecycle states:
- `RECEIVED`: webhook envelope persisted.
- `PROCESSING`: ingestion/recovery execution started.
- `PROCESSED`: ingestion completed successfully.
- `FAILED`: ingestion failed with explicit `errorMessage`.

## Endpoint Contracts

### GET /orders

- Purpose: return the current vendor’s order list.
- Required auth: yes.
- Vendor scoping rule: only orders for the authenticated user’s allowed vendor scope may be returned.
- Expected success response shape: `OrderSummary[]`.
- Optional `workflow` query values are `all`, `awaitingShipment`, `shipmentReview`, and `trackingMissing`; omitted `workflow` is equivalent to `all`.
- Optional validated list filters: `allocationStatus` (`active`, `pending_reassignment`, `vendor_blocked`, `fulfilled`), `fulfillmentStatus` (`Pending`, `Processing`, `Partially Fulfilled`, `Fulfilled`), `shippingStatus` (`Awaiting Shipment`, `Label Created`, `In Transit`, `Delivered`), `blocked` and `trackingMissing` (`true` or `false`). Unknown values return `400`. Filters combine with workflow and text search within the authorized Vendor scope before offset pagination. The response remains an array; clients can request 101 rows to detect a next page while displaying 100.
- Fulfillment/shipping filters match the existing normalized display labels, including cancellation evidence. This may require bounded server-side scans across the authorized history; an absent match is returned only after that history is exhausted. The `blocked` filter excludes cancelled orders. `trackingMissing=true` reuses the authoritative tracking-missing workflow predicate. The workflow summary counts remain global and are not counts for combined filters.
- `all` preserves historical visibility, including allocations with an authoritative full-refund terminal fact.
- Forward workflow modes exclude allocations with an authoritative full-refund terminal fact before `limit`/`offset` pagination. `shipmentReview` intentionally shares the current `awaitingShipment` predicate.
- Unsupported `workflow` values return `400 Bad Request`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` if the session is authenticated but not permitted for the vendor scope or route.
- Expected `404` behavior: not typically used for collection requests, unless the backend intentionally obscures access.
- Order records are vendor-scoped views of Shopify source orders and must include a vendor-safe internal order id.
- Fulfillment and shipping fields are vendor-scoped too; vendor allocations may have different fulfillment states for the same Shopify order.
- Backend implementation note: route is protected by auth + vendor access middleware, and scoped by backend-resolved vendor context (`request.vendorContext.vendorId`).

### GET /orders/workflow-summary

- Purpose: return authoritative aggregate counts for the current vendor’s order workflows.
- Required auth: yes.
- Vendor scoping rule: count only allocations for the authenticated user’s allowed vendor scope.
- Expected success response shape: `{ all: number, awaitingShipment: number, shipmentReview: number, trackingMissing: number }`.
- `all` includes allocations with an authoritative full-refund terminal fact; the three forward-work counts exclude them through the same predicates used by `GET /orders?workflow=...`.
- Counts are unpaginated and do not expose customer data.

### GET /orders/:orderId

- Purpose: return a single order detail record.
- Required auth: yes.
- Vendor scoping rule: only return the order if it belongs to an allowed vendor.
- Expected success response shape: `OrderDetail`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` if the user is authenticated but not allowed to access the vendor scope.
- Expected `404` behavior: return `404 Not Found` when the order does not exist or when the backend hides cross-vendor resources.
- Backend implementation note: in current vendor-scoped query semantics, cross-vendor order ids resolve to `404` after vendor context is validated.
- Detail records should expose `sourceShopifyOrderId`, `sourceShopifyOrderNumber`, `vendorId`, and vendor-allocated `lineItems` so the frontend can show the current vendor slice only.
- Detail records should also expose vendor-scoped fulfillment/shipping metadata such as `fulfillmentStatus`, `shippingStatus`, `trackingNumber`, `carrier`, and `estimatedDelivery` when available.
- Fulfillment actions belong to the assigned vendor only. Suggested action state fields include `fulfillmentActionState`, `fulfillmentActionAvailable`, `shipmentCreatedAt`, `shipmentUpdatedAt`, `fulfilledAt`, and `fulfilledByVendorId`.
- In the assigned-vendor model, vendor-facing order endpoints should scope by `assignedVendorId`.
- Allocation workflow fields include `allocationStatus`, `cancellationReason`, `reassignmentRequired`, and optional `assignmentBlockedAt`.
- Allocation records should include `assignmentHistory` for auditability (`assigned`, `vendor_blocked`, `reassignment_requested`, `reassigned`).
- Vendor-block presentation uses raw `allocationStatus === VENDOR_BLOCKED` as the blocked-state authority. The optional displayed block time is the latest valid recorded `vendor_blocked` history timestamp. A missing timestamp means the block time is unavailable; it must not be presented as "Not blocked", and order/allocation create or update times must not be substituted.
- Assignment-history actor authority is presentation-only metadata derived from known action writers (vendor, admin, or system). An actor ID alone does not establish admin authority, and a missing actor ID does not establish system authority. Unknown or legacy actions use an unavailable/unknown actor presentation.
- These timestamp and actor labels have no workflow authority and do not change allocation, reassignment, fulfillment, or finance behavior.
- Vendor-reported blocking reasons may include `out_of_stock`, `vendor_cancelled`, `damaged_inventory`, or `fulfillment_issue`.
- Blocked allocations (`vendor_blocked`, `pending_reassignment`) must not allow fulfillment execution until reassignment or recovery.

### GET /admin/orders/:shopifyOrderId

- Purpose: return a full operational Shopify order breakdown across vendor allocations.
- Required auth: yes.
- Vendor scoping rule: admin-only access; vendor users must not receive cross-vendor allocation graphs.
- Expected success response shape: `ShopifyOrderBreakdown`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` for authenticated non-admin users.
- Expected `404` behavior: return `404 Not Found` when the Shopify order does not exist.
- Response should include:
  - source Shopify order metadata
  - all vendor allocations for that source order
  - per-allocation fulfillment/shipping status
  - reassignment workflow fields (`reassignmentRequired`, candidate vendors, notes, and audit fields when present)
  - assignment history entries with actor, role, reason, and timestamps
  - per-allocation tracking metadata
  - optional per-allocation `sopyoShopifySync` durable technical state (`status`, bounded `conflictReasonCode`) when a Sopyo shipment intent exists; local carrier/tracking remains independent of Shopify confirmation
  - per-allocation refunded items and totals when present
  - structured order-level `customerRefundCompletion` with canonical statuses for no verified monetary refund, verified partial customer refund, verified full customer refund, or unresolved evidence
  - order-level `refundWebhookStatus` from the newest exactly related `refunds/create` `WebhookEvent`, or `null` when no such stored event is observed
- `customerRefundCompletion` is derived from a live canonical Shopify refund/order read. Local refund records and refunded line items remain descriptive and cannot independently authorize full-customer-refund completion.
- Missing, unavailable, or conflicting canonical completion evidence fails closed and must not be presented as a completed customer refund.
- Backend implementation note: route is auth-protected and admin-only; authenticated vendor users receive `403`.
- Missing Shopify orders return `404`.

### GET /admin/operations

- Purpose: return admin operations queue items aggregated from allocations, fulfillment, and return/refund state.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: `{ summary, items }`.
- Pagination: supports `limit` and `offset`; consumers must not treat one returned page as the complete queue when summary/count values exceed the returned `items.length`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` for authenticated non-admin users.
- Expected `404` behavior: not used for this route.
- Optional filters:
  - `type=vendor_blocked`: returns only Vendor Blocked allocation queue rows.
  - `type=vendor_blocked&scope=active`: returns unresolved Vendor Blocked rows. Omitting `scope` preserves this behavior.
  - `type=vendor_blocked&scope=resolved`: returns historically resolved Vendor Blocked rows with an authoritative total. Resolved rows do not contribute to the active `summary.vendorBlocked` count.
  - `scope` is only valid with `type=vendor_blocked`; unsupported combinations return `400`.
  - Unsupported `type` values return `400`.
- Queue item semantics:
  - `pending_reassignment`: allocation requires reassignment (`reassignmentRequired` or pending reassignment status)
  - `vendor_blocked`: allocation blocked by vendor state
  - `awaiting_shipment`: allocation in shipping wait state
  - `refund_attention`: return/refund records requiring review
- Count semantics: queue and summary counts are generated attention rows and are not guaranteed to be unique business incidents.
- Filtered pagination semantics: when `type=vendor_blocked` is supplied, the selected active/resolved scope is filtered before pagination, `summary.total` represents matching rows in that scope, and returned `items` contain only Vendor Blocked rows. Without `type`, the endpoint preserves the mixed queue behavior and mixed `summary.total`.
- Vendor Blocked full-list UI behavior: the Operations Control Center uses `type=vendor_blocked` with `limit` and `offset` so Previous/Next page through Vendor Blocked rows rather than mixed queue rows.

### GET /admin/operations/attention

- Purpose: return the admin Operations Control Center attention projection.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: `OperationsAttentionDashboard`.
- Dashboard section semantics:
  - `sections[].items` are capped preview rows; `sections[].count` is the generated active row count for the section.
  - Recommendations and vendor risk rows are preview summaries, not exhaustive inventories.
  - `recentActivity` is projected operational activity, not an immutable audit history.
- Vendor Blocked preview limitation: the attention projection is derived from a capped Operations queue projection; the full-list panel should use `GET /admin/operations?type=vendor_blocked` for filtered pagination and total counts.
- Support section full-list behavior: the standalone Support attention table must use `GET /admin/support/tickets?attention=true` for authoritative unresolved-ticket pagination. Support rows may still appear in this projection for the unified queue and summary cards, but projection counts must not be treated as the standalone Support table total.
- Count semantics: dashboard summary and section counts are generated attention rows and are not guaranteed to be unique business incidents.

### GET /admin/support/tickets

- Purpose: return admin support tickets. Without `attention=true`, the route preserves the existing Support workspace list behavior and returns a `SupportTicket[]`.
- Required auth: yes.
- Vendor scoping rule: admin-only route; authenticated vendor users receive `403`.
- Optional attention mode:
  - `attention=true`: returns the authoritative Operations Support attention page instead of the legacy array response.
  - Supported pagination parameters in attention mode: `limit`, `offset`.
  - Unsupported `attention` values return `400`.
- Attention response shape: `{ generatedAt, total, limit, offset, sort, items }`.
- Attention qualification semantics: unresolved support ticket statuses only: `OPEN`, `IN_REVIEW`, `WAITING_FOR_VENDOR`.
- SLA and severity semantics: each returned row includes canonical Support SLA state derived by the Support module. Severity is `critical` when the SLA is overdue or the ticket priority is `high`; `warning` when the ticket is at least 24h old or still `OPEN`; otherwise `info`.
- Filtering/count/pagination order in attention mode:
  1. filter unresolved SupportTicket rows in the database;
  2. calculate `total` from that same unresolved population;
  3. sort deterministically by `updatedAt asc`, then `id asc`;
  4. apply `offset`;
  5. apply `limit`.
- Total semantics: `total` is the complete matching unresolved support-ticket count, not the current page count, all support tickets, or a projection cap.
- Sort order: `updatedAt_asc_id_asc`, oldest waiting ticket first with stable id tie-breaker.
- Page-size limits: `limit` and `offset` use the repository pagination resolver. The default attention page size is 20 at the Operations UI call site, and the backend resolver caps `limit` at the repository maximum.
- Action route: each attention item includes `destinationPath: /admin/support/:ticketId`.
- Backward compatibility: existing admin Support workspace calls without `attention=true` continue to use the existing array response.
- Projection distinction: `/admin/operations/attention` can still include Support preview/projection rows for unified queue and summary context; `GET /admin/support/tickets?attention=true` is the authoritative standalone Support full-list source.

### GET /admin/diagnostics/webhooks

- Purpose: return admin-only webhook receipt and ingestion visibility for operational debugging.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: `{ summary, events }`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` for authenticated non-admin users.
- Response semantics:
  - `summary.total`: total persisted webhook envelopes
  - `summary.received`: events still in received state
  - `summary.processed`: events successfully processed
  - `summary.failed`: events that failed verification-side or ingestion-side processing
  - `summary.duplicates`: currently `0` in persisted diagnostics because duplicate deliveries are ignored before a second event row is created
  - `summary.needsAttention`: failed or operationally blocked events that need admin review
- Event fields include:
  - `id`
  - `topic`
  - `shopDomain`
  - `shopifyWebhookId`
  - `eventId` (same Shopify webhook delivery id when available)
  - `idempotencyKey`
  - `payloadHash`
  - `status`
  - `processingStatus`
  - `receivedAt`
  - `processedAt`
  - `errorMessage`
  - `lastErrorSummary`
  - `duplicate`
  - `payloadAvailable`
  - `replayEligible` / `replayBlockedReason`
  - `recoverEligible` / `recoverBlockedReason`
  - `recommendedAction`
  - `affectedEntities` with safe hints for Shopify order, return, refund, fulfillment, and vendor when inferable

### GET /admin/diagnostics/webhooks/:webhookEventId

- Purpose: return safe persisted diagnostics metadata for one webhook event.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: webhook event metadata plus `payloadHash`, `status`, `errorMessage`, timestamps, replay/recover eligibility, recommended action, safe affected entity hints, and `relatedShopifyOrderId` when inferable.
- Expected `404` behavior: return `404 Not Found` when the webhook event does not exist.
- Raw payload note:
  - newer webhook events persist `rawPayload` for replay support
  - diagnostics detail does not return full raw payload by default
  - detail may return a truncated `payloadPreview` for operator context
  - response includes `payloadAvailable` so admin tooling can fail clearly before replay
  - secrets and webhook signing material are never returned

### GET /admin/diagnostics/orders/:orderNumber/state

- Purpose: power the permanent DIAG-ORDER-1 Admin Order State Inspector with one read-only, explicit-order lifecycle view.
- Product position: Tier-1 Operational Tool and the first-stop source for production order incident investigation.
- Required auth: yes; admin-only. Authenticated vendor, support, and finance roles receive `403 Forbidden`.
- Accepted identifier: repository-supported order number or identifier, including `1108` and `#1108`.
- Expected `404` behavior: `{ "message": "Order not found." }` when no local `ShopifyOrder` matches.
- Response sections:
  - safe order identity and persisted local Shopify state
  - vendor allocations and order-state shipping eligibility
  - source-specific Shopify return requests, refund-derived return evidence, and refund records
  - order/allocation-scoped finance ledgers, settlement/payout/paid evidence, and FinanceEvents
  - sanitized operational signals, chronological webhook history, and safe executed current-state repair history
  - deterministic frontend projection reasons, current-state summary, and read-only repair readiness
- Safety rules:
  - no live Shopify or shipping-provider call
  - no mutation, repair, replay, or reconciliation execution
  - no raw webhook payload, request/response snapshot, HMAC material, token, provider credential, bank/payment reference, customer PII, or full address
  - webhook history, repair history, operational signals, and finance events have fixed maximum result limits
- Inspection remains read-only. When this route returns `404 Order not found`, the admin Recovery Center may offer the separate current-state repair workflow for that same explicit identifier.

### POST /admin/diagnostics/shopify/terminal-current-state-repair/execute

- Purpose: create missing allocation-scoped full-refund terminal facts for one exact local Shopify order after fresh canonical verification.
- Required auth: admin-only. Cookie-authenticated requests retain the shared CSRF requirement.
- Request: `{ "orderIdentifier": "#1128", "execute": true }`. Literal `execute: true` and exactly one numeric Shopify order ID or `#` order number are required.
- Required flags: `FULL_REFUND_CURRENT_STATE_REPAIR_WRITE_ENABLED=true` and `FULL_REFUND_TERMINAL_WRITER_ENABLED=true`. The dedicated repair-write flag defaults to `false`.
- Each fact-absent allocation is evaluated independently through the existing immutable writer with `verificationSource=current_state_repair`. Existing facts are returned as `ALREADY_TERMINAL` without replacement.
- Response counters: `scanned`, `candidateAllocations`, `created`, `alreadyTerminal`, `doesNotQualify`, `indeterminate`, `conflict`, and `errors`, plus sanitized allocation-level outcomes.
- Execute persists one non-retrying `RECONCILIATION` OperationalJob with operation discriminator `terminal_current_state_repair` and sanitized identities/counts.
- The only commerce-domain mutation authorized by this endpoint is `AllocationFullRefundTerminalFact` creation. It performs no refund, return, finance, raw allocation lifecycle, shipment, fulfillment, Shopify, or provider mutation.
- It supports no batch, lookback, scheduler, automatic retry, or historical backfill.
- The separate `/terminal-current-state-repair/dry-run` endpoint remains write-incapable and rejects write intent.

### POST /admin/diagnostics/shopify/order-repair

- Purpose: reconstruct exactly one missed Shopify order from current canonical Shopify state without replaying a historical webhook payload.
- Required auth: yes; admin-only. Authenticated vendor, support, and finance roles receive `403 Forbidden`.
- Request body:
  - `orderIdentifier`: required single numeric Shopify order ID or `#` order number
  - `execute`: optional boolean; omission or `false` is dry-run, and only `true` permits mutation
- The Recovery Center `Order number` field accepts `1105` or `#1105` and sends the canonical order-name form `#1105`. Numeric Shopify legacy IDs remain available through the backend/API contract and are not mixed into this operator field.
- Bulk/range/date input is unsupported.
- Dry-run response includes `repairSource`, `repairTimestamp`, `dryRun: true`, `executed: false`, and a safe planned summary. Dry-run performs no database or audit write.
- Recovery Center operator flow: inspect one order, run dry-run, review canonical identity/local state/planned mutations/warnings, then use a separate explicit confirmation before sending `execute: true`.
- Execute behavior:
  - fetch canonical order, refund, and return snapshots before mutation
  - validate seller/SKU/vendor/finance-profile mapping and snapshot completeness
  - create missing local order, line items, allocations, and sale ledgers directly from canonical current state
  - apply existing refund, return, and canonical full-order cancellation lifecycles in one transaction
  - write a safe reconciliation job and operational signal; no raw Shopify payload is retained
  - roll back commerce and finance repair records if any step fails
- The response summary reports `ShopifyOrder`, allocation, and finance as `Created` or `Existing`, plus cancellation/refund/return application, warnings, and skipped state.
- Expected errors:
  - `400 invalid_order_identifier` for missing, malformed, range, or bulk-like input
  - `404 shopify_order_not_found` when Shopify has no exact order
  - `409 repair_preflight_failed` for unsafe/incomplete mapping or unsupported current state
  - `409 repair_transaction_failed` when execution rolls back
  - `502`/`503` for unavailable or incomplete Shopify Admin current-state evidence

### GET /admin/diagnostics/sync-events

- Purpose: return a consolidated admin-only diagnostics feed across webhook ingestion and fulfillment sync state.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: `{ items }`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` for authenticated non-admin users.
- Item shape includes:
  - `id`
  - `type`
  - `severity`
  - `title`
  - `description`
  - `relatedWebhookEventId`
  - `relatedShopifyOrderId`
  - `relatedAllocationId`
  - `status`
  - `createdAt`
- Current item sources:
  - failed webhook ingestion events
  - seller-info / SKU / vendor resolution failures surfaced through webhook errors
  - fulfillment sync failures
- Duplicate delivery note:
  - duplicate deliveries are accepted with `202 duplicate_ignored`
  - duplicates are not currently stored as separate webhook-event rows
  - duplicate visibility in this phase is response-level and idempotency-key-level, not a separate diagnostics item

### GET /admin/diagnostics/reconciliation

- Purpose: return an admin-only reconciliation view for stuck or failed operational sync state.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: `{ summary, items }`.
- Summary includes:
  - `stuckReceived`
  - `processingReviewRequiredCount`
  - `failedWebhooks`
  - `fulfillmentSyncFailures`
  - `missingPayload`
  - `staleAllocations`
  - `scheduledReconciliationJobs`
  - `missingShopifyOrders`
  - `total`
- Item shape includes:
  - `id`
  - `type`
  - `severity`
  - `title`
  - `description`
  - `relatedWebhookEventId`
  - `relatedShopifyOrderId`
  - `relatedAllocationId`
  - `status`
  - `createdAt`
  - `suggestedAction`
  - `payloadAvailable`
- Active `shopify_order_missing_local` items additionally expose the Shopify order name, Shopify creation time, and first detection time from safe signal metadata.
- Threshold-aged `orders/create` events that remain `PROCESSING` are evaluated request-by-request and projected as `processing_review_required` items. An unexpired lease is excluded even when `receivedAt` is old; expired and legacy no-lease work remains supervised after the 15-minute threshold. The review is diagnostic-only and never authorizes replay, retry, reset, event/job mutation, or repair execution.
- Processing-review items expose only safe evidence: deterministic signal and webhook-event IDs, Shopify webhook ID, safe order number/ID, received time/age, retained-payload availability, processing generation, attempt/max-attempt counts, lease expiry/state, executor-enabled state, latest linked job status/timestamps/retry count, local commerce classification, allocation count, and sale-ledger count. `OperationalJob` suppression authority is always false. Raw payload and customer data are not returned.
- Current-State Repair dry-run may return `summary.executionBlocked=true` with `summary.executionBlockedReason=active_shopify_order_intake`. Execute rechecks this condition and local plan assumptions inside the shared order-locked transaction and returns `409` when a fresh dry-run is required.
- The processing-review signal resolves when its webhook event leaves `PROCESSING`, or when a completed, executed, non-dry-run Current-State Repair exists for that exact Shopify order after the event was received. The original webhook event and job remain unchanged.
- Recovery Center's `Inspect` action only opens/prefills the existing Order State Inspector. It does not execute repair; Current-State Repair remains dry-run first with separately confirmed execution.
- Current stale allocation signals are visibility-only heuristics. They may point operators to the admin reconciliation endpoints, but they do not perform background repair.

### POST /admin/reconciliation/orders/:allocationId

- Purpose: re-fetch canonical Shopify fulfillment state for the allocation's Shopify order and reconcile one allocation.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape:
  - `reconciliationStatus`: `in_sync`, `repaired`, or `needs_attention`
  - `staleFields`
  - `repairedFields`
  - `skippedFields`
  - `canonicalShopifySummary`
  - `localStateSummary`
  - `affectedAllocations`
  - `affectedVendorIds`
  - `warnings`
  - `requiresManualReview`
- Expected `403` behavior: vendor users are forbidden.
- Expected `404` behavior: allocation is missing or lacks Shopify order linkage.
- Repair-safe fields:
  - allocation `fulfillmentStatus`
  - allocation `shippingStatus`
  - allocation tracking number/carrier
  - fulfillment tracking URL
  - fulfillment timestamps
  - fulfillment sync status
  - local refund/return operational status when an existing processed record is stale
  - missing finance ledger entry for an already persisted processed refund
- Guardrails:
  - does not mutate Shopify
  - does not delete historical financial records
  - does not overwrite manual notes
  - does not alter raw webhook history
  - only updates the requested allocation and its existing operational records

### POST /admin/reconciliation/shopify-order/:shopifyOrderId

- Purpose: re-fetch canonical Shopify fulfillment state and reconcile all local allocations for one ingested Shopify order.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Expected success response shape: same as allocation reconciliation.
- Expected `404` behavior: local Shopify order is not found.
- Multi-vendor rule:
  - repairs are line-item scoped by Shopify line item id
  - unrelated vendor allocations must not inherit tracking, fulfillment, or cancellation state

### POST /admin/diagnostics/webhooks/:webhookEventId/replay

- Purpose: explicitly replay one failed, retained immutable webhook event from its stored payload.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Safe replay topic/state:
  - topic `refunds/create`
  - source state `FAILED`
  - retained raw payload and payload hash
- Expected `202` behavior:
  - returns an explicit result with `action`, `topic`, `webhookEventId`, `beforeStatus`, `afterStatus`, `replayStatus`, `processingStatus`, optional affected counts, and safe `errorSummary`
  - does not silently succeed
- Expected `404` behavior:
  - webhook event not found
- Expected `409` behavior:
  - returns `{ ok: false, replayStatus: "not_replayable", skippedReason, ... }`
  - payload unavailable
  - payload hash unavailable
  - unsupported topic
  - any state other than `FAILED`
- Replay note:
  - replay uses stored payload content only
  - replay does not replace the historical payload with current Shopify state
  - for `refunds/create`, replay fetches canonical Admin GraphQL monetary evidence and runs the shared classifier before the retained payload may reach refund ingestion
  - zero-value void evidence is processed as a non-financial skip; blocked/unavailable evidence remains needs-attention
  - processed `orders/create`, processed `orders/cancelled`, and stateful order/fulfillment payloads are not safe replay candidates
  - older persisted webhook events may not have replayable payloads because raw payload retention was added later

### POST /admin/diagnostics/webhooks/:webhookEventId/recover

- Purpose: recover stuck (`RECEIVED`) or failed (`FAILED`) webhook events using stored payloads without introducing queue workers.
- Required auth: yes.
- Vendor scoping rule: admin-only route; vendor users must not access this endpoint.
- Allowed source states:
  - `RECEIVED`
  - `FAILED`
- Protected states:
  - `PROCESSED` returns `409` (not recoverable)
- Expected `202` behavior:
  - returns `{ ok: true, recoveryStatus, action, topic, webhookEventId, beforeStatus, afterStatus, processingStatus, ... }`
  - `recoveryStatus` is one of:
    - `recovered`
    - `failed`
    - `not_recoverable`
- Expected `409` behavior:
  - returns `{ ok: false, recoveryStatus: "not_recoverable", skippedReason, ... }`
  - payload missing
  - payload hash missing
  - unsupported topic
  - already processed event
- Recovery note:
  - recover marks the event `PROCESSING` before executing ingestion path
  - recover reuses idempotent ingestion/upsert behavior
  - recover resumes processing from the retained webhook payload
  - for `refunds/create`, recover fetches canonical Admin GraphQL monetary evidence before the retained payload may create refund finance
  - recover does not add background workers in this phase

### POST /webhooks/shopify/orders-create

- Shared durability contract: all persistence-required Shopify webhook routes return retryable `503` with `processingStatus: "not_persisted"` when `DATABASE_URL` is absent or empty; they never return `202` for an event that could not be persisted.
- Purpose: receive verified Shopify `orders/create` webhook payloads and ingest vendor allocations when seller info can be resolved.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", shopifyOrderId, allocationCount }`
  - processed duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", processingStatus: "processed" }`
  - active duplicate: `{ ok: true, duplicate: true, action: "duplicate_in_progress", processingStatus: "processing" }`
  - needs attention: `{ ok: true, duplicate, action: "received_needs_attention", processingStatus: "needs_attention", failureCode?, failureDisposition?, retryable: false, message }`
  - evidence conflict: `{ ok: true, duplicate: true, action: "identity_conflict_needs_attention", processingStatus: "needs_attention" }`
  - existing-order retained recovery refusal: `{ ok: true, duplicate: true, action: "current_state_repair_required", processingStatus: "needs_attention", failureCode: "existing_local_order_requires_current_state_repair", retryable: false, message }`
- Expected `202` behavior: processing succeeds, a protected state is observed, or a non-retryable/unknown failure is parked for admin attention.
- Expected `503` behavior: processing failed with an explicitly classified transient condition and the linked webhook-processing job durably remains retry-eligible.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Duplicate webhook response semantics:
  - first verified delivery -> `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed" }`
  - repeated `PROCESSED` delivery -> successful duplicate no-op
  - repeated `PROCESSING` delivery -> successful in-progress no-op
  - repeated eligible `FAILED` delivery -> atomically claimed retained-payload retry
- Processing note:
  - initial, redelivery, and admin recovery ownership use the same atomic `RECEIVED|FAILED -> PROCESSING` claim
  - same-ID payload hash mismatch preserves original evidence and does not ingest
  - eligible automatic retry uses retained raw payload, not the redelivery body
  - retained-payload retry/recovery is missing-order-only; existing local orders require Current-State Repair
  - only explicit transient failures may ask Shopify to retry; generic exceptions fail closed
  - the route verifies, de-duplicates, fetches `custom.seller_info`, and creates order allocations
  - seller info fetch uses the documented Shopify Admin metafield query
  - unresolved SKU or vendor mapping should return needs-attention semantics instead of silent fallback
  - future webhook events persist raw payloads for explicit admin replay and reconciliation
  - `PROCESSING` stale recovery and queue-based async execution are not implemented
- refund ingestion and fulfillment mutation remain on their existing independent paths

### POST /webhooks/shopify/orders-paid

- Purpose: receive verified Shopify `orders/paid` webhook payloads and sync narrow payment snapshot fields on an existing Shopify order.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - processed: `{ ok: true, duplicate: false, action: "paid_snapshot_synced", processingStatus: "processed", shopifyOrderId, orderMatched, snapshotUpdated, changedFields }`
  - ignored unknown order: `{ ok: true, duplicate: false, action: "paid_snapshot_ignored", processingStatus: "processed", orderMatched: false }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored" }`
- Expected `202` behavior: valid HMAC signature accepted whether processing updates an existing order, safely ignores an unknown order, or is ignored as duplicate.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Processing note:
  - updates only `financialStatus` and safe `paymentGatewayName` snapshot data when present
  - does not create orders, allocations, line items, refunds, returns, fulfillment state, finance ledgers, settlement state, or payout state
  - `orders/updated` remains limited to contact/address snapshot updates unless `cancelled_at` is present as the full-order cancellation fallback

### POST /webhooks/shopify/orders-cancelled

- Purpose: receive verified Shopify `orders/cancelled` webhook envelopes and bridge full-order cancellation into canonical cancellation reconciliation.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - processed: `{ ok: true, duplicate: false, action: "canonical_cancellation_reconciled", processingStatus: "processed", shopifyOrderId, cancellationProcessed, cancellationState }`
  - ignored when canonical cancellation is absent: `{ ok: true, duplicate: false, action: "canonical_cancellation_ignored", processingStatus: "processed", cancellationProcessed: false, reason: "canonical_cancelled_at_missing" }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored" }`
  - needs attention: `{ ok: true, duplicate: false, action: "received_needs_attention", processingStatus: "needs_attention", message }`
- Expected `202` behavior: valid HMAC signature accepted whether reconciliation runs, canonical cancellation is absent, processing needs attention, or the delivery is duplicate.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Processing note:
  - `orders/cancelled` is the primary full-order cancellation webhook
  - webhook payload is treated as trigger/envelope
  - backend fetches canonical Shopify order state before local reconciliation
  - `cancelled_at` / canonical `cancelledAt` is required before full-order cancellation reconciliation runs
  - `financial_status=voided` alone is not sufficient
  - canonical full-order cancellation metadata is persisted on `ShopifyOrder.cancelledAt` and `ShopifyOrder.cancelReason`
  - `ShopifyOrder.cancelledAt` is authoritative for backend operational and finance eligibility; allocation cancellation metadata is not required
  - persisted allocation, fulfillment, and shipping values may preserve ownership/history while the API derives terminal cancellation behavior
  - vendor/admin order projections expose terminal cancellation fields such as `isCancelled`, `cancelledAt`, and `cancelReason`
  - Vendor Integration order reads expose cancellation metadata, `operationalWritesAllowed`, terminal not-required values for simple cancellations, and preserved operational history for conflict cancellations
  - full-cancelled orders remain historically visible, but are terminal for fulfillment, shipment, tracking, reject/split, and Vendor Integration writes
  - full-cancelled orders are excluded from shipment/tracking/workload queues and dashboard counts
  - settlement selection, payout preparation/review, and Mark Paid revalidation block new progression for cancelled conflict rows even when a sale ledger was not voided
  - no `AllocationStatus.CANCELLED` is introduced and persisted shipping/fulfillment history is not overwritten
  - SHOP-CANCEL-2A does not add missed-order repair, vendor debt, payment reversal, or fulfillment-cancellation redesign

### POST /webhooks/shopify/refunds-create

- Purpose: receive verified Shopify `refunds/create` webhook payloads and create vendor-scoped refund allocations from the original order mapping snapshot.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", shopifyOrderId, refundAllocationCount }`
  - zero-value void skipped: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", shopifyOrderId, refundAllocationCount: 0, refundClassification: "ZERO_VALUE_VOID", reasonCode: "zero_value_void_not_monetary_refund" }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored" }`
  - needs attention: `{ ok: true, duplicate: false, action: "received_needs_attention", processingStatus: "needs_attention", message }`
- Expected `202` behavior: valid HMAC signature accepted whether refund processing succeeds immediately, is ignored as duplicate, or is parked in needs-attention state.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Processing note:
  - the raw webhook is an envelope for refund identity and line-item mapping; it is not sufficient monetary evidence
  - backend fetches canonical Admin GraphQL order/refund totals and transactions before monetary refund ingestion
  - only verified unique positive `REFUND / SUCCESS` shop-money transactions may reach existing refund ingestion
  - `ZERO_VALUE_VOID` creates no refund-derived commerce or finance evidence
  - non-final, ambiguous, incomplete, amount-mismatched, or currency-mismatched evidence remains needs-attention with deterministic safe reason codes
  - refund mapping uses the original persisted order allocation snapshot
  - primary vendor lookup path is `refund_line_items[].line_item.sku`
  - no silent fallback allocation is allowed for missing SKU or unresolved vendor mapping
- duplicate refund delivery is ignored through the existing webhook idempotency layer
- future webhook events persist raw payloads for explicit admin replay and reconciliation

Sanitized repair/reconciliation diagnostics may expose `classification`, exact decimal `monetaryRefundAmount`, `currency`, transaction counts, aggregate amounts/mismatch flags, pagination completeness, `reasonCode`, and sanitized warnings. They never expose transaction IDs, gateways, authorization/payment identifiers, raw Shopify payment payloads, or customer data.

### POST /webhooks/shopify/returns-request

- Purpose: receive verified Shopify `RETURNS_REQUEST` lifecycle webhook envelopes.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - first delivery processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", topic: "returns/request", shopifyReturnGid, affectedRecordCount }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", topic: "returns/request" }`
- Expected `202` behavior: verified payload is accepted, idempotency-checked, and ingested into vendor-scoped pending return records when mapping succeeds.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Expected needs-attention response:
  - `{ ok: true, duplicate: false, action: "received_needs_attention", processingStatus: "needs_attention", message }`
- Operational note:
  - verification uses raw request bytes
  - route can use `SHOPIFY_RETURN_WEBHOOK_SECRET` when return lifecycle webhooks are signed by a different Shopify app secret

### POST /webhooks/shopify/returns-approve

- Purpose: receive verified Shopify `RETURNS_APPROVE` lifecycle webhook envelopes.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - first delivery processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", topic: "returns/approve", shopifyReturnGid, affectedRecordCount }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", topic: "returns/approve" }`
- Expected `202` behavior: verified payload updates existing vendor-scoped pending return records to lifecycle status `approved`.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Operational note:
  - verification uses raw request bytes
  - route can use `SHOPIFY_RETURN_WEBHOOK_SECRET` when return lifecycle webhooks are signed by a different Shopify app secret

### POST /webhooks/shopify/returns-decline

- Purpose: receive verified Shopify `RETURNS_DECLINE` lifecycle webhook envelopes.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - first delivery processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", topic: "returns/decline", shopifyReturnGid, affectedRecordCount }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", topic: "returns/decline" }`
- Expected `202` behavior: verified payload updates existing vendor-scoped pending return records to lifecycle status `declined`.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Operational note:
  - verification uses raw request bytes
  - route can use `SHOPIFY_RETURN_WEBHOOK_SECRET` when return lifecycle webhooks are signed by a different Shopify app secret

### POST /webhooks/shopify/returns-close

- Purpose: receive verified Shopify `RETURNS_CLOSE` lifecycle webhook envelopes.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - first delivery processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", topic: "returns/close", shopifyReturnGid, affectedRecordCount }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", topic: "returns/close" }`
- Expected `202` behavior: verified payload updates existing vendor-scoped pending return records to lifecycle status `closed`.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Operational note:
  - verification uses raw request bytes
  - route can use `SHOPIFY_RETURN_WEBHOOK_SECRET` when return lifecycle webhooks are signed by a different Shopify app secret

### POST /webhooks/shopify/returns-cancel

- Purpose: receive verified Shopify `RETURNS_CANCEL` lifecycle webhook envelopes and mark existing pending return records as cancelled.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - first delivery processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", topic: "returns/cancel", shopifyReturnGid, affectedRecordCount }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", topic: "returns/cancel" }`
- Expected `202` behavior: verified payload updates existing vendor-scoped pending return records to lifecycle status `cancelled`.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.

### POST /webhooks/shopify/fulfillments-create

- Purpose: receive verified Shopify `FULFILLMENTS_CREATE` webhook envelopes and sync canonical Shopify fulfillment state into vendor allocations.
- Required auth: none; verification is via Shopify HMAC signature.
- Expected success response shape:
  - processed: `{ ok: true, duplicate: false, action: "accepted", processingStatus: "processed", topic: "fulfillments/create", shopifyOrderId, affectedAllocationCount }`
  - duplicate: `{ ok: true, duplicate: true, action: "duplicate_ignored", topic: "fulfillments/create" }`
  - needs attention: `{ ok: true, duplicate: false, action: "received_needs_attention", processingStatus: "needs_attention", message }`
- Expected `202` behavior: valid HMAC signature accepted whether processing succeeds, is ignored as duplicate, or is parked in needs-attention state.
- Expected `401` behavior: invalid or missing Shopify HMAC signature.
- Sync semantics:
  - webhook payload is treated as a trigger/envelope
  - backend fetches canonical order fulfillment state through Shopify Admin GraphQL
  - allocations are updated only when their exact Shopify line item ids appear in fulfilled line items
  - tracking fields are persisted only when Shopify provides `trackingInfo`
  - fulfillment timestamps are persisted from canonical Shopify fulfillment data:
    - `fulfilledAt` from fulfillment `createdAt`
    - `shipmentCreatedAt` from fulfillment `createdAt`
    - `shipmentUpdatedAt` from the latest available canonical fulfillment timestamp, comparing fulfillment `updatedAt` and latest fulfillment event `happenedAt`
  - missing tracking remains null/Not assigned; backend does not invent carrier, tracking number, or tracking URL
- Secret behavior:
  - fulfillment webhook routes use `SHOPIFY_FULFILLMENT_WEBHOOK_SECRET` when set
  - otherwise they fall back to `SHOPIFY_WEBHOOK_SECRET`
  - orders/refunds continue to use `SHOPIFY_WEBHOOK_SECRET`; return lifecycle routes keep their `SHOPIFY_RETURN_WEBHOOK_SECRET` fallback behavior

### POST /webhooks/shopify/fulfillments-update

- Purpose: receive verified Shopify `FULFILLMENTS_UPDATE` webhook envelopes and refresh canonical fulfillment/tracking state.
- Required auth: none; verification is via Shopify HMAC signature.
- Response semantics match `POST /webhooks/shopify/fulfillments-create`, with topic `fulfillments/update`.
- Operational note: updates remain line-item scoped so a fulfillment change for one vendor allocation cannot mark another vendor allocation as fulfilled.
- Cancellation note: Shopify fulfillment cancellation can arrive through this topic; backend confirms cancellation from canonical `fulfillment.status === CANCELLED` / fulfillment-order state before reverting allocation fulfillment or clearing tracking.

### POST /webhooks/shopify/fulfillment-events-create

- Purpose: receive verified Shopify `FULFILLMENT_EVENTS_CREATE` webhook envelopes and map known delivery event states into allocation shipping status.
- Required auth: none; verification is via Shopify HMAC signature.
- Response semantics match `POST /webhooks/shopify/fulfillments-create`, with topic `fulfillment_events/create`.
- Event mapping:
  - `delivered` -> `shippingStatus: "delivered"`
  - `in_transit`, `out_for_delivery`, or `confirmed` -> `shippingStatus: "in_transit"`
  - `failure`, `failed`, or `attempted_delivery` -> `shippingStatus: "fulfillment_event_attention"`
  - unknown event statuses do not invent delivery state; canonical fulfillment still syncs as shipped/partially shipped when fulfillment line items match
  - raw fulfillment event status is applied only to the matching Shopify fulfillment id to prevent cross-vendor status leakage

### POST /webhooks/shopify/fulfillment-orders-cancelled

- Purpose: receive verified Shopify `FULFILLMENT_ORDERS_CANCELLED` webhook envelopes and sync canonical cancellation state back into vendor allocations.
- Required auth: none; verification is via Shopify HMAC signature.
- Response semantics match `POST /webhooks/shopify/fulfillments-create`, with topic `fulfillment_orders/cancelled`.
- Cancellation semantics:
  - webhook payload is treated as trigger/envelope
  - backend fetches canonical Shopify fulfillment/order state before changing allocations
  - cancellation is recognized from canonical `fulfillmentOrder.status === CANCELLED` or `fulfillment.status === CANCELLED`
  - affected allocations are matched by exact Shopify line item id
  - fully cancelled allocations are reverted to `fulfillmentStatus: "pending"` and `shippingStatus: "awaiting_shipment"`
  - active tracking/fulfillment fields are cleared only for the affected cancelled allocation
  - unrelated vendor allocations and unrelated active fulfillments remain unchanged
  - ambiguous canonical state is treated as needs-attention/failed sync rather than inventing cancellation behavior

### POST /fulfillments/:allocationId/tracking

- Purpose: submit vendor-owned shipment tracking and sync fulfillment to Shopify Fulfillment Orders API.
- Required auth: yes.
- Vendor scoping rule: route requires backend vendor context validation; vendor users may update only their own assigned allocation and admin may update within the selected vendor context.
- Expected request body:

```json
{
  "trackingNumber": "TRACK123",
  "carrier": "Yurtiçi Kargo",
  "trackingUrl": "https://tracking.example/TRACK123",
  "notifyCustomer": true
}
```

- Expected success response shape:

```json
{
  "ok": true,
  "allocationId": "alloc-yalispor-9001",
  "trackingNumber": "TRACK123",
  "carrier": "Yurtiçi Kargo",
  "trackingUrl": "https://tracking.example/TRACK123",
  "notifyCustomer": true,
  "fulfillmentStatus": "fulfillment_submitted",
  "shippingStatus": "shipped",
  "shopifySyncSource": "mock",
  "shopifyFulfillmentId": "mock-fulfillment-alloc-yalispor-9001",
  "shopifyFulfillmentCreated": true,
  "shopifyFulfillmentSkippedReason": null,
  "shopifyFulfillmentOrderIdPresent": true,
  "shopifyFulfillmentIdPresent": true,
  "shopifyFulfillmentOrderLookupAttempted": true,
  "shopifyFulfillmentOrderLookupSuccess": true,
  "shopifyFulfillmentOrderCount": 1,
  "shopifySelectedFulfillmentOrderIdPresent": true,
  "fulfilledAt": "2026-05-12T13:22:52.000Z",
  "shipmentCreatedAt": "2026-05-12T13:22:52.000Z",
  "shipmentUpdatedAt": "2026-05-12T13:22:59.000Z"
}
```

- Expected `400` behavior:
  - missing `trackingNumber`
  - missing `carrier`
  - missing Shopify order linkage
- Expected `403` behavior:
  - authenticated user attempts mutation outside allowed vendor context
- Expected `404` behavior:
  - allocation does not exist
- Expected `409` behavior:
  - allocation is blocked/cancelled or otherwise not eligible for fulfillment updates
- Expected `502` behavior:
  - Shopify fulfillment-order resolution fails for the allocation
  - Shopify fulfillment sync fails after validation
- Fulfillment sync semantics:
  - route fetches fulfillment orders for the Shopify order
  - route maps allocation-owned Shopify line items into `line_items_by_fulfillment_order`
  - route submits tracking with `tracking_info.number`, `tracking_info.company`, and optional `tracking_info.url`
  - route may set `notify_customer: true`
  - route only reports success after Shopify returns a fulfillment id
  - route resolves Shopify fulfillment orders before creation, using the normalized Shopify order id when local storage contains a GID
  - route selects matching open fulfillment orders only; closed/cancelled/fulfilled order data is not used to create duplicate fulfillments
  - route returns safe fulfillment diagnostics: whether a fulfillment was created, whether a fulfillment order id was available, whether a fulfillment id was returned, lookup attempted/success status, lookup order count, selected fulfillment order id presence, and any idempotent skip reason
- Current frontend real-mode safety note:
  - the vendor order-detail UI defaults `notifyCustomer` to `false` unless the user explicitly opts in during tracking submission
- Suggested status transitions:
  - `awaiting_shipment`
  - `fulfillment_submitted`
  - `shipped`
  - `fulfillment_sync_failed`
- Failure semantics:
  - backend must not silently report success if Shopify sync fails
  - sync failure should be persisted and surfaced to caller

### GET /returns

- Purpose: return the current vendor’s return request list.
- Required auth: yes.
- Vendor scoping rule: only returns for the authenticated user’s allowed vendor scope may be returned.
- Expected success response shape: `ReturnSummary[]`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` if the user is authenticated but not allowed to access the vendor scope.
- Expected `404` behavior: not typically used for collection requests, unless the backend intentionally obscures access.
- Return records are vendor-scoped allocations of both:
  - Shopify refund activity (`refunds/create`)
  - Shopify pending return lifecycle events (`returns/*`)
- Return records should expose lifecycle/source metadata so pending return requests and processed refunds stay distinguishable.
- Backend implementation note: route is protected by auth + vendor access middleware, and scoped by backend-resolved vendor context (`request.vendorContext.vendorId`).

Optional `search` (up to 100 characters), `limit` (default 100, maximum 250), and nonnegative `offset` retain the array response and `(createdAt DESC, id DESC)` ordering. Optional validated `workflow=requested|needs-action|approved|refunded|closed`, `status=<existing displayed status>` (nonempty string), and `source=pending|refunded` apply within the authorized Vendor history, together with search, **before** offset and limit. Omit a parameter for its All state. Invalid filter values return `400`.

The Returns page displays 100 rows and requests 101 for Next-page lookahead. Offset pagination is live rather than snapshot-stable; no global filtered count is returned.

Both list summaries and `GET /returns/:returnId` expose additive nullable
`shopifyClosedAt` (ISO date) and `shopifyClosureStatus` (canonical Shopify status).
These are current canonical closure evidence, separate from the operational
return lifecycle. Only a complete, valid Shopify Admin observation updates them;
omission, invalid values and failed reads preserve existing evidence. Explicit
`closedAt: null` is accepted as unknown; an accepted non-CLOSED canonical status
clears the current closure date without reopening the operational return.
Observations reserve a database sequence version before fetching Shopify; an
older-started read cannot overwrite a newer accepted observation. Identity is
matched by Return GID and its allocation's canonical Order identity. Evidence
for existing records is persisted independently of operational status guards;
new rows also receive it within their existing creation transaction.

The existing panel and Return Detail show the accepted canonical CLOSED/date
evidence independently of operational status. CLOSED records without a date show
`Kapanış tarihi bilinmiyor`; a known canonical non-CLOSED status suppresses the
current closure event. Generic timestamps are never closure-date fallbacks.
Historical null records remain valid; no closure history or backfill is provided.


### GET /returns/status-options

Read-only sorted `string[]` of displayed status labels present in the current authorized Vendor's complete return history. Empty history returns `[]`. It uses the same authentication and Admin selected-Vendor/Vendor membership resolution as `GET /returns`. Free-form persisted statuses are not replaced by a hard-coded enum, and no global cross-Vendor status vocabulary is exposed.

### GET /returns/:returnId

- Purpose: return a single return request detail record.
- Required auth: yes.
- Vendor scoping rule: only return the record if it belongs to an allowed vendor.
- Expected success response shape: `ReturnDetail`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` if the user is authenticated but not allowed to access the vendor scope.
- Expected `404` behavior: return `404 Not Found` when the return does not exist or when the backend hides cross-vendor resources.
- Detail records should expose `vendorId`, `sourceShopifyOrderId`, `sourceShopifyOrderNumber`, and source identifiers (`sourceShopifyRefundId`, `sourceShopifyReturnId`, `sourceShopifyReturnGid`) plus lifecycle/source fields (`returnLifecycleStatus`, `returnRequestSource`).
- Return-request and refund lifecycles are intentionally separate:
  - pending return requests do not create refund-ledger entries
  - refund records continue to be created only from `refunds/create`
- Backend implementation note: in current vendor-scoped query semantics, cross-vendor return ids resolve to `404` after vendor context is validated.

### GET /finance

- Purpose: return the current vendor’s finance summary and transaction list.
- Required auth: yes.
- Vendor scoping rule: finance data must be isolated to the authenticated vendor scope.
- Expected success response shape: `FinanceDashboard`.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` if the user is authenticated but not allowed to access finance data.
- Expected `404` behavior: not typically used for this collection-like response, unless the backend intentionally obscures access.
- Finance summary values should be computed from vendor-allocated Shopify order items and vendor-allocated Shopify refund items.
- Gross sales come from the vendor’s allocated order line items.
- Refunds come from the vendor’s allocated refunded line items.
- Net revenue is gross sales minus refunds.
- Platform fee or commission is an authoritative backend calculation; the current frontend demo uses a deterministic 10% rule.
- Payout estimate is net revenue minus platform fee.
- The frontend should receive already vendor-scoped finance data and should not perform financial allocation in production.
- Backend implementation note: route is protected by auth + vendor access middleware, and scoped by backend-resolved vendor context (`request.vendorContext.vendorId`).
- Finance record status mapping:
  - `failed`/`error` should display `Failed`
  - non-failure lifecycle states used for persisted refund/sale ledger rows (such as `hold`) should display non-failure wording (`Recorded`, `Completed`, or `Reconciled` depending on state mapping)
  - successful `refunds/create` ingestion that produces ledger rows must not be labeled as `Failed` in vendor-facing finance UI
- Finance in this phase is reporting-only:
  - no payout execution
  - no payout provider integration
  - deterministic fee model is currently acceptable for seeded/demo data (`platformFee = 10% of netRevenue`, `payoutEstimate = netRevenue - platformFee`)

### GET /automation

- Purpose: return the current vendor’s automation alerts and suggestions.
- Required auth: yes.
- Vendor scoping rule: automation signals must be isolated to the authenticated vendor scope.
- Expected success response shape: `AutomationDashboard`.
- Current implementation note: this route is read-only and intended to power real-mode operational visibility. It does not execute automation actions, and current frontend action buttons remain non-mutating until a future write contract exists.
- Expected `401` behavior: return `401 Unauthorized`.
- Expected `403` behavior: return `403 Forbidden` if the user is authenticated but not allowed to access automation data.
- Expected `404` behavior: not typically used for this collection-like response, unless the backend intentionally obscures access.

## Data Shapes

## Shopify Registration Scripts

- `npm run shopify:return-webhooks:register` and `npm run shopify:fulfillment-webhooks:register` are opt-in operational scripts.
- Mixed-state behavior is required:
  - existing topic+callback subscriptions should be reported as existing
  - missing topics should still be created even when other topics already exist
  - duplicate/address-taken responses should trigger a subscription re-check and continue
  - unexpected per-topic failures should be reported without stopping processing of remaining topics
  - script exits non-zero only after all topics are attempted and one or more unexpected failures remain
- Scripts must print only safe summaries (`created`, `existing`, `failed`, callback URLs, subscription ids) and must never print secrets.

The frontend expects the following domain types from `src/lib/api/contracts.ts`:

- `OrderSummary`
- `OrderDetail`
- `ShopifyOrderBreakdown`
- `VendorAllocationSummary`
- `ReturnSummary`
- `ReturnDetail`
- `FinanceSummary`
- `FinanceTransaction`
- `FinanceDashboard`
- `AutomationAlert`
- `AutomationSuggestion`
- `AutomationDashboard`

### Shared Shape Expectations

- All date/time values are ISO strings.
- Currency values are currently represented as formatted strings by the frontend contract.
- IDs are opaque strings.
- Collections are returned as arrays.
- The backend should preserve the same field names unless the frontend contracts are updated first.
- `FinanceSummary` includes vendor-derived fields such as `grossSales`, `refunds`, `netRevenue`, `platformFee`, and `payoutEstimate` in addition to compatibility aliases used by the current frontend shell.
- Allocation-related shapes include both `originalVendorId` and `assignedVendorId`.
- `vendorId` remains for compatibility and currently aliases `assignedVendorId`.

## Security Requirements

- Do not use `X-Vendor-Id` as the source of truth for authorization.
- Use the authenticated user/session to determine which vendor(s) are allowed.
- Ensure vendor-specific records are always filtered server-side.
- Do not rely on the frontend to hide data as a security boundary.
- Return `403` or `404` consistently for cross-vendor access, but do not leak data.

## Customer Account Cancellation API

- `CUSTOMER_CANCELLATION_INTAKE_ENABLED` defaults to `false` and independently controls new custom customer-cancellation intake. When disabled, eligibility and request creation return `503` with `CUSTOMER_CANCELLATION_INTAKE_DISABLED`; status reads remain available for existing requests. This flag does not alter existing holds, jobs, reconciliation, or auto-refund processing.
- Customer cancellation is full-order only. The customer cannot select items, quantities, vendors, or allocations.
- `GET /api/customer-cancellations/eligibility?shopifyOrderId=<Shopify Order GID or ID>` returns `canRequestCancellation=true` only when every canonical order line at its full ordered quantity is safe in the same request. One unsafe line or allocation makes the complete order unavailable; there is no partial fallback.
- `POST /api/customer-cancellations/requests` accepts only `shopifyOrderId`, `reasonCode`, optional `note`, and `idempotencyKey`. Supplying `items` is rejected. After canonical customer ownership is verified, the backend derives every required line, full quantity, and exact local allocation.
- `GET /api/customer-cancellations/status?shopifyOrderId=<Shopify Order GID or ID>` remains available regardless of the intake flag and returns customer-safe order-level parent request status and timestamps for the canonically owned order. Internal child outcomes are not exposed as customer partial-cancellation results.
- All three routes require a Shopify Customer Account session token in `Authorization: Bearer <token>`. Cookie authentication is not used. CORS is enabled only on these routes for Customer Account extension `network_access`, with no credentialed requests.
- `SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_ID` is the Customer Account app Client ID and JWT audience. `SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_SECRET` is used only to verify Customer Account HS256 session tokens. It does not fall back to the webhook-HMAC-only `SHOPIFY_WEBHOOK_SECRET`, so the Customer Account routes fail closed when the dedicated authority is absent. Enabling intake requires the dedicated Client ID, Client Secret, and canonical shop domain; disabled intake remains production-startup compatible before a dedicated cancellation app is configured.
- The backend verifies the token's app audience, canonical shop destination, time claims, signature, and customer subject. It then verifies the canonical Shopify Order customer GID and derives local order/allocation identity and quantity eligibility server-side.
- Successful creation persists through the canonical-order lock and database idempotency boundary. The transaction revalidates the complete local order scope and persists either the parent plus every required child at full quantity or nothing. Every affected allocation receives the existing shipment and finance holds.
- `APPROVED_FOR_REFUND` remains an active shipment and finance hold state. It means refund authorization only, not Shopify refund completion.
- When `CUSTOMER_CANCELLATION_AUTO_REFUND_ENABLED=true`, durable child-scoped `REFUND_SYNC` jobs process the internally derived full-order scope. Sibling children are serialized with the existing order lock and active-attempt evidence: an active sibling defers/retries instead of becoming a terminal conflict, and the next child re-fetches canonical refund authority before mutation. The flag defaults to `false`.
- Customer auto-refunds exclude checkout shipping and use `notify=false`. A successful `refundCreate` response is not completion authority: the exact item remains held until verified monetary `refunds/create` or canonical refund evidence proves the requested line-item quantity, at which point `resolvedQuantity` is set and the item becomes `APPROVED`.
- The parent request becomes `APPROVED` only when every required internal child is authoritatively `APPROVED`. `PARTIALLY_RESOLVED` means heterogeneous internal outcomes still require exception resolution; it never means the customer successfully cancelled only part of an order.
- Clean pre-shipment customer cancellations are automatic work and do not require routine Admin approval. `GET /admin/operations?type=customer_cancellation_exception` is an admin-only, paginated, visibility-only queue derived from persisted terminal/conflict evidence; ordinary clean `PENDING` work and completed `APPROVED`/`DECLINED` history are excluded. The Admin order breakdown includes item-scoped cancellation request, hold, job, attempt, and exception evidence but exposes no retry/refund/resolve mutation.
- Unsafe, ambiguous, shipped, finance-conflicted, or failed cases remain held with durable job/attempt evidence for later Admin Review. Vendor Reject refund guards and behavior are separate and unchanged.
- Responses do not expose vendor economics, finance details, Admin API credentials, customer contact information, or raw Shopify data.
- Request creation is non-monetary: it does not cancel an order or fulfillment, create a refund, alter finance/settlement/payout state, or perform any Shopify mutation.
- The Customer Account UI extension remains a separate, not-yet-live phase; this backend processor does not alter Shopify native cancellation settings.

## Future Shopify Notes

- A Shopify store connection belongs to a vendor.
- Shopify orders must be stored with a `vendorId`.
- Shopify metafield mapping determines `originalVendorId`.
- Backend must resolve Shopify variant/vendor metafield values into internal vendor IDs before allocation.
- Vendor metafield matching should be trim-safe, case-insensitive, and resilient to Turkish character variants where practical.
- Operational assignment determines `assignedVendorId`.
- Reassignment from original to assigned vendor is future work; this contract prepares for it.
- Vendor cancellation/out-of-stock reporting can mark allocations as blocked and pending reassignment.
- Reassignment is admin-controlled and must be persisted by backend workflow APIs in the future.
- `originalVendorId` must remain immutable across reassignment changes.
- `assignedVendorId` changes only when reassignment is committed by backend.
- Reassignment actions should be stored with audit history (`reassignedBy`, `reassignedAt`, and note/reason trail).
- Assignment history is required for auditability and should be persisted by backend as an append-only timeline.
- Audit history entries should include actor identity, actor role, reason, and timestamps.
- Fulfillment actions (`create_label`, `mark_shipped`, `update_tracking`) should be audit logged by backend with actor and timestamp.
- Carrier/shipping API integrations are future work and should plug into this assigned-vendor fulfillment model.
- Shopify webhooks must resolve to a vendor/store connection before processing.
- Webhook processing must be idempotent.
- Any imported Shopify order or event must preserve vendor scoping from the source connection.
- Shopify refunds should be allocated by vendor-owned refunded line items, not by the full order total.
- Shopify fulfillment events should also be allocated by vendor-owned line items so vendors only see their own shipping/tracking metadata.

## Single Shopify Store Multi-Vendor Order Allocation

The expected production model is a single Shopify store that can contain products from multiple vendors.

- One Shopify order can contain line items from multiple vendors.
- Vendor identity comes from variant or product metafield data during ingestion.
- Inventory, active vendor, and price selection are managed outside this application and synced into Shopify.
- This application begins from post-order operations, not storefront/catalog management.
- The backend must allocate Shopify order line items by vendor before exposing them to the frontend.
- Stored vendor-facing order records must always be scoped by `vendorId`.
- Vendors must only receive their own allocated line items.
- Admin users may inspect the full order and the per-vendor allocation breakdown.
- The frontend receives already-scoped vendor order data and must not perform Shopify allocation in production.
- Vendor users must only receive scoped allocations and must never receive cross-vendor shipping or tracking details.

### Allocation Rules

- Each Shopify line item should be matched to a vendor using metafield data.
- If a line item cannot be mapped to a vendor, the backend should keep it unmapped for review or exclude it from vendor-facing records according to ingestion policy.
- The original Shopify order ID and order number must be preserved across allocations.
- Multiple allocations can be produced for a single Shopify order when line items belong to different vendors.
- Vendor allocation logic must be deterministic and idempotent.

## Single Shopify Store Multi-Vendor Refund Allocation

Refunds follow the same single-store, multi-vendor model as orders.

- One Shopify refund can contain refunded line items from multiple vendors.
- Vendor identity comes from variant or product metafield data during ingestion.
- The backend must allocate Shopify refund line items by vendor before exposing them to the frontend.
- Stored vendor-facing return records must always be scoped by `vendorId`.
- Vendors must only receive their own refunded line items.
- Admin users may inspect the full refund and the per-vendor allocation breakdown.
- The frontend receives already-scoped vendor return/refund data and must not perform Shopify refund allocation in production.

### Refund Allocation Rules

- Each refunded Shopify line item should be matched to a vendor using metafield data.
- If a refunded line item cannot be mapped to a vendor, the backend should keep it unmapped for review or exclude it from vendor-facing records according to ingestion policy.
- The original Shopify order ID, order number, and refund ID must be preserved across allocations.
- Multiple return allocations can be produced for a single Shopify refund when refunded line items belong to different vendors.
- Vendor refund allocation logic must be deterministic and idempotent.

### Example

- Shopify Order `#1001`
  - `SKU123 / Medium` -> Demo Vendor A
  - `SKU123 / Large` -> Demo Vendor B

- If only `SKU123 / Medium` is refunded, Vendor A receives the refund allocation.
- Vendor B does not receive that refund allocation.

### Example

- Shopify Order `#1001`
  - `SKU123 / Medium` -> Demo Vendor A
  - `SKU123 / Large` -> Demo Vendor B
  - `Standard Product` -> Demo Vendor A

- Vendor A should receive only the Vendor A line items for order `#1001`.
- Vendor B should receive only the Vendor B line items for order `#1001`.

## Frontend Integration Notes

- The frontend currently uses mock transport in local/demo mode.
- Real backend mode is controlled by API environment configuration.
- The frontend expects the same route paths in mock and real modes.
- When the real backend is added, it should preserve these endpoint shapes or introduce a versioned compatibility layer.

## Admin Operations Queue

- The admin operations queue is admin-only.
- It aggregates operational issues across allocations, fulfillment state, and refund attention.
- Current frontend mock derives queue items from existing mock allocations and returns.
- Planned queue categories include:
  - `pending_reassignment`
  - `vendor_blocked`
  - `awaiting_shipment`
  - `refund_attention`
- Backend should eventually provide an authoritative queue endpoint with consistent severity/status semantics and auditability.

## Legacy payout preparation failure history (P5-06C-1)

Only an authenticated Admin's legacy `POST /admin/payout-batches/prepare` invocation that exhausts both existing Serializable attempts with verified retryable rollbacks is eligible for diagnostic recording. The original operation must have returned the exact Vendor ID from its existing `Vendor ... FOR UPDATE` lock. There is no post-rollback Vendor lookup. Successful preparations, recovered retries, ordinary business/validation/auth failures, uncertain outcomes, and R1 operations create no history. The existing HTTP 400 message and two-attempt financial behavior remain unchanged. History storage is best effort after transaction completion and cannot retry or authorize a payout.

`PayoutPreparationFailure` stores one occurrence per unique server-generated invocation UUID, a scalar historical Vendor ID, server UTC timestamp, `TRANSACTION_CONFLICT_RETRY_EXHAUSTED`, and an optional bounded correlation reference. Duplicate diagnostic inserts preserve the first record. The original occurrence records no initiating actor, financial authority, raw error, or request body. There is no automatic deletion or archival. The historical Vendor scalar has no live FK/cascade and introduces no Vendor deletion behavior. Supported provisioning/status operations preserve IDs; lifetime non-reuse after off-application database interventions remains an operational UNKNOWN and is not claimed to be enforced here.

Admin-only reads:

- `GET /admin/payout-preparation-failures?vendorId=<exact-id>&limit=25&cursor=<opaque>`; all parameters optional. Omitted Vendor means Admin Global. Limit 1–50 (default 25). Returns `{ items, nextCursor }`, newest first by `occurredAt DESC, id DESC`; continuation is bound to Global versus exact Vendor scope. Unknown Vendor returns an empty page. Invalid/duplicate/unknown parameters and mismatched cursors return 400.
- `GET /admin/payout-preparation-failures/:id?vendorId=<exact-id>`; optional exact Vendor restriction. Missing or out-of-filter records return the same 404. Only `vendorId` is accepted on detail. Both endpoints require authentication (401), reject non-Admin roles (403), and expose `id`, `historicalVendorId`, ISO UTC `occurredAt`, `classification`, nullable `correlationReference`, `recoveryGuidance`, and lifecycle `status`. Detail also includes the allowlisted `events` described below.

The existing Admin Payment Preparation page displays an independent **Preparation Failures** section using its existing Vendor filter (blank = Global), refresh, load-more, and per-occurrence details. Failure loading does not block the payout queue. Keyed Vendor scope and abort/generation fences discard stale list/detail responses. Recovery guidance requests a refresh of current Vendor financial information before another deliberate attempt. History never changes financial eligibility, settlement, debt, payout, or PAID state.

Validation evidence (2026-11-14, synthetic/local only): `src/payout-preparation-failure-route.test.ts`, the focused retry cases in `src/payout-batch-preparation.test.ts`, and `src/features/finance/PayoutPreparationFailureHistory.test.tsx` cover typed-only recording, safe writer failure, Admin access, refresh/pagination, and stale list/detail responses. `src/payout-preparation-failure.postgres.test.ts` is an opt-in disposable suite (`P5_06C1_TEST_DATABASE_ISOLATED=1`, exact local database `p5_06c1_failure_validation` on isolated ports 55483/55484); 8/8 passed on PostgreSQL 16.16 and 18.3, including actual SQLSTATE 40001 rollbacks, concurrent deduplication, historical Vendor attribution, scoped pagination, and financial count invariance. Canonical baseline refresh/check and fresh bootstrap passed for both majors; the refresh checks compare old-baseline forward migration with fresh catalog restoration. Existing Finance concurrency (25), R1 authority (3), and R1 reservation (54) tests passed separately on disposable PostgreSQL 16. Chromium with real React/Fastify/PostgreSQL 16 verified synthetic Global/Vendor history, details, A→B→A page-filter switching, refresh and reload (HTTP 200). Delayed-response proof is component-test evidence. The history suite is mandatory on both PostgreSQL 16 and 18 in GitHub CI; production deployment, performance, and off-application Vendor ID reuse policy remain UNKNOWN.

### Manual preparation failure resolution (P5-06C-2)

Existing and new preparation failures start `OPEN`. An authenticated Admin can call `POST /admin/payout-preparation-failures/:id/resolve` with only `{ "reason": "..." }`. The server trims the reason and requires 1–500 characters. Invalid input returns 400, unauthenticated and non-Admin callers receive 401 and 403 respectively, an unknown failure returns 404, and an already resolved failure returns 409. Unexpected storage errors return 500 with instructions to recheck the current detail.

A single transaction conditionally advances `OPEN` to `RESOLVED` and creates a uniquely keyed, immutable resolution event. Its actor is the authenticated Admin ID and its UTC timestamp comes from the server. The original failure facts remain independent. Detail returns an empty `events` array for OPEN or one event with `fromStatus`, `toStatus`, `actorId`, `reason` and `resolvedAt` for RESOLVED. There is no creation actor inferred for existing occurrences. List status changes do not affect occurrence ordering or Vendor scope. The history UI requires confirmation and reloads the committed detail after a conflict. Resolution records investigation follow-up and has no effect on financial authority or payment state.

## I05-B shipping-provider compatibility contract

`GET /shipping/config` and `GET /admin/vendors/:vendorId/shipping-config` expose
`preferredProvider: ShippingProviderDto | null` and
`providerSelectionContract: 'explicit-v1'`. Missing configuration is an unconfigured
read (`source: 'default'`) and creates no row; a persisted null uses
`source: 'configured'`. Concrete historical identities remain readable.

`PUT /admin/vendors/:vendorId/shipping-config` remains Admin-only. Omission preserves
an existing provider. Explicit null is HTTP 400; clearing is unsupported. Empty,
unknown and explicit retired selections retain validation/retirement rejection.
`preferredProviderSelection?: 'explicit'` must accompany a supported provider that
creates or changes the persisted preference. The comparison is made under the
existing Vendor lock; an unchanged Kargonomi selection needs no new marker. The
marker distinguishes the prepared workflow and is not authorization.

Two scoped HTTP 409 responses use `{ code, message }`:

| Code | Message |
| --- | --- |
| `shipping_provider_selection_confirmation_required` | Reload shipping configuration and explicitly select the provider before saving. |
| `shipping_configuration_activation_pending` | Unconfigured shipping setup is not active yet. Retry after the compatibility migration. |

The entire ambiguous request is rejected without partial configuration/warehouse/
audit writes. The prepared editor requires the response capability in both save
controls and the mutation handler. It never retries by selecting a provider or
adding a marker automatically.

At I05-B delivery, the physical column retained `NOT NULL` and the database HEPSIJET default.
Application-owned writes do not use that default. Only a new provider-omitted row
checks actual column nullability/default after input, warehouse and outbound
validation. On that strict physical schema, the write receives activation-pending
409, including the first independent outbound save needing such a row. Existing-row
partial saves and explicit supported provider creation remain available. An expanded
disposable schema proves that the same application then persists null without another
runtime change. Mock runtime represents that expanded behavior, not physical activation.
Warehouse/execution providers remain concrete. Return and outbound authority remain
independent; no historical snapshot inference/backfill is introduced.

### I05-C physical activation package

The prepared migration `20261129120000_activate_nullable_shipping_provider` removes
only the physical default and NOT NULL on `VendorShippingConfig.preferredProvider`.
After authorized application of that migration, the unchanged I05-B API accepts a
valid first provider-omitted configuration (including independent outbound setup)
and persists null. Missing reads remain non-writing; existing-row omission preserves
null or a concrete provider. Explicit null input/clearing stays HTTP 400; retired
selection rejection, explicit-selection marker, response capability and both scoped
409 contracts remain. The activation-pending guard still protects a strict recovery
fixture or unavailable activation evidence; it is not removed after expansion.

Warehouse and ShipmentExecution providers stay concrete. Historical providers,
warehouse identities, frozen allocations, tracking/labels and financial evidence are
unchanged. Manual Kargonomi return readiness remains independent of local preference;
the existing automatic-return preference gate remains. No request/response shape or
runtime code is changed by C. Local real-PG acceptance covers both majors and exact
B recovery; browser acceptance uses the existing mock runtime. This package does
not authorize a production migration, merge or deployment.


### I05-D activated contract status (2026-11-29)

I05-C [PR #102](https://github.com/onurdpl/1vendor-dashboard/pull/102) is merged as
`010be376beca471e1db5cd029086ba876d34c5b6`; supplied prior authorized production
metadata confirms preferredProvider nullable/no-default and a completed C migration.
Both Render deployment identities and exact-main CI were reverified for closure;
see [production activation and recovery evidence](RENDER_PRODUCTION_MIGRATIONS.md#i05-d--activated-production-schema-and-bounded-closure-2026-11-29).
The B strict-schema description above is historical compatibility behavior, not the
current recorded production shape. Existing 409 contracts, activation evidence guard,
response capability, explicit-selection marker and explicit-null rejection remain.

Valid omitted-provider creation and preservation are locally real-PG/API validated;
no live production configuration write was exercised. Source/disposable coverage
preserves concrete warehouse/execution requirements, independent outbound/returns,
historical identities, tracking/labels, frozen allocations and Finance. Independent
production warehouse metadata remains UNKNOWN. I05/T13 closure covers the approved
implementation/activation only; formal main closure awaits the closure PR merge.

### I06-C previous-Vendor shipment execution conflict

`POST /shipments/create` returns HTTP 409 with a `message` when the allocation
has an execution owned by a previous Vendor, including another provider. The
response does not disclose the previous Vendor or its shipment details. No new
shipment creation request or execution claim is made. This protects the existing
`UNIQUE(allocationId, provider)` identity until authoritative external shipment
absence and a compatible replacement identity are established. Same-Vendor
execution reuse retains the existing successful response shape. Order Detail's
`shipmentExecution` field represents the currently assigned Vendor's latest
execution; authorized historical access by explicit execution ID is unchanged.
This describes the I06-C baseline; the narrow I06-D2 exception below is active
in the merged production version. All other previous-Vendor outcomes remain 409.

### I07B new outbound tracking assessment

The authorized Order Detail response adds `newOutboundEligibility` with
`assessment` (`available`, `unavailable`, `not_evaluated`), stable `reasonCode`,
`coverage`, and `evidence` (`complete` or `not_loaded`). It contains no execution
ID, label, customer field, or provider snapshot. The assessment covers only a
frozen `KARGONOMI` allocation with confirmed absence of **all** local executions.
No tracking evidence (A) and carrier alone (C) are creation candidates; carrier
plus tracking number (B) is unavailable, regardless of URL. Other combinations,
legacy snapshots, and allocations with an execution are outside this policy and
retain their previous behavior. `available` does not override authorization,
configuration, destination, cancellation, refund, or provider validation. A
missing field from an older backend is unevaluated, never proof of absence.
Preview and a fresh new-create claim independently enforce B; current-Vendor
execution reuse, explicit label access, retry, and refresh are unaffected.

### I08B Orders-list shipment action evidence

Each returned `GET /orders` row adds optional `shipmentActionEvidence`:

```ts
{
  newOutboundEligibility: NewOutboundEligibility;
  allocationExecutionEvidence: 'absent' | 'present' | 'not_loaded';
  currentVendorExecution: null | {
    id: string; provider: string; shipmentStatus: string; hasLabel: boolean;
  };
}
```

`allocationExecutionEvidence` covers all local executions for that allocation,
including historical Vendors. `currentVendorExecution` is only the latest
execution for the currently assigned Vendor, by the existing Detail `createdAt`
ordering. Its `hasLabel` means a nonempty stored `labelUrl` exists; it does not
guarantee that the browser can open the label. Another Vendor's execution ID,
provider, status and label are never included. `newOutboundEligibility` uses the
I07 evaluator and is not an authorization or complete create decision. If the
enclosing field is omitted by an older backend, clients must treat execution
evidence as **not loaded**, never confirmed absence or creation permission.

For a future Orders-list existing-label action, the authorized `GET /orders/:id`
supplies the stored label on click. The client must compare allocation, assigned
Vendor, exact execution ID and current session context before invoking the
existing label opener. A changed identity or missing label must not select an
alternative execution or create/retry a shipment. I08B adds no new label route
or list action.

### I06-D2 narrow replacement-Vendor shipment creation

After a completed economic transfer, `POST /shipments/create` may create a new
current-Vendor Kargonomi execution only when the sole previous-Vendor execution
is FAILED and its persisted first-create adapter snapshot proves payload
validation failed before any provider API request. The snapshot must identify
the `forward`/`destination_resolution` stage, explicit
`providerApiCallAttempted: false`, and no draft call, retry, refresh, provider
shipment ID, tracking or label evidence. Other previous-Vendor outcomes retain
the existing HTTP 409 message without disclosing historical Vendor details.
Current-Vendor reuse and the create response shape are unchanged. New
replacement executions receive a new UUID-based ID; existing IDs are not
rewritten. This contract does not accept Admin attestation or a generic FAILED
status as proof of external absence.


## Admin automatic Approval recovery history projection

Existing GET `/admin/finance/settlement-auto-approval-attempts`,GET `/admin/finance/settlement-auto-approval-attempts/:id/events`,and GET `/admin/finance/settlement-auto-approval-operational-errors` remain authenticated Admin-only. No recovery mutation route or replay/budget-reset action is provided. Existing Vendor/Settlement filters,cursor validation and bounds remain:attempt list1–50,events1–100. Admin role retains its existing global review authority;non-Admin access is403 and unauthenticated access401.

Attempt summaries and the event-page attempt envelope add nullable `recovery`. This is a validated allowlisted projection,not raw reasonDetail. It separates current financial status/result,evidence completeness,chain status,root/parent/successor/position,consideration eligibility,next technical eligibility,technical expiry,allocation,known supported error category/SQLSTATE,retirement and separate interruption grant. `executionTimeKnown` is alwaysfalse;allocation.observed isnull because authorization events do not prove execution. No current owner is inferred or queried per row.

`TIME_REACHED_LIVE_CHECKS_REQUIRED` means the technical eligibility time has arrived,not that a worker is guaranteed to run or that financial eligibility/ownership is currently valid. `OUTCOME_AND_OWNERSHIP_CHECKS_REQUIRED` is not replay permission. ALLOCATION_EXHAUSTED/TECHNICAL_AGE_EXPIRED are derived read-only explanations,not new durable outcomes. The60-minute expiry is not applied as a blanket interruption deadline.

Only validated supported provenance yields SQLSTATE;generic DATABASE_TRANSACTION_FAILED/UNCLASSIFIED_FAILURE does not establish a permanent failure or specific transport origin. Exact automatic success requires header/attempt/event agreement,and applicable replacement obligations. Known financial success can remain established while unsupported lineage is explicitly unavailable. Historical incomplete/unmanaged/contradictory records never become eligible through this projection.

Projection reads are consistent database-enforced READ ONLY snapshots. One batch handles at most50 Settlement identities,200 attempts,2,000 events,and200 replacement evidence records per batch. Sentinel overflow marks projection evidence INCOMPLETE;it must never be treated as a definitive chain. Existing event pagination remains available without exposing raw payloads. Event DTOs may add an allowlisted authorizationNumber only for a valid deterministic slot event. The frontend maps event semantics by code/validated authorization,not timeline position.

Owner approval of the unchanged numeric policy is recorded in BACKEND_ARCHITECTURE.md. The wire identifier remains unchanged;no new persisted financial states,policy variables or manual intervention rules were introduced.

Final architecture and defined-scope recovery closure are recorded in [decision D](FINANCE_HOTFIX_ARCHITECTURE_DECISION_D_DRAFT.md). This documentation decision adds no route, response field or recovery permission.
