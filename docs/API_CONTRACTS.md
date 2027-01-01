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
- R04C financial review: `financeState.reviewEvaluation = "COMPLETE"` and `reviewReasons` are additive. The existing `financeReviewRequired` Boolean is derived from these complete reasons, not the sampled `operationalSignals` array.
- Complete signal reasons retain the exact existing predicate: ACTIVE; sourceArea PAYOUT/REFUND/SETTLEMENT; related Order Allocation or ledger; ledger-associated signals with a conflicting nonnull Allocation are excluded. There is no severity, age, type whitelist or resolvedAt condition. Vendor-only and Payout-only signals are not added.
- Reasons are uncapped and include `id`, `kind` (SIGNAL, CANCELLATION_CONFLICT, UNVOIDED_SALE, LEDGER_HOLD), `title`, `description`, nullable `allocationId` and `ledgerEntryId`; signal reasons additionally carry existing `status`, `severity`, `sourceArea` and nullable `suggestedAction`. These kinds describe existing predicates; they are not new financial statuses.
- Existing cancellation-conflict, unvoided cancelled SALE and noncancelled HOLD/HELD/DISPUTED predicates are unchanged. Decision evidence shares a read-only Repeatable Read diagnostic snapshot. No financial writer transaction policy or lock changes.
- Complete reason loading failure propagates through existing request error handling; it is not returned as false. The Inspector shows Unable to verify for failed evaluation, missing additive fields or inconsistent Boolean/reason evidence, and removes previous Order/failed-refresh results. Legacy API consumers retain the Boolean; the updated UI does not accept a legacy response as verified clearance.
- The UI displays Financial review: Required with actual evidence, or Financial review: Not required with: "No applicable financial review conditions detected. This does not constitute payment approval." Signals are guidance, not new execution gates. All-status operational history remains sampled and explicitly labelled separately; its complete pagination remains outstanding. No new page-size policy.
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
- R04I2A removes only the successful-repair lookup's former 20-candidate cap. It evaluates all jobs satisfying the existing exact external Order ID, RECONCILIATION, COMPLETED and `completedAt >= event.receivedAt` predicates, then uses the unchanged repair-operation / executed / dryRun parser and newest-completion ordering. Missing or non-boolean dryRun retains its existing interpretation; no Vendor, generation or canonical-state condition is added. Equal-time repair priority remains unspecified. Both reconciliation and observability GET evaluation triggers, response shapes and serial signal lifecycle rules remain unchanged. Lost acknowledgement, inconsistent concurrent first-detection metadata and partial multi-signal commits remain separate R04I2B findings; this correction does not provide whole-lifecycle concurrency acceptance.
- R04I2B uses parameterized conditional statements for processing-review mutations. Meaningful observed signal fields and the applicable event/Order/repair evidence are verified by the mutation statement snapshot. An invalidated observation produces the existing unsuccessful-evaluation/error response, not a stale queue item or a new conflict DTO. No server retry is added; existing frontend retry/refresh remains. Creation uses the deterministic primary key with conflict-safe insertion; the losing creation reports unsuccessful verification rather than replacing the winner's detection anchor. Ordinary touched rows derive firstDetectedAt from persisted triggeredAt without changing that timestamp; no historical backfill runs.
- Independent multi-signal commits remain: a later error does not roll back earlier writes. Statement-local verification does not prevent later commits to related evidence after the statement snapshot begins. No explicit locks, stronger isolation, additional transaction owner or cross-service financial coordination is introduced. Existing permissive repair metadata/freshness, GET architecture review, production workload/consumers, R04I3/R04I4 and combined Diagnostics acceptance remain separate obligations.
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


## 01B3.2.1 Admin preparation continuation compatibility

The existing registered Admin payout-preparation service can return an ordinary claimless payout after exact VERIFIED historical Vendor Debt was fully consumed. A later eligible88.00 is not reduced again by the old100.00 or17.60. Existing response shape, authorization, rollout routing, Vendor/currency ownership and all payment/hold guards remain. A verified nonzero residual still uses the existing R1 path; active reservations, contradictory/UNKNOWN history or foreign currency cannot bypass source reconciliation. Direct isolated R1 retains its nonzero verified-offset requirement. No endpoint, automatic EFT or Mark Paid behavior is added.


### 01B3.3 inactive internal target contract

No new HTTP endpoint, public contract switch or frontend DTO is activated. Existing operational creators remain historical. Internal target calculation stores explicit/captured effective cutoff and source slices; historical payout preparation for such local target Vendors rejects `SETTLEMENT_MONETARY_TARGET_REQUIRES_COMPATIBLE_CONSUMER` until01B3.4/5 integration. Approved target monetary result must not be reconstructed from old payout formulas. Do not expose Admin source evidence directly to Vendors. See `FINANCE_SETTLEMENT_MODEL.md`.


### 01B3.4 inactive compatibility foundation

No route, scheduler, public API or runtime flag activates Settlement-owned calculation. Internal contract resolution is a consistent read, not financial mutation permission. Existing payout transition validation rejects target-selected authority until01B3.5 provides its compatible consumer, while exact historical ownership remains eligible under existing guards. No new endpoint, automatic conversion, EFT or Mark Paid behavior is introduced. Detailed historical/target meanings and activation prerequisites: FINANCE_SETTLEMENT_MODEL.md.


### 01B3.5 inactive compatible payment/banking contract (local implementation)

Admin billing-profile replacement input/output adds optional `bankBeneficiaryName`; Vendor self-view remains linked-context read-only. Changed IBAN/beneficiary requires an active Admin, structural/checksum-valid nonempty IBAN and atomic attributable masked audit. Omitted optional fields retain existing replacement semantics (may clear bank data); the Admin editor sends the pair explicitly. Missing/invalid banking returns generic domain messages without submitted values. Local inactive→active requires valid IBAN, preserving other activation guards; provisioning is bank-independent.

Admin-only `GET /admin/payout-batches/:id` may include `compatiblePayment` (Settlement, financial contract, amountMinor/currency, allocation status, frozen destination/provenance, reference and cancellation evidence). Historical destinations remain absent/UNKNOWN. This detail must not be copied wholesale into Vendor/list/export responses. New compatible preparation/REVIEW/Mark Paid/reconciliation functions are internal and inactive; no new public route or scheduler is registered. 01B3.6 retains visibility/action integration. Mandatory compatible reference identity is the owner-approved application rule, not bank-global transaction uniqueness. Unknown EFT never grants automatic replay/cancellation permission.

### 01B3.6 Work Package 1 — snapshot Finance position (local implementation)

GET `/finance/position` uses existing authentication and linked-Vendor access. A Vendor cannot override scope through query parameters or an unlinked `x-vendor-id`. Admin callers of this endpoint use the existing explicit selected-Vendor resolver. GET `/admin/finance/position` requires Admin and supports global scope with no Vendor context, or an explicit `?vendorId=<id>`. No other query filters are accepted. Existing endpoints and array consumers are unchanged. No target payment mutation route is activated.

`FinancePositionDto` (backend `finance.types.ts`) is an observation, with `executionPermission:false`. Each response owns one PostgreSQL **Repeatable Read, READ ONLY** transaction, a transaction-time `asOf`, and explicit scope. The internal transaction reader rejects a different isolation/read-only contract. Authentication lookup is separate from the financial snapshot; all related financial facts propagate the same transaction. Separate requests have separate snapshots.

Amounts use decimal-string minor units. Totals are grouped by currency, contract and position; there is no cross-currency conversion, debt-versus-entitlement net balance, or cross-Vendor offset. `knownSubtotalMinor` is only a subtotal when `totalMinor:null`/`verification:UNKNOWN`. Pipeline estimates are explicitly estimates and require frozen financial and delivery/maturity evidence; missing evidence is UNKNOWN, with no current-profile fallback. An unknown pipeline record makes the potentially affected estimate totals incomplete. No banking prerequisite is added to financial eligibility.

Positions distinguish DRAFT selection, positive target approved-unpaid, historical header authority, proven frozen historical executable/prepared amount, prepared and financially restricted subsets, and zero closure. Prepared/held overlap approved-unpaid and may overlap one another: never add those subsets to entitlement. A historical header of 1000 does not establish an executable 1000; a proven frozen preparation of 900 is reported separately. Partial historical payment coverage is UNKNOWN rather than proof that an entire header was paid. Inconsistent target contracts never fall back to historical authority.

Source projections retain typed exact identity. Refund Adjustment and Vendor Debt reconciliation reuses the established in-transaction diagnostics and stronger frozen source checks. Legacy counters, R1 reservations, legacy Settlement consumption, approved Deduction coverage, and target PROVISIONAL/FINALIZED slices remain separate. RELEASED records are historical releases, not consumption. A target finalized slice does not mutate or get added again to legacy applied counters. Positive Credits are separate sources already included in the applicable frozen Settlement base, not another addition to final net. Approved Deduction coverage is not an R1 reservation. Missing/unattributable legacy evidence has null residual/UNKNOWN coverage. ORM/programming failures remain errors rather than being represented as missing historical evidence.

Exact current ledger ownership is independent of operational assignment. Voided/superseded authority is excluded from former-Vendor current projection/preparation subsets; contradictory supersession or foreign related-source ownership cannot become verified payable authority. Admin receives the retained Settlement lineage; Vendor responses omit invalidated Settlement line/ledger identities. Legitimate recorded historical payments and outstanding sources are retained rather than blanket-filtered by current assignment. DTOs omit bank destinations, raw evidence snapshots, internal notes and provider payloads. Recorded payment means an internal record, not independent evidence of a bank transfer. Historical cashless and target zero closure are distinct.

Date foundations use **Europe/Istanbul**, superseding the earlier Vienna planning proposal for Finance display/activity only. `financeActivityInterval(startDate,endDate)` converts local civil midnight boundaries using the IANA zone, start inclusive/end exclusive. The end argument is already exclusive. Current position accepts no activity period, so older unpaid authority remains included. Future activity contracts distinguish ledger.createdAt, payment paidAt, approval approvedAt, source established/accepted time, and preparation createdAt; declared EFT time remains separate. Cutoffs, maturity, schedulers and operational timezones are unchanged.

Typed exact-reference, quantity-verification and context-bound cursor DTO foundations are defined. No cursor is issued in WP1; signing, keyset queries, full registries/details and activity filtering belong to later packages. Future cursor validation must bind role, economic Vendor, contract, filters, typed reference, date meaning and interval. No empty registry/detail endpoint is published. Prospective quantity provenance is approved for WP3, not implemented here; unverifiable historical quantity stays UNKNOWN, and non-sale quantity is NOT_APPLICABLE.


### 01B3.6.2 — Finance Overview integration (local candidate)

Admin `/admin/finance` uses `GET /admin/finance/position`, globally by default or with an explicit `vendorId`. It does not require or fabricate a canonical Vendor context. Its page-local Vendor selection uses the existing authorized directory and leaves other workflows' Vendor context unchanged. Vendor `/finance` Overview uses `GET /finance/position` with the authenticated own Vendor context; existing Transactions, search, invoice evidence and banking profile access remain available. No payment mutation is available from Overview.

The owner separately approved a bounded Admin-only `vendorBreakdown` extension. Each entry contains `vendorId`, `vendorName`, existing contract/currency-separated `amounts`, and `coverage`. It is produced with global totals in the same read-only Repeatable Read snapshot, including Vendors with no current position. It reuses existing contribution rules and introduces no new financial aggregate semantics. Selected Admin responses contain only the selected Vendor. Vendor responses omit the field.

The frontend shares the pure DTO types, validates version/scope/coverage and decimal-string money at the transport boundary, and displays `amounts` without recomputing financial totals. It separates contract/currency, estimates, verified amounts, incomplete known subtotals and UNKNOWN complete totals. Historical header authority is distinct from proven prepared authority. Prepared and held subsets may overlap and are never added to entitlement. Source types remain separate; no frontend net available balance is invented. Recorded payment, historical cashless outcome and target zero closure remain distinct; internal payment evidence is not independent bank confirmation.

Exact integer formatting avoids floating-point money conversion. Verified two-decimal currency conventions use exact major/minor formatting; unsupported currency scales are explicitly shown as raw minor units rather than guessed. Timestamps use Europe/Istanbul. No activity-period parameter or period payment total is provided; full filters remain WP6. Scope/owner query keys, cleared placeholder data, scope validation and existing session protections prevent old or cached scope data being labelled as current. Failed real calls never fall back to mock balances. Mock mode is explicit and uses contract-compatible demonstration data. No new polling or cache timing policy is introduced.

Local WP2 proof: six focused actual PostgreSQL16/18 passes for authorization, breakdown attribution and snapshot coherence; frontend component/API/page regressions; isolated frontend build without backend dependencies; actual rendered browser fixtures covering global/selected/Vendor, currencies, UNKNOWN, loading/error/empty and narrow layout. Browser responses are synthetic presentation fixtures, not browser-to-database financial acceptance. Evidence: `SPORGYM_FINANCE_PUBLICATIONS/FIN_HOTFIX_01B3_6_2_FINANCE_OVERVIEW_IMPLEMENTATION`. Production-scale payload/latency acceptance remains open. Registries/details, quantity writers, complete source history, activity filtering and target mutation activation remain later packages.


### 01B3.6 Scope Correction 01 — selected Admin Overview

The owner now approves **Vendor-scoped Finance + Global Operational Visibility**, superseding global monetary Overview presentation. This correction implements Overview only. `/admin/finance` uses the existing verified canonical application Vendor context and AppShell authorized selector. There is no independent Overview selector/storage or first-Vendor default. Without a verified Vendor/session it renders a selection-required state and sends no position request; missing selection is not a zero balance.

Every Overview position request uses `GET /admin/finance/position?vendorId=<verifiedVendorId>`. The global API, Admin-only `vendorBreakdown` field, DTO validation, selected read financial semantics and existing global contract tests remain. The Overview hides the breakdown using an explicit presentation option; other consumers retain their existing defaults. Historical/target distinctions, BigInt precision, currency, estimates, overlapping subsets, obligations/Credits, UNKNOWN, known subtotals, payment/closure distinctions and Europe/Istanbul remain unchanged.

Legacy `?vendorId` links do not switch context. A matching parameter is compatible. Conflicting, duplicate or empty explicit scope blocks the financial panel until the Admin manually selects the matching Vendor or explicitly removes only that URL parameter. Other parameters are preserved. Vendor/session/storage invalidation remounts the financial query with a new owner generation, clears stale presentation and waits for existing verification. Existing localStorage/navigation/reload/multi-tab semantics remain.

Other Finance working screens, global exceptions/system inspection, existing Admin permissions, exact-object mutation authority, automated Settlement execution and all banking rules are unchanged. Remaining working-screen corrections are separate; WP3-B is not started. The WP2 explicit global/per-Vendor UNKNOWN reconciliation acceptance gap remains because the backend contract is retained. Production-scale performance is still unmeasured. Local proof and original diagnostics are retained in `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_01_OVERVIEW`; browser fixtures are synthetic local HTTP presentation evidence, not database acceptance.

### Admin Finance Scope Correction 02 — selected-Vendor Scheduled Settlements

Local frontend correction of `/admin/finance/settlement-schedules` uses the existing verified AppShell Vendor selection (`vendor-dashboard.current-vendor-id`), session readiness and generation invalidation. There is no independent optional working filter, automatic first-Vendor selection or URL-driven Vendor switch. Without verified selection, no financial preview, scheduled creation or Replacement action is available; no previous working data is retained as current.

Every working GET `/admin/finance/settlement-schedules/dry-run` carries explicit `vendorId` and `runDate`. Existing POST `/admin/finance/settlement-schedules/create-drafts` carries that verified Vendor, the confirmed run date and `confirmAutoSettlementDrafts:true`. Confirmation is bound to the exact loaded preview and current context. Vendor/session/storage invalidation removes confirmations and action targets; run-date changes invalidate them too. Response Vendor/run-date ownership is checked before presentation. Delayed reads, errors and action results cannot populate a newer context, including A→B→A. Already submitted requests retain their original ownership; switching context does not cancel, roll back or automatically resubmit them. Run-date/preview controls are disabled during submission to preserve the confirmed action identity.

Read-only GET `/admin/finance/settlement-schedules/auto-draft-job-status` remains separate system-wide inspection, also accessible without a selected Vendor after Admin session readiness. Its job identity, timestamps, status, unassigned job-level error and existing cross-Vendor Settlement evidence/links are not filtered or attributed to the working Vendor. Existing post-creation status refresh is retained; no polling is introduced. This is not a complete global exception registry: only the existing latest-job contract is shown. No global manual full-job action is exposed, and the backend endpoint/authority is retained unchanged.

Replacement assessment/creation retains exact predecessor, Vendor, request identity, reason, confirmation and uncertain-response server reconciliation. Exact Approval links retain `approvalId`; the target screen's existing explicit foreign-Vendor/manual-switch handling remains. No writer, scheduler, eligibility, timing, cutoff, maturity, financial rule, API schema, permission, migration or provider behavior changes. Browser acceptance uses intercepted synthetic HTTP responses, not database financial execution. Correction 03–05, WP3-B and the inherited WP2 global/selected UNKNOWN reconciliation proof remain separate open work.

### Admin Finance Scope Correction 03 — selected work and existing legacy inspection

The local `/admin/finance/refund-adjustments` correction reuses verified canonical AppShell selection; no independent optional ordinary Vendor filter, first-Vendor default or URL-driven switching remains. Missing/unverified selection or an unready session prevents ordinary Adjustment/review/Correction reads, actions and Legacy Sync. Working requests use explicit selected Vendor filters. Refund Adjustment `vendorId`, terminal `economicVendorId` and legacy `observedVendorId` remain distinct. Exact detail, preview and application identities are validated before selected presentation; observed attribution never grants economic Correction authority.

The existing legacy list/detail/source/history presentation is reused within this page, both for selected work and inside a labelled expandable **Existing legacy inspection (all Vendors)** area. No dedicated null-Vendor screen, route, centralized dashboard, new model, unsupported null-only API or notification is introduced. Inspection uses the existing paginated global review contract and is not complete Finance exception discovery. Known observed-Vendor records retain manual-selection guidance and ordinary selected working controls. Under the owner's narrow Option B, only unassigned legacy records retain existing Acknowledge, Resolve and Reopen controls within inspection. They require the same exact review, Admin actor, status/freshness, guarded update, idempotency and audit authority; no Vendor is assigned or required for them. Global terminal Correction, monetary actions, Sync and backfill are not exposed there.

`GET /admin/finance/refund-reviews` continues to use its existing query filters. Frontend transport omits the incidental selected-Vendor header for this explicit-query Admin reader and for exact legacy detail/lifecycle contracts; backend permissions/contracts remain unchanged. Selected working terminal and legacy lists have independent bounded queries/pagination using the existing combined endpoint; the unused branch is requested with supported limit 1. No response field or backend reader is removed. Ordinary `POST /admin/finance/legacy-refund-reviews/sync` always carries the verified selected `vendorId`; the global backend capability remains intact.

Scope/session generations isolate working caches and invalidate action targets, delayed lists/details/previews/results and stale clicks. Reason/no-EFT drafts are bound to exact review freshness and displayed preview fingerprint; refreshed targets cannot reuse old confirmation state. In-flight operations are not declared cancelled/rolled back or automatically repeated on context changes. Inspection has independent Admin-session/exact-review ownership, so changing an unrelated selected Vendor does not transfer or revoke an already-submitted unassigned review's authority. Existing review outcomes are not financial resolution: Resolve does not apply Correction, alter source amounts, create accepted evidence, clear the classifier's financial review requirement or automatically reconcile a refund. Terminal reviews are a separate contract.

The origin audit established no retained actual null review/current supported null-producing financial scenario. `LEGACY_REFUND_NULL_VENDOR_CURRENT_OPERATIONAL_REACHABILITY_UNKNOWN` remains a finding description, not an application status or new rule. Synthetic null-record frontend fixtures establish defensive compatibility only. WP2 global/selected UNKNOWN reconciliation, production-scale performance, complete exception coverage, external consumers, deployed activation, earlier financial findings and WP3-A obligations remain open. No financial formula/writer, ownership, schema/migration, scheduler, Shopify, EFT or payment behavior changed.

### Admin Finance Scope Correction 04 — Payment Preparation

`/admin/finance/payment-preparation` uses the existing verified canonical AppShell Vendor context. Missing/unverified selection or an unready session prevents ordinary payment reads/actions, removes prior working data and invalidates confirmations. The independent optional ordinary Vendor filter is removed; no default Vendor or URL-driven switching is introduced. Existing search, status, period and bounded-list semantics remain.

Payout lists use explicit `vendorId`, readiness uses the existing explicit Vendor request/header contract, and R1 obligations use their existing Vendor path. Foreign lists, nested readiness latest Payout and obligation owner identities are rejected. The readiness DTO has no top-level Vendor echo: its owner is established by the explicit existing request/backend context and generation; no response field was invented. The page's existing payment detail is derived from the validated Payout list/readiness, not a newly added exact-detail endpoint. Ordinary preparation keeps `{vendorId, requestId}`; exact Payout actions keep their existing ID-specific endpoints and bodies, with response owner/ID validation. No new Vendor argument is added to exact-action endpoints.

Existing preparation, review, Mark Paid, cancellation, R1 review cancellation and zero-cash completion semantics remain. Manual EFT, bank attestation/time/reference requirements, reasons, no-EFT confirmations, target activation boundaries, historical versus target authority, whole payment units, same-Vendor grouping, source applications, debt, holds and financial calculations remain governed by existing backend contracts. Browser context is not financial authority.

The existing Preparation Failures component remains in selected work with exact Vendor resolution access. Existing global list/cursor/detail/history access is preserved in a labelled same-page expandable **Existing preparation failure inspection (all Vendors)** area; it is read-only and directs Admin to select the historical Vendor manually for existing resolution controls. No new route/dashboard, null-Vendor exception, global monetary operation or new filter is introduced. Existing failure producer records a verified historical Vendor. Resolution conditionally records OPEN→RESOLVED and an Admin/reason event; source inspection establishes no monetary write, payment retry or downstream eligibility reader. This does not attest payment success. Production population is not inspected. The Correction03 unassigned legacy-review exception does not apply here.

Admin/session/Vendor generations isolate working query keys and pre/post-await results. Confirmation captures exact existing payment snapshot, Vendor, stable request ID and existing inputs; scope/session or target changes invalidate it. Synchronous current-target and submission guards prevent stale/duplicate actions. Delayed results are not attributed to another Vendor; an already-submitted request is not declared cancelled/rolled back or automatically replayed. Failure inspection has independent Admin-session ownership, and selected resolution retains exact failure identity and existing 409/uncertain-response reconciliation.

Correction01–03 source, backend authorization/readers/writers/schedulers and all141 migration SQL identities are preserved. Correction05 integrated checks remain open, including combined-review unused-branch limit1 and exact/query legacy header semantics. WP2 global/selected UNKNOWN reconciliation, production-scale performance, complete exception coverage, external consumers, deployed activation, null legacy reachability, historical quantity and earlier financial findings remain open. No financial database/provider execution is part of this frontend correction.

### Correction 05 — integrated Admin Finance Vendor scope acceptance

The existing six working areas were accepted together: Admin Overview, Scheduled Settlements, Refund Adjustments, Payment Preparation, Settlement Approvals, and the existing `/finance` Transactions tab. They use the same verified canonical Vendor state. The Admin sidebar selector and existing `/finance` account-menu selector are presentations of that same context, not independent preferences. Browser acceptance exercises A→B→A navigation/reload, missing/pending/invalid selection, session invalidation, foreign exact references, action invalidation, and role denial. Request contracts intentionally differ: explicit query/body Vendor, Vendor header/resource path, or exact Admin object authority. No blanket Vendor-header rule is introduced.

Correction03's combined review optimization is verified against real route/pagination code and the real projection with mocked persistence. `terminalLimit`/`legacyLimit` and offsets are parsed independently by existing `resolvePagination`: limits clamp to1–250 with defaults50, offsets clamp nonnegative. The existing parser uses integer parsing; no stricter validation behavior is claimed. Both branch counts are separately computed without page limits; ordering remains lastObservedAt/id descending. This endpoint uses offset pagination, not a cursor. Limit1 on an unused branch does not limit the active branch or its total count. Branch errors remain explicit and independent through Promise.allSettled; error-associated zero counts are not financial zero or complete coverage. Existing global legacy inspection still pages its active branch with25 and retains supported filters/history; no required records are silently removed by a new filter.

Header omission for explicit-query review lists and exact legacy Admin detail/lifecycle contracts was exercised using actual Fastify route registration and actual authentication middleware, with token inspection, CSRF-token verification and financial persistence represented by controlled test doubles. Missing/invalid session is401; authenticated Vendor is403; cookie mutation without valid CSRF is403. Explicit query Vendor and exact review IDs are not replaced by an incidental header. Lifecycle actor comes from authenticated Admin, not request-body attribution; existing freshness/outcome arguments are forwarded unchanged. These are middleware/route/service contract tests, not real JWT/database financial acceptance. Header omission does not authorize global monetary work or change backend permissions.

New local acceptance evidence is `FIN_HOTFIX_01B3_6_ADMIN_FINANCE_SCOPE_CORRECTION_05_INTEGRATED_ACCEPTANCE`. All697 unique unit/contract cases and12 unique guarded browser scenarios passed; final isolated frontend TypeScript/build and diff check passed. The two original new-browser failures were locator/fixture assumptions about Transactions display and existing shell selector presentation, corrected without application changes. Existing raw console404 diagnostics are retained: startup/demo context-verification and ancillary shipping-configuration fixture requests, plus deliberate invalid Vendor responses; no page exceptions or ordinary wrong-scope financial requests were observed. No financial or bookkeeping mutation reached a real backend writer.

The WP2 global/selected UNKNOWN reconciliation is explicitly NOT EXECUTED here and remains for WP7 financial acceptance. Global backend position/breakdown and all477 backend/141 migration identities remain unchanged. Production-scale performance, complete exception coverage, external consumers, deployed activation, null legacy reachability, historical quantity, earlier financial findings and WP3-A dependencies remain open. No WP3-B implementation or production acceptance occurs; owner review remains required.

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

### WP4 — authoritative read-only financial source history (local acceptance)

The existing authenticated Finance Vendor resolver is reused for `GET /finance/obligations` and `GET /finance/obligations/:type/:id`. Supported exact types are `REFUND_ADJUSTMENT`, `VENDOR_DEBT`, `CORRECTION_CREDIT`, and `CORRECTION_DEDUCTION`. Vendor callers use their authenticated linked Vendor; authorized Admin callers use the existing selected `x-vendor-id` contract. Query overrides/activity filters are rejected. Anonymous requests return 401, foreign Vendor headers 403, missing/foreign typed sources 404, and contradictory related ownership/identity 409 without disclosing the foreign payload. No global monetary registry or mutation endpoint was added.

Each response is version 1, `readOnly:true`, scoped by audience/Vendor, with `asOf` and `timezone:Europe/Istanbul`. All related reads use one Repeatable Read, READ ONLY transaction. The reader does not call financial coordination/availability writers, acquire writer locks, create events, consume sources or call providers. It reuses WP1 source positions, `reconcilePayoutOffsetAuthorityInTransaction`, the nonlocking monetary source-authority reader and existing Credit/Deduction validators. The diagnostics helper exposes its already computed known attributable Debt subtotal only through an opt-in reader argument; default writer-facing output is unchanged.

The registry contains original typed sources once, never applications as additional obligations. It exposes the first 100 sources ordered by authoritative establishment date and exact typed identity, with explicit returned/total/hasMore/complete coverage. This matches the bounded source-list direction; it is not complete financial history or WP6 pagination. Exact typed detail works independently of loaded registry coverage, and reconciliation never truncates underlying authority to the displayed page. Detail loads all linked application, claim, source-event, coverage and existing payment-reference history. Attribution completeness is separate from loading completeness.

Amounts use decimal-string minor units and exact currency. Original amount and authoritative date are preserved; accepted evidence capture time or Correction authority applied time establishes the date, while unavailable historical dates remain null. Historical Refund Adjustment counters already include applicable ACTIVE applications and FINALIZED R1 claims; they are not added again. Historical ACTIVE includes existing DRAFT-associated applied authority and does not establish payment. Individually attributable Debt consumption requires exact finalized claim-linked offset evidence; aggregate offsets remain UNKNOWN with a separately labelled known attributable subtotal. Target PROVISIONAL, FINALIZED and RELEASED applications remain distinct. Released records do not consume current capacity. Whole Credit Settlement ownership and its target application are the same financial ownership; the latter/derivative references are marked corroborating where appropriate. Historical approved-origin Deduction coverage is separate from target partial consumption.

`availableMinor` comes from existing authoritative reconciliation. `outstandingMinor` is a source-specific projection of existing applied/finalized ownership, without deducting active reservations a second time: Refund Adjustment/Debt subtract reconciled historical applied and target finalized; Credit subtracts historical approved Settlement ownership and target finalized; Deduction also accounts for existing approved-origin coverage. Unknown authority yields null, never zero. These describe financial source capacity/application, not cash payment or a new lifecycle. Positive Credits are not netted into an invented aggregate debt balance.

Originating Order association is verified through accepted financial evidence, economic Vendor, historical SALE and local Order identity; current allocation assignment does not replace financial ownership. Existing source-origin Settlement/Payout references are distinguished from later consuming references. Later sale Orders are never assigned as the source origin. Missing associations stay UNKNOWN. Source ownership and related Settlement, replacement and Payout Vendor/currency are validated; foreign raw snapshots, actor/staff data, provider payloads, banking/contact information and sibling financial data are excluded from the allowlisted DTO.

Admin Refund Adjustments adds the shared read-only history beside its existing selected working area; reviews, Correction/fingerprint/reason/no-EFT controls, selected Sync and same-page global legacy inspection remain. Only the previously approved unassigned legacy Acknowledge/Resolve/Reopen exception remains; WP4 adds no mutation. `/finance` adds only Adjustments & Debt while retaining Overview, Transactions and Settlements. Registry, exact source and related Settlement cache keys include audience, verified Vendor and owner generation, with distinct inactive detail keys; missing verification disables reads, context/session changes remount detail state, and real transport failures never use mock financial data. Existing exact Order transaction and Admin Approval links retain the manual-switch convention.

Actual local evidence: `FIN_HOTFIX_01B3_6_4_FINANCIAL_SOURCE_HISTORY_IMPLEMENTATION`. Fresh PostgreSQL 16.15 and 18.3 prove source880=500+380, reservation/release/reuse, historical40/target60 finalization and cancellation for Adjustment/Debt, Credit ownership/release, Deduction100=50+50 and historical coverage, Correction Debt17.60 with historical10 and target7.60, nonzero known incomplete subtotal, registry100/101 exact detail, authorization, read-only consistent concurrency and no writer locks/writes. Guarded browser fixtures prove presentation only. The WP3-closed narrow WP2 UNKNOWN reconciliation obligation remains passed locally and its reader regressions were executed again. Production-scale acceptance, broader exception completeness, historical evidence gaps and WP5–WP7 remain outside this package.


### R01A historical Refund Adjustment application preview completeness

Existing `GET /admin/finance/refund-adjustments/application-preview` retains authenticated Admin authorization, required explicit `vendorId`, optional currency, existing DTO and query parsing. `previewPendingRefundAdjustmentApplication` now returns all matching PENDING/PARTIALLY_APPLIED positive-remaining candidates, ordered by `createdAt ASC`. Its `records`, `pendingAdjustmentCount` and `pendingAdjustmentTotalMinor` are complete for those predicates, independently of payable capacity. `netAfterPendingRefundAdjustmentsMinor` remains the existing candidate amount minus complete pending amount (or null without candidate amount), not an executable or reservation-adjusted payment amount.

The existing `limit` parameter bounds only the separate `diagnosticExclusions` sample. That sample remains default 100 and cannot establish complete excluded-population counts. It does not truncate financial candidate authority. No offset/cursor UI, new endpoint, DTO field, access policy, amount formula or lifecycle is introduced. Historical DRAFT consumes the complete candidate result using existing reservation/partial-capacity rules. The target calculation continues using its own complete source authority, with no change to target application logic.

## R02B — Complete Settlement and Financial Source registry access

This section supersedes only the WP3 latest-50 and WP4 first-100 registry retrieval descriptions above. Their historical implementation evidence remains intact. Owner-approved retrieval is **50 visible records per response for both registries**, including shared Admin Financial Source History. There is no total record/page/age cap. Other application pagination, Transactions and all financial processing remain unchanged.

Existing authenticated `GET /finance/settlements` and `GET /finance/obligations` resolve linked Vendor or authorized Admin-selected Vendor before reading. Registry requests accept `cursor` and the following optional query parameters; they never accept a Vendor query override. Exact detail paths `/finance/settlements/:id` and `/finance/obligations/:type/:id` remain independent of pages and reject query parameters.

Common filters: `q` (trimmed, case-insensitive literal substring over verified references), exact `currency`, `verification=VERIFIED|UNKNOWN`, `datePresence=all|known|unknown`, and canonical UTC ISO `from` inclusive / `before` exclusive. Existing protocol validation conventions reject invalid/duplicate/unknown parameters, unsupported enum values, contradictory ranges and changed cursor context. Search length above the existing 512-character reference-query convention is rejected explicitly, never silently truncated. Product descriptors are not searchable. Dates retain Europe/Istanbul presentation; UTC filter bounds do not change financial cutoff semantics.

Settlement-specific filters: existing `status=DRAFT|APPROVED|CANCELLED`, `contract=HISTORICAL|SETTLEMENT_SOURCES_V1|UNKNOWN`, and `dateField=createdAt|approvedAt|cancelledAt` (default createdAt). Search covers exact Settlement and authorized predecessor/successor identities, identity-checked selected-member local/external Order references and frozen labels, accepted refund references, typed source identities and existing Correction authority. Current operational assignment is not substituted for financial ownership.

Source-specific filters: `type=REFUND_ADJUSTMENT|VENDOR_DEBT|CORRECTION_CREDIT|CORRECTION_DEDUCTION`, exact existing projected `lifecycle`, and `lifecycleMissing=true|false`; dates apply to existing authoritative establishedAt. Search covers typed/raw source, verified originating local/external Order/refund references, Correction authority, exact originating/consuming Settlements and supported exact Payout relationships. Later sale Orders do not become source origins. UNKNOWN associations are not fabricated.

Additive metadata on both responses:

```ts
page: {
  requestCursor: string | null;
  nextCursor: string | null;
  totalRecords: number; // complete unfiltered authorized registry
  matchingCount: number; // complete authorized matching set before cursor/page
  query: NormalizedRegistryQuery; // normalized filters, excluding cursor
}
```

Existing `coverage.limit=50`, `returned` describes current rows, `hasMore` describes further matching rows, and `complete` means the first response contains the entire unfiltered authorized registry. Reaching the final continuation does not imply `complete=true`. Source `totalSourceRecords` equals unfiltered authorized count. No page subtotal becomes financial authority.

Keysets use Settlement `createdAt DESC,id DESC` with database ordering/comparison and source `establishedAt DESC NULLS LAST,type ASC,id ASC` with one explicit ordinal comparator. Versioned continuation envelopes bind authenticated actor ID, audience, resolved Vendor, registry, normalized query and page size. Strict canonical base64url/shape validation rejects malformed/mismatched context; tokens are position hints and confer no authorization. Every request reauthenticates and resolves scope. They do not establish an independent browser session contract.

Rows, counts, verified-reference evaluation and full financial reconciliation share existing Repeatable Read / READ ONLY snapshots. No writer coordination locks, event creation, financial preparation or provider calls are introduced. Search/filter/count precede page selection; exact history and residual authority are not truncated. Frontend Previous uses a cursor stack, navigation commits only after success, failed Next retains the confirmed page and offers Retry. Apply/Clear/Refresh restart navigation. Exact details remain separate from page cache keys; query/context changes clear obsolete targets. Existing session/generation/cross-tab ownership remains required.

This is live keyset navigation, not a frozen cross-request snapshot. Ahead inserts appear after refresh; behind inserts may appear while continuing. Deleted anchors remain usable because comparisons use their values. Updated ordering/filter attributes can move records and require refresh. Stable datasets traverse completely without omissions/duplicates. No new application-wide pagination framework or financial rule is introduced. External consumer assumptions and production-scale workload remain UNKNOWN.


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


### R04D — Settlement period metadata continuation correction

`GET /admin/finance/settlement-approvals/periods?vendorId=...&limit=...&cursor=...` retains its existing Admin authorization, Vendor/limit-bound opaque cursor, distinct period identity, deterministic newest-group ordering and oldest representative label. The production page remains20; the existing supported1–100 limit contract is unchanged. The source population is the authorized Vendor's complete Settlement metadata, independent of the current record page. No total-key, page-count or historical-age restriction is introduced.

The existing PostgreSQL query compares UTC timestamp-without-timezone columns to a continuation boundary. R04D binds the validated cursor ISO string including its UTC offset, rather than a JavaScript Date parameter that PrismaPg serializes without an offset before a timestamptz cast. This avoids session-timezone shifts; no financial timezone or period definition changes. Missing scheduled period/run evidence still uses existing created-month fallback; literal scheduled cycle keys retain precedence and are not reclassified.

The original601-record/61-period/limit7 failure was reproduced on fresh PostgreSQL16.15 and18.3 as7 keys followed by an empty continuation. Both corrected versions return7,7,7,7,7,7,7,7,5 with exact independently reconciled identities and labels. Focused record/history, filters, query binding, timezone, deleted-boundary and refreshed-first-page tests remain in the R04D publication. “Load More Periods” and its retry, exhaustion, retained selection and Vendor-generation guards are unchanged. Metadata remains a live keyset traversal, not a frozen multi-request financial snapshot; refresh starts a new discovery sequence.


### R04E2 — Read-only Refund Adjustment diagnostic discovery

Existing authenticated Admin `GET /admin/finance/refund-adjustments/eligibility-preview` retains its default bounded response and optional Vendor/Order/action filters. Existing `summary` continues to summarize returned, action-filtered records; it is not a full-population count. Additive `diagnosticCoverage` explicitly marks SAMPLED, complete=false, effective limit, returnedRecords and recommendedActionFilterAfterRetrieval=true. The parsed legacy offset still does not provide continuation; legacy clients must migrate to the opt-in contract for full discovery. No legacy retirement is claimed.

Opt in with `pagination=cursor`. Existing default100 and supported request sizes1–250 are reused without a total-record/page/age cap. Optional `vendorId`, `orderNumber`, `recommendedAction` (or compatible `status` alias), `limit`, `cursor` and `refundFinanceLedgerEntryId` are the only accepted fields; all HTTP values are strings. Existing Admin authorization and backend optional global diagnostic scope remain. No new UI/global monetary mode or Vendor override authority is created. The new mode accepts all existing declared classifier recommendations, including NO_ACTIVE_SALE_LEDGER, MULTIPLE_ACTIVE_SALE_LEDGERS and ECONOMIC_OWNER_MISMATCH; it does not add classification rules.

The reader classifies the complete scoped refund-ledger population in one Repeatable Read / READ ONLY snapshot. Returned `records` and `summary` describe the page. `page` carries requestCursor,nextCursor,hasMore,limit,returnedRecords,totalRecords,matchingRecords. `evaluation` carries complete=true,asOf,scope,populationSummary and matchingSummary; these summaries describe complete pre/post-action-filter classification independently of the visible page. Ordering is createdAt DESC then exact ledger ID DESC with deterministic string comparison. Continuation binds authenticated actor, Vendor, Order/action/exact query and page size; malformed or incompatible input returns400. A failed read is an error, never a successful complete zero. These are diagnostic counts, not payment eligibility or monetary totals.

Exact inspection uses the same GET with `pagination=cursor&refundFinanceLedgerEntryId=<exact-ledger-id>` and optional Vendor/Order scope. Exact inspection cannot be combined with a cursor or action filter. Missing/non-refund/out-of-scope IDs return404 without foreign detail. Queries without opt-in but supplying new cursor/exact fields are rejected rather than silently pretending to traverse. Exact access is independent of previously loaded pages. Existing valid legacy response fields retain their meaning.

`GET /admin/finance/refund-adjustments/application-preview` continues to return all existing financial candidates and unchanged monetary fields. Its original `diagnosticExclusions` remains a bounded sample; additive diagnosticCoverage labels it SAMPLED with recordsExamined. Opt in with `diagnostics=complete` (required vendorId,optional currencyCode/limit only) to additionally obtain `completeDiagnosticExclusions` and `completeDiagnosticCoverage` (COMPLETE,complete=true,recordsExamined,asOf). The original sample and financial fields are not repurposed. Complete counts use the same existing status/currency/remaining classification in a consistent read-only snapshot. No new page-size policy.

Controlled backfill continues using the original bounded legacy selector and unchanged confirmation,order,batch,transaction,actor,idempotency and creation authority. Neither new read-only function is called by backfill or a financial writer. Backfill beyond-window progression remains a separate open obligation. F07 is not completely closed by read-only discovery correction. External strict legacy schema assumptions and production-scale complete classification cost remain release-verification items.

### R04E4 — Explicit exact-ledger Refund Adjustment backfill

Owner-approved Option A extends the existing authenticated Admin `POST /admin/finance/refund-adjustments/backfill` with an opt-in body:

```json
{
  "mode": "exact_ledger",
  "vendorId": "verified-economic-vendor-id",
  "refundFinanceLedgerEntryId": "exact-refund-ledger-id",
  "confirmRefundAdjustmentBackfill": true
}
```

All four fields are required. No other body keys or query parameters are accepted in this mode. Arrays, empty/non-string identities, missing/invalid confirmation, `limit`, Order filters, cursor/pagination fields and conflicting query scope fail safely. Supplying an exact identity without the explicit mode, an invalid mode, or query-based exact fields returns400; an attempted exact request never falls back to legacy selection. Authentication and existing Admin authorization remain; the authenticated Admin ID supplies actor attribution. The Vendor is mandatory for this mode, not a new restriction on retained legacy backend capabilities.

Use the existing R04E2 complete diagnostic GET to discover and inspect candidates. Its recommendation or cursor is not mutation authority. Each exact request confirms only one ledger; multiple ledgers require separate requests. No UI, automatic loop, persistent confirmation token, new approval lifecycle or POST cursor mode is added.

The new service reuses the existing exact/full ledger reader inside the existing-style per-record transaction, after existing Vendor coordination. It reclassifies current financial evidence using the unchanged classifier, then invokes the unchanged financial creator only for CREATE_PENDING_ADJUSTMENT. It does not open a nested read-only GET transaction, change isolation/locks, reconstruct evidence or redirect Debt/Correction cases.

Successful responses preserve `ok`, `writesPerformed`, `summary` (eligible,created,alreadyExisting,skipped,failed), `createdRecords` and `skippedRecords`, adding `exactTarget` with vendorId,refundFinanceLedgerEntryId,inspected=1 and writerAttempted. Current ineligible or already-existing records return the established skipped outcome with writesPerformed=false; existing recommendations retain their meaning. A writer that returns no Adjustment reports failed=1/skipped=1. Unexpected SQL/writer exceptions fail the request after transaction rollback, without an automatic retry or a successful result. Missing/non-refund/out-of-Vendor IDs return404 without foreign detail; malformed requests return400; authentication/role errors retain401/403. Identity inconsistency during creation fails409 and rolls back. `writesPerformed` describes Adjustment creation; existing physical Vendor coordination is not a new monetary effect.

Legacy recognized requests without exact mode/identity remain bounded and unchanged: original Vendor/Order filters, default100, query maximum250, positive body maximum500, createdAt ordering, per-record transaction/partial-failure behavior and response remain. They do not gain continuation, and may revisit the same window. Existing legacy upsert-result accounting is preserved, including overlapping-request result semantics; committed unique Adjustment/event identities establish actual insertion. Complete historical reachability is provided by complete GET discovery plus separately confirmed exact requests, not by removing legacy bounds. No claim of production performance or external consumer migration.

### R04F — Order-related Finance retrieval; retained alias and Inbox boundaries

The active Order Detail Finance consumer now uses `getOrderFinanceRecords` in the existing client API facade instead of default `/finance` dashboard arrays. It requests existing `GET /finance/transactions?sourceShopifyOrderId=<persisted external Order identity>` pages and follows their existing cursor contract to exhaustion. The corresponding existing endpoint supplies100 records per page; no new page-size policy, total/page cap, date window or server response envelope is introduced. Only the requested Order within the authorized economic Vendor is retrieved, not the Vendor's unrestricted financial history.

OrderDetail.id identifies an allocation and must not be substituted for a local ShopifyOrder ID. Its sourceShopifyOrderId comes from the persisted external Order identity. The existing typed server filter resolves that relationship; displayed Order numbers and frontend relatedOrderId labels are not membership authority. The old client-side number/ID heuristic is removed from this consumer, preventing a different local Order with the same displayed number from being shown as related.

The facade returns `{vendorId,records}` only after normal page exhaustion. A foreign response scope, repeated identity/cursor, missing continuation, failed later request or abort fails the read rather than returning a successful partial result. Existing Order/Vendor/role query identity,readiness and undefined placeholder behavior isolate late responses. Existing Admin financial links/timelines use the resulting scoped collection; existing role visibility and exact-ledger navigation remain. A related-read error is shown inside the existing Finance panel. No financial calculation,writer,mutation,route,permission or storage key changed. Multi-request traversal remains live,not a frozen financial snapshot;production-scale Order rendering remains unaccepted.

Legacy `/finance` remains bounded(default100,shared query maximum250 with offset) for existing summary/compatibility consumers. Its separately complete summary authority is unchanged. FinancePage's primary Transactions and typed Order/refund references already use complete scoped search/pagination;legacy ledger-ID aliases already have exact detail fallback. Older non-ledger legacy aliases still depend on loaded arrays. They are NOT corrected or retired in R04F:local/external/allocation/refund aliases and duplicate displayed numbers require a reviewed complete-resolution/ambiguity contract before changing automatic selection behavior. No alias,identity priority or attribution rule was invented.

Vendor Inbox's existing current-load communication projection remains unchanged. It derives Finance events/search/action counts from the bounded loaded dashboard;this is not complete historical Inbox coverage. Complete underlying financial access remains available in Finance Transactions,including older Refund records independently verified beyond350 newer Sale rows. Expanding the Inbox would change feed visibility/action prioritization and needs an approved workflow rather than silently adding historical notifications. Latest nested Payout/invoice/split descriptors remain summaries,not complete relationship history;no new Vendor payment visibility or provider history was introduced. F09/F22 are not wholly closed.

### R04F2 — complete legacy Finance reference resolution (local correction)

`GET /finance/transactions` additionally accepts optional `legacyReferences`, a JSON array of `{type,value}` objects. Allowed types are `ledger`, `refund`, `shopifyOrder`, and `order`. Values must be nonempty strings of at most 200 characters; the existing query-string validation remains. Canonical typed reference parameters remain unchanged and cannot be combined with this legacy array. Authentication, the existing Finance Vendor resolver and active economic-authority filtering apply before records are returned. This is a read-only filter, not an arbitrary Vendor override or new financial operation.

The legacy vocabulary preserves actual existing projected relationships: `ledger` compares the canonical ledger ID; `refund` compares the existing projected `shopifyRefundId`/canonical `relatedRefundId`; `shopifyOrder` compares projected `shopifyOrderId`/canonical `relatedOrderId` (a local Order identity in the current real mapper); `order` compares the recorded Order label. Existing numeric/GID-tail and Order-label normalization is preserved. These names do not establish an additional external, allocation, Settlement, Payout, Adjustment or Debt relationship. Explicit canonical `localOrderId`, `sourceShopifyOrderId`, `refundRecordId`, and `sourceShopifyRefundId` contracts retain their distinct meanings and evidence requirements.

All supplied legacy aliases are considered as a union; each authorized canonical ledger record is emitted once. Existing descending `createdAt,id` ordering, 100-record response pages and 250-record internal batches are reused. The cursor is bound to the exact legacy query using a SHA-256 query digest; this is pagination identity, not a financial fingerprint. No candidate-count or page-count ceiling was added. Nonmatches are filtered on the server, so the browser does not download unrestricted Vendor history to resolve a reference.

`getFinanceReferenceCandidates` exhausts matching pages before returning success. Foreign response scope, unrelated/repeated identities, missing/repeated continuation, inconsistent terminal metadata, aborts and later-page failures reject the complete lookup. Successful zero, unique and multiple results are distinct from verification failure. Traversal uses the existing live keyset reader; it is not a frozen cross-request financial snapshot. Production-scale scanning, payload and rendering acceptance remain open.

FinancePage parses every supplied existing legacy URL alias without an identity-priority rule. A single exact ledger alias uses existing exact detail directly. Other aliases use complete discovery. One distinct match opens existing exact detail; multiple matches appear in the existing Finance detail area for explicit selection. Selection navigates to the existing `ledgerId` destination and rechecks detail authorization. No automatic first-match choice or Vendor switching. Vendor/session generation and reference identity isolate queries and manual row selections. Empty aliases are invalid; failed verification is retryable and never shown as not-found. Dismissal restores normal Finance navigation.

R04F scoped Order history and exact persisted membership remain unchanged. Inbox remains a current-load summary, nested references remain abbreviated, and external legacy consumers remain UNKNOWN. This does not retire compatibility APIs or claim complete F09/F22, production or Finance Workspace acceptance.

### R04G2 — recorded Scheduled Settlement inspection history

The existing Admin-only global operational section now uses three additional GET contracts. All require the existing authenticated Admin role, omit incidental selected-Vendor scope, and perform no financial operations:

- `GET /admin/finance/settlement-schedules/auto-draft-job-runs?cursor=...`: recorded JobRun registry, ordered by `startedAt DESC,id DESC`.
- `GET /admin/finance/settlement-schedules/auto-draft-job-runs/:id`: exact recorded execution independent of registry page; allowlisted status, UTC run date, timestamps, recorded counters, optional recorded error, branch counts and limitations.
- `GET /admin/finance/settlement-schedules/auto-draft-job-runs/:id/evidence?kind=outcomes|references|settlements&cursor=...`: independent child registries bound to exact JobRun/kind/evidence version.

Each of the four registries uses the owner-approved **50 records per page**, with no total-record/page-count cap or historical-age filter. Every page includes `readOnly:true`, `asOf`, `records` and `coverage`: `pageSize`, `available`, `totalRecords`, `knownRecords`, `returnedRecords`, `hasNextPage`, `nextCursor`. `available` means complete persisted metadata coverage is established; unavailable complete counts remain null. Independently valid outcomes remain accessible and paginated when another historical branch is missing, with `knownRecords` and explicit UNKNOWN full coverage. Exhausting known partial evidence is not represented as complete historical coverage. Duplicate JSON provenance entries retain their original positions; they are not additional financial obligations.

Run traversal uses existing keyset conventions with a persisted-ID tie breaker. Outcome order preserves skipped-array order followed by failed-array order. Reference order preserves persisted JSON order. Related Settlements use exact IDs ordered ascending. Child continuation is bound to the exact run/kind and a digest of current recorded/related evidence. Changed evidence, cross-job/cross-kind or malformed continuation returns400 and requires a fresh read of that registry; it never silently merges pages. Missing JobRuns return404, unauthenticated callers401 and Vendor callers403. Unsupported query fields are rejected. No Vendor query override or new authorization policy.

Every response's related reads share a Repeatable Read, READ ONLY transaction, including the compatible existing `auto-draft-job-status` reader. Separate pages remain separate snapshots; no frozen multi-request history is claimed. No financial coordination locks, writer transactions or isolation rules change. The existing latest-status response shape and its abbreviated100/20 evidence remain compatible.

Created references are persisted JSON provenance statements, not R1 claims or processing tasks. Matching requires exact recorded Vendor/Settlement identity and the existing structured cycle/date checks; contradictory/missing evidence retains existing labels. Date alone does not establish a relationship. A structured cycle-associated Settlement without matching job metadata remains `jobProvenance:UNKNOWN`; current Settlement state is explicitly separate from historical job outcome. Raw metadata/actors/provider payloads and global monetary totals are not exposed.

The existing System-wide scheduled job inspection retains latest status and adds recorded-run selection, exact-ID inspection and independent children. Global history state does not set the financial working Vendor or run date. Session/reference changes invalidate obsolete requests. Existing complete Settlement detail remains the line authority; summary lines are explicitly abbreviated, with the existing link and manual Vendor-switch boundary. No additional financial line reader or global action is introduced. PROCESSING is not worker-liveness proof; FAILED does not mean no DRAFT committed; recorded counters are not proof of complete financial membership. Recorded JobRun history is not a reconstruction of every scheduler invocation.

### R04H2 — complete read-only automatic Approval Recovery evidence

The existing Admin-only attempt and exact-attempt event GET contracts keep their current routes, filters, response arrays, cursor behavior and public page sizes. Their underlying Recovery assessment now reads all applicable persisted headers, attempts, events and exact frozen refund relationships inside the existing Repeatable Read, READ ONLY transaction. Public pagination never limits assessment evidence. Each Settlement's evidence is validated independently; an unrelated oversized or malformed history cannot make a valid chain unavailable.

`recovery.evidenceCoverage` is an optional additive inspection object: `complete`, `attempts`, `events`, `frozenReferences`, `adjustments`, and `refundEvidenceSnapshots`. Counts describe the exact Settlement evidence evaluated, not the displayed raw-history page. Complete retrieval does not imply supported or verified historical semantics: existing `evidenceStatus`, financial result, classifications and recommendations retain their meanings. Missing original proof remains unsupported/unresolved and contradictory relationships retain existing failure behavior. `asOf` remains assessment time within the response's snapshot, not historical execution time or a frozen multi-request session. Internal current consumers are compatible; external strict-schema compatibility/adoption remains a release obligation.

Only requested page/exact-attempt DTOs are projected for HTTP responses, using complete underlying chains. Existing raw attempt/event navigation and exact Settlement detail remain available. A pending, failed or null exact-event verification removes the selected row's earlier assessment; it cannot remain current successful evidence. The event continuation button now says “More events” because the existing API orders events ascending.

No new Recovery endpoint, mutation, permission, retry policy, page size, financial state or execution dependency is introduced. Actual Recovery and canonical financial writers do not consume this inspection projection. All execution, ownership, locking, financial formulas, schema and migration authority remain unchanged. Actual local proof and remaining production obligations are retained in `FIN_HOTFIX_01B3_6_R04H2_RECOVERY_COMPLETENESS_IMPLEMENTATION`; synthetic browser evidence is separate from fresh PostgreSQL 16.15/18.3 read-only runtime proof.


### R04I3 — complete Admin Diagnostics evidence access (local implementation)

Admin authentication/authorization remains mandatory. No selected-Vendor header grants Diagnostics access. Existing exact webhook detail and operational actions are unchanged.

- `GET /admin/diagnostics/webhooks`: preserves `limit`/`offset` (default 100, existing shared maximum 250 per response). Adds `search`, `topic`, `status`, `payload` and `eligibility` for the existing UI predicates across the complete population. Additive `coverage` identifies `matchingCount`, `returnedCount`, `offset`, `pageSize`, `hasMore`; `topics` covers the complete topic population. Existing `summary` describes the returned page. Default unfiltered retrieval uses database count/page queries; derived search/eligibility exhausts ordered internal 100-record batches without materializing the full result. Ordering is receivedAt DESC, ID DESC.
- `GET /admin/diagnostics/orders/:orderNumber/webhook-events`: retains existing identity and payload matching; adds offset continuation and coverage. The existing per-response maximum 100 remains a page boundary. Exact matching exhausts internal 100-candidate batches before deciding absence or derived guidance.
- `GET /admin/diagnostics/orders/:orderId/history/:kind`: exact local Order ID; `kind` is `finance-events`, `signals`, `repairs` or `webhooks`. Returns `orderId`, `kind`, allowlisted `records`, complete `matchingCount`, `offset`, `pageSize`, `hasMore`. New UI pages use the owner-proposed established size 50, with complete continuation. Shared request maximum 250 applies; webhook history retains its existing helper maximum 100 per response. No total-record cap. FinanceEvents use exact persisted Order FK, not reconstructed allocation history. Signals preserve Allocation/ledger associations and conflicting-Allocation exclusion. Repair operation matching precedes pagination. New metadata histories omit raw payloads, addresses, actor identity and internal FinanceEvent metadata.
- `GET /admin/diagnostics/reconciliation/history`: complete continuation of existing *current unresolved-work* evidence, 50 per UI page. Includes all supported current job/signal/failure categories except processing-review evaluation output, which remains in its existing dedicated section. It does not evaluate/mutate signals. Existing aggregation is reused, including full current-queue materialization before presentation pagination; local timings are not production-scale acceptance.

Each new history response uses a Repeatable Read/read-only snapshot. Inspector webhook subreads reuse the Inspector's transaction and resolved local Order. Standalone Order-webhook discovery and Return visibility now own equivalent read-only snapshots, so complete candidate exhaustion is coherent. Separate page requests are independent snapshots and existing client cache behavior remains; no frozen multi-request snapshot is promised. Concurrent dataset changes can shift offset boundaries. Stable-dataset equal-timestamp traversal is deterministic.

Inspector financial-event/signal/repair/webhook arrays remain explicitly labelled summaries with reachable complete history. Reconciliation's old 25-job/100-missing-signal arrays are labelled summaries with independent complete current-evidence navigation. Existing sync responses and exact linked-job arrays are completely rendered. Return visibility exhausts internal 250-candidate batches under unchanged matching/classification rules; its existing array contract remains compatible and no new Return UI is added.

No new history request invokes processing-review evaluation. Existing reconciliation/observability GET mutations, independent multi-signal commits, conflict errors and statement-snapshot boundary remain unchanged. Exact webhook payload preview remains under separate R04I4 security review; the 1,200-character preview is not redaction.

### R04I6A — persisted processing-review history

`GET /admin/diagnostics/processing-review/history` is an authenticated Admin-only, independent read-only history contract for the existing `shopify_orders_create_processing_review_required` / `diagnostics.shopify_orders_create_processing_review_required` / `DIAGNOSTICS` records. It does not expand the existing ACTIVE-default `/admin/signals` queue or add lifecycle authority. Parameters: existing `limit`/`offset` pagination (default50, existing maximum page size250; no total-record/page-count cap), optional exact `signalId`, and optional recorded `status` (`ALL`, `ACTIVE`, `ACKNOWLEDGED`, `RESOLVED`, `IGNORED`). Unsupported statuses and empty exact IDs return400; a missing exact identity returns an empty verified history page. No selected-Vendor header is required for this global Admin inspection. Anonymous and Vendor requests remain rejected.

The response contains `records`, `matchingCount`, `offset`, `pageSize`, `hasMore`, effective `status` and exact `signalId` or null. Records retain original ID, status, triggered/resolved timestamps and explanation, with the existing minimized signal projection plus allowlisted recorded webhook, first-detection and repair/resolution references. Raw webhook payloads, arbitrary metadata and inferred Vendor/Order ownership are not returned. This reader can expose original records whose Order association is unavailable; displayed metadata is recorded evidence, not a verified ownership link.

Existing `GET /admin/diagnostics/orders/:orderId/history/signals` additionally discovers unscoped processing-review signals through the original deterministic signal ID and exact persisted webhook metadata relationship. Type/rule/source must agree, Vendor/allocation/ledger remain unassigned, linked local Order and available canonical external identities must agree, and conflicting recorded/payload identities are excluded. Displayed Order numbers are not used. Missing/ambiguous associations are not backfilled; independent Admin history remains available. Existing allocation/ledger-associated history is preserved.

Each response uses the existing Repeatable Read/read-only snapshot architecture; separate offset pages remain live requests and can move under concurrent insertion/deletion. Pagination must not imply a frozen multi-request dataset. History navigation does not evaluate/reactivate/resolve signals, execute repairs/Recovery, call providers or alter financial evidence. Current financial review continues to use its unchanged complete predicate, not displayed historical pages.

The existing Diagnostics page adds only historical status/exact-ID navigation; the Inspector shows recorded status in its existing general signal history. Local evidence is retained in `FIN_HOTFIX_01B3_6_R04I6A_RESOLVED_PROCESSING_REVIEW_SIGNAL_DISCOVERY_CORRECTION`. OPEN-I5-02 layout, R04J Logo/provider questions, production workload/retention/external compatibility and R04I7 combined acceptance remain separate obligations.

## WP5 — read-only payment history and evidence

Owner-approved organization: retain the existing Admin Payment Preparation registry and actions; extend its detail. Vendor Finance adds Payments between Settlements and Adjustments & Debt. DRAFT, REVIEW, PAID, CANCELLED and CASHLESS_COMPLETED financial subsets are included. Other retained enum values are never relabelled as completed payments.

- `GET /finance/payments?pagination=keyset&q=&status=all[&cursor=...]`: authenticated linked Vendor, or persisted Admin with selected `x-vendor-id`. Vendor query overrides are rejected. Returns `PaymentHistoryRegistry` with `version:1`, `readOnly:true`, `scope`, transaction `asOf`, `items`, and existing `FinanceHistoryPage`. The 50-row page has deterministic descending `(createdAt,id)` ordering, complete authorized `totalRecords`, filtered `matchingCount`, and continuation to exhaustion. Search is literal case-insensitive payment-ID/payment-reference search over the complete authorized population, before paging. Status filtering supports the persisted Payout states. No total-record/page/age cap. Counts and monetary evidence do not derive from the displayed page. Traversal is live across requests, not a frozen multi-request dataset.
- `GET /finance/payments/:id`: independently authorized exact detail, independent of registry page/filter. No query override accepted. Foreign/unavailable exact identity returns 404; related ownership/currency or frozen membership conflicts fail closed with sanitized 409. It returns `PaymentEvidence`, not the operational Admin Payout DTO.

Both endpoints use the existing Repeatable Read / `SET TRANSACTION READ ONLY` snapshot pattern, without writer coordination locks or nested transactions. Every request rechecks persisted authenticated authority. Cursors reuse actor/audience/Vendor/resource/query/50-row bindings; they are navigation information, not authentication or financial authority. WP5D Option A is applied: no credential fingerprint, unique-login infrastructure or changes to existing cursor contracts. A replacement credential for the same authorized actor/scope may continue; expiry and credential-version revocation still apply.

Evidence is composed once, with an explicit Vendor-safe output and an Admin-only `admin` section. Exact payment lines, ledger identities, SettlementLine foreign keys, compatible allocations, R1 claims, Correction payout lines, approved Deduction coverage, and established target applications supply references. Target applications are labelled Settlement evidence, not an additional payment deduction. Related cancelled/released attempts are linked by exact common Settlement membership, with no invented successor relationship. No later sale Order is assigned an originating source obligation.

All money uses decimal-string minor units and exact currency. `approvedMinor` is the compatible captured approved amount, or one complete verified historical approved Settlement membership; partial/multiple historical headers leave it UNKNOWN. The executable-at-preparation and frozen values come from the persisted Payout amount, not a new current execution grant. Recorded amount requires PAID plus its retained paid date. Existing 1,000 TRY approved / 100 TRY offset / 900 TRY recorded authority stays distinct. Separate 400 and 88 TRY records stay separate identities. No header sum or new residual calculation is introduced.

Vendor output excludes banking snapshots/current bank profiles, staff actors, internal notes/reasons, raw metadata and failure/Recovery payloads. Invalidated prepared authority is excluded; legitimate completed financial history is retained, subject to exact related-owner checks. Admin output separately allowlists captured destination/provenance and current Vendor profile; version change alone is not destination mismatch. Current profile information cannot fill missing history. Existing Vendor own-bank self-view remains separate.

Lifecycle dates come only from dedicated persisted evidence: created/paid/EFT attestation, compatible capture/completion/release, R1 cancellation/cashless audit and exact PAYOUT_PAID recording event where applicable. REVIEW commencement, Payout approval transition, and generic historical cancellation/cashless dates without dedicated evidence remain unavailable. `updatedAt` is labelled Last updated only. Manual PAID/EFT evidence is an Admin declaration, not independent bank confirmation. An actual cashless Payout is no EFT; zero-net closure without Payout stays in Settlements and never becomes a synthetic payment row. Finance presentation uses Europe/Istanbul.

Typed exact links open the existing selected-Vendor Admin Settlement/Financial Source workspaces or Vendor Finance panels. They never switch Vendor automatically. Session/context-owned keys and generation resets prevent obsolete details after A–B–A/session changes. Read-only evidence is independent from existing action DTOs and confirmation targets. Failed real HTTP never falls back to mock financial evidence.

WP5 source-evidence coverage is independent of recorded claim lifecycle. Each returned source reference includes `authorityVerification` and `authorityReason` from the existing complete source-specific Finance reconciliation, within the owning payment snapshot. `coverage.referencedSourceAuthority` summarizes those referenced authorities; it is not a claim that unavailable historical attribution has been reconstructed. A recorded FINALIZED claim remains visible as that recorded state when its source proof is UNKNOWN. No source amount, residual or consumption formula is reimplemented.

`offsets` allowlists exact own-Payout Vendor Debt offset events. An existing exact finalized R1 claim/event relationship is labelled `ATTRIBUTABLE_R1_OFFSET` with its verified typed source relationship. Otherwise the event remains `HISTORICAL_AGGREGATE_OFFSET` with UNKNOWN individual source association. These corroborating/aggregate records are not additional deductions and are never added to claims or subtracted from the frozen payment again. Related event Vendor, currency, Settlement and ledger ownership are checked; raw event metadata is excluded.

The new Payments tab is Vendor-only. Admin exact payment references entering shared `/finance` present a link to existing Admin Payment Preparation rather than a second Admin payment registry. Selected-Vendor exact evidence remains available through the scoped backend reader and existing Admin detail workspace.


## WP6 — approved Finance record dates, payment period and search

Owner decisions O1–O3: Transactions remains financial-record history, not sales reporting. Its primary date and range use the persisted FinanceLedgerEntry.createdAt. Recorded paid/maturity/Order/Settlement evidence remains separate. Vendor Payments has one Recorded paid period, with no date-basis selector. New calendar controls use Europe/Istanbul, Monday-start full weeks, full months and unrestricted All time default. They do not alter existing UTC Settlement identities, scheduler cutoffs, preparation months or Adjustment updated-day predicates.

- `GET /finance/transactions` accepts optional `createdFrom` (inclusive) and `createdBefore` (exclusive) canonical UTC ISO instants. Invalid/reversed intervals return 400. The complete authorized ledger query applies these predicates before existing search/filter matching and keyset pagination. Bounds are part of the existing cursor context. No-date requests retain the prior cursor shape, page size and exact-reference constraints. Paid status does not replace the primary ledger-created date. Late record creation is not presented as the original business occurrence date.
- `GET /finance/payments?pagination=keyset` accepts optional `paidFrom` (inclusive) and `paidBefore` (exclusive) canonical UTC ISO instants. With a bound, only PAID rows with retained paidAt match; status/search combine using AND. Missing dates, DRAFT/REVIEW, CANCELLED and actual no-EFT cashless records remain available without this restriction. No fallback from updatedAt, preparation or Settlement dates. Date predicates apply before matchingCount and 50-row pagination; authorized totalRecords remains independent. Exact payment/Settlement/source detail access remains independent of visible page/range. Query/cursor validation extends only the payments resource; no credential binding is introduced. No-date cursor/query shapes remain compatible.
- Vendor entered through-day values normalize to the following Istanbul calendar day's exclusive start. Named Transactions intervals resolve when selected and remain fixed in query/cursor state during traversal. Historical Istanbul timezone rules are used, not a universal fixed UTC+03 offset. All time omits bounds; no total-record/page/age cap.
- Existing Admin Payment Preparation complete search now includes persisted Payout.id and paymentReference alongside its existing fields. The explicit `Preparation month (UTC)` label preserves its UTC key. UTC month labels cannot drift into the previous month in a western browser timezone. Search date labels align with Istanbul instant presentation.
- Admin Refund Adjustments labels its existing range `Updated day from (UTC)` / `Updated day through (UTC)`. It preserves updatedAt with its existing createdAt fallback and inclusive UTC days. This is not original refund occurrence or Source History establishedAt.
- Affected Finance instant callsites use the existing Finance-specific Istanbul formatter; the generic operational formatter remains unchanged. Settlement Approvals changes only genuine activity timeline presentation, not literal period/cycle formatting. The same instant 2026-03-31T22:30:00Z displays 1 April 01:30 Istanbul while remaining March under the existing UTC preparation-month predicate.

Activity queries never enter financial execution requests or current balance/source residual calculations. Overview position remains independent; an older unpaid Settlement remains current even when outside an activity range. Existing authorization, economic ownership, selected-Vendor/session/query generations, complete search and independent exact lookup are preserved. No schema, monetary formula, financial writer, banking, activation or provider behavior changed.

Local evidence: FIN_HOTFIX_01B3_6_WP6_SEARCH_DATE_FILTER_IMPLEMENTATION. Actual PostgreSQL 16.15/18.3 reader/auth and proportional WP5 regressions; component/transport tests; actual implemented UI with guarded synthetic HTTP browser scenarios; UTC/Istanbul/Los Angeles process checks; builds/typechecks and isolated frontend compilation. Exact cases, original failures, corrected reruns and limits are in that publication. Browser fixtures do not establish database authority. Local acceptance does not establish combined WP5/WP6 publication or production acceptance. The portable inventory retains all65 preceding cases and adds1WP6 (66 total); the two complete Docker campaigns and backend-backed smoke gate remain mandatory at separately authorized publication.


### Combined WP5/WP6 contract acceptance

The payment registry/detail and transaction interval contracts above were validated together with exact related Settlement/source navigation. Complete paid-period counts/continuation do not constrain exact-detail access or current outstanding financial authority. Actual 16.15/18.3 reader and authenticated route evidence is distinct from guarded synthetic HTTP browser fixtures. No contract field, formula or authority was added by combined acceptance. Both final-head CI jobs explicitly run the WP5/WP6 PostgreSQL namespaces using the repository-owned disposable runner; remote acceptance and owner review remain pending until established separately. Deploying the new frontend requires the matching new backend readers/query support; existing frontend requests remain supported. No schema or migration change.


## WP7 consolidated timezone and Payment Preparation corrections — local acceptance

Owner decisions D1/D2/D3 are implemented in the isolated unstaged candidate derived from released `97f48334e5d2c0465f61d98bceec3143e37c9d59`. Applicable human business-event presentation uses explicit Europe/Istanbul helpers. The generic formatter keeps its legacy default for explicit exceptions. Literal calendar dates use a separate validated UTC-literal formatter. Existing UTC Settlement/preparation/run/cycle and Adjustment updated-day identities, approved Finance calendar filters, Support reporting predicates, technical evidence, explicit-offset EFT declarations and provider values remain unchanged. Runtime TZ, database sessions, dependencies, scheduler03:00UTC/06:00Istanbul, Logo serialization and source timestamps are not changed.

Admin candidate discovery uses existing eligible ledger/whole-Credit counts independent of latest Payout existence. The `ready` response field and `ready_to_prepare` query key remain compatible; visible wording is To prepare / Preparation estimate. Request preparation invokes the unchanged guarded writer and confirmations. The M2 values are Ledger / Credit net estimate, Debt offset preview and After debt preview. They are explicitly limited estimates, not complete checked quotes, frozen Payouts or payment permission. Deduction/approved-coverage/R1/target and whole-approved-unit safeguards remain in preparation authority. A candidate may be rejected by those existing validations. All-time Vendor gross is no longer the candidate amount; persisted payment gross/components remain.

`blockedRowCount` retains its existing API population but no longer creates user-facing Needs review, Hold or Missing payment evidence warnings. Exact hold/dispute/refund-evidence explanations and actual preparation errors remain. UI and backend search share a pure presentation helper, with no financial selection/calculation. Debt preview and remaining debt are not labelled refund-specific without proof; execution pending is an existing lifecycle, not an export assessment. Negative draft review guidance remains.

Vendor Transactions retains V1: a small read-only ledger/Credit preview, balance debt and applicable current R1 outstanding/after-reservation aggregates. It removes operator workload counts, duplicated current policy and repeated historical payment evidence. Existing own-profile link and Overview/Payments/Settlements/Adjustments & Debt/Transactions remain. Current obligations never replace frozen offsets; unavailable evidence stays UNKNOWN. No Vendor financial action is added.

Focused local acceptance: PostgreSQL16.15 and18.3 each passed13 lifecycle/safeguard/pagination scenarios, five exact guidance controls, one repository-owned new reader regression and five actual authenticated route assertions. Reader observations and independent committed membership preserve financial authority. Candidate500 after paid500 remains distinct from historical gross1000. An unrelated Settlement problem permits healthy500 while same-Settlement unverified refund evidence still rejects. Whole Credit ownership and prior11 WP7 financial cases per major are retained where unchanged rather than repeated.

Targeted component/unit suites passed after explicit timezone/copy expectation updates; original failures and corrected executions are retained. The implemented guarded browser scenarios cover four viewer timezones, literal Support dates, Admin M2, Vendor V1/current R1, exact records, genuine holds/waiting/debt and three existing portable context/history cases. All66 retained browser identities and seven synthetic fixture hashes remain unchanged; the full two pinned Docker campaigns remain mandatory at separately authorized GitHub publication. Synthetic HTTP screenshots are separate from actual PostgreSQL/route evidence.

Local writer-body comparison verifies111 unchanged Finance service functions; only nine read-only presentation/queue function bodies differ. All141 migrations, schema, other financial writers, provider integrations, operational deadlines/schedules, authorization and activation configuration are unchanged. No production access, provider call, commit/push/merge or deployment occurred. Local acceptance does not constitute formal Finance Workspace closure or production acceptance.

Evidence publication: `FIN_HOTFIX_01B3_6_WP7_CONSOLIDATED_TIMEZONE_AND_PAYMENT_GUIDANCE_IMPLEMENTATION`. Six independently evidenced local roots are recorded separately from all48 prior entries. The FIN-UI-006 entry is explicitly payment-scope only; broader Scheduled Settlements/frozen-versus-current obligations are not silently closed. Conditional non-UTC Prisma risk, canonical runtime-calendar dependency, exact Logo questions, historical UNKNOWNs, external consumers, production workload/retention, FIN-DESIGN-011, activation/reversal, invoice concurrency/interruption, Recovery/provider requirements,01C/01D and P05 remain.


## 01C local candidate — financial sources and exact preparation

GET /finance/obligations and GET /finance/obligations/DIRECT_REFUND/{ledgerId} use existing authenticated economic Vendor scope. The direct source exposes original, historical reserved/applied, target provisional/finalized/released, outstanding and available minor-unit amounts with verification and exact related records. Origin references corroborate the same authority. The existing source and Settlement registries support exact related references and the DIRECT_REFUND filter on sources.

Settlement registry and exact detail expose preparation.kind (PAYOUT, FINANCIAL_CLOSURE_NO_EFT or UNAVAILABLE) and reason. Both Admin callers require exact Vendor and Settlement identity. POST /admin/payout-batches/prepare returns a Payout envelope or zero-closure identity. Recheck all rules at execution. Existing in-flight R1 and historical actions retain persisted dispatch. Legacy Vendor-only preparation is rejected. Historical confirmed transaction rollback handling retains its existing bound. Target preparation does not acquire a new retry policy.

The exact payment guard checks qualifying prior omissions at preparation, REVIEW and completion. A currently outstanding refund alone proves no prior omission. Later evidence follows the established carry-forward path. A contradictory zero target header is rejected by the contract resolver. Historical field-specific monetary consistency errors remain supported.

### 01C historical Adjustment inspection and schedule previews

Existing source position and history fields legacySettlementProvisionalMinor, legacySettlementFinalizedMinor and legacyReleasedMinor report signed historical application ownership. The active components are subsets of legacyAppliedMinor. Available capacity is never increased by a second copy of those amounts. A verified fully owned historical source can report zero available with an unavailable establishment date. The exact approved historical exception exposes its creation instant as establishment evidence through the existing contract. No webhook payload or digest is returned for this purpose.

A schedule preview encountering SETTLEMENT_MONETARY_HISTORICAL_AUTHORITY_UNRESOLVED isolates the affected Vendor with a null preview, blocked reason and canCreateDraft false. The numeric summary retains its existing zero contribution for an unavailable preview. Admin displays an unevaluated amount for that row. Other eligible Vendors continue. Unexpected errors still propagate. Existing authentication, pagination and payment action contracts are unchanged.

### Test Order #1001 historical visibility

No new endpoint is introduced. Existing scoped source history retains the exact cancelled Adjustments and original amount with zero outstanding and available authority when the one-time retirement evidence is verified. Active Finance position excludes those two retired sources. The operation has no Vendor execution surface. Unrelated records and normal approval, banking and payment rules retain their existing contracts.
