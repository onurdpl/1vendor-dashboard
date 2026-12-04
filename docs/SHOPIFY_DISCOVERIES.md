# Shopify Discoveries

## Purpose
- Capture confirmed Shopify integration discoveries before live Shopify-dependent implementation begins.
- Give future phases a single reference point for verified Shopify behavior, known limits, and open questions.
- Reduce accidental invention of Shopify behavior during backend ingestion, fulfillment, and refund work.

## Confirmed Shopify Behaviors
- There is one Shopify store.
- Vendors do not connect their own Shopify stores.
- Products and SKUs are listed once in Shopify.
- Active vendor, stock, and price are managed by an external inventory/orchestration system.
- This application starts from post-order operations, not catalog or inventory ownership.
- Frontend must not call Shopify directly.
- Shopify Admin API access token must remain backend-only.
- Shopify webhook secret must remain backend-only.
- Vendor isolation must be enforced by backend logic and database access rules.

## Current Integration Boundary
- Shopify is the source of truth for commerce and order creation.
- This app owns post-order operational state:
  - allocations
  - assigned vendor ownership
  - fulfillment workflow
  - reassignment
  - audit trail
  - finance reporting
  - diagnostics and attention states
- Before implementing Shopify-dependent behavior, review this document.
- If operational uncertainty remains, ask Shopify AI before implementation.
- Do not invent Shopify behavior.

## Canonical Shopify Shop Domain
- Production webhook verification must use Shopify's canonical `shop.myshopifyDomain`, not a historical or accepted alias.
- Canonical identity must be verified with this backend-only Admin GraphQL query:

```graphql
query {
  shop {
    id
    name
    myshopifyDomain
    primaryDomain {
      host
    }
  }
}
```

- On July 11, 2026, both Admin GraphQL endpoints accepted the configured Admin API token:
  - `https://sporgym-3.myshopify.com/admin/api/2026-01/graphql.json`
  - `https://xgi47p-3k.myshopify.com/admin/api/2026-01/graphql.json`
- Both endpoints resolved to the same Shopify shop id and shop name, but Shopify returned canonical `shop.myshopifyDomain` as `xgi47p-3k.myshopify.com`.
- `SHOPIFY_SHOP_DOMAIN` must therefore contain `xgi47p-3k.myshopify.com` for production.
- Alias domains may continue to work for Admin API requests, but they are not acceptable for webhook verification after commit `925447f3` because webhook validation compares `X-Shopify-Shop-Domain` with `SHOPIFY_SHOP_DOMAIN`.

### July 11, 2026 Production Webhook Ingestion Failure
- Production root cause:
  - Render had `SHOPIFY_SHOP_DOMAIN=sporgym-3.myshopify.com`.
  - Shopify webhooks sent `X-Shopify-Shop-Domain=xgi47p-3k.myshopify.com`.
  - Commit `925447f3` added shop-domain enforcement.
  - Backend rejected otherwise valid Shopify webhooks with `403 shop_domain_mismatch`.
- Symptoms:
  - `orders/create` deliveries were rejected before ingestion.
  - `VendorAllocation` rows were never created.
  - Vendors did not see new Shopify orders in their workspace.
  - Cancellation reconciliation could not run for those orders because the original order ingestion never happened.
- Evidence:
  - Production Render logs showed `shop_domain_mismatch`.
  - Admin GraphQL verified both hostnames reached the same shop id.
  - Shopify returned canonical `shop.myshopifyDomain=xgi47p-3k.myshopify.com`.
- Verified fix:
  - Render `SHOPIFY_SHOP_DOMAIN` was updated to `xgi47p-3k.myshopify.com`.
  - No code change was required.
  - No webhook secret change was required.
  - No Admin API token change was required.
- Validation:
  - New Shopify order `#1108` produced an accepted `orders/create` delivery.
  - Local order ingestion created the expected `VendorAllocation`.
  - The order appeared immediately in the Yali Spor vendor workspace.
- Lesson learned:
  - Do not rely on historical `.myshopify.com` aliases when configuring webhook verification.
  - Always verify canonical Shopify identity through `shop.myshopifyDomain` before changing production Shopify environment variables.

## Turkey Address2 District Split
- Shopify Support confirmed that Turkey checkout neighborhood/district (`İlçe`) is not exposed as a separate Order API, webhook, or GraphQL field.
- Shopify merges the address line 2 value and neighborhood/district into `address2` using its reserved Unicode delimiter.
- Sporgym uses Shopify's official `@shopify/worldwide` `splitAddress2()` behavior only for Kargonomi outbound destination resolution.
- This split is not persisted back to `ShopifyOrder`, does not change Shopify ingestion storage, and does not change vendor-facing order APIs or UI display.
- If `splitAddress2()` cannot identify a neighborhood/district, Sporgym must not guess by parsing apartment or free-text address content.

### Temporary Sopyo order-create district/neighborhood compatibility
- Live Sopyo order-create validation required `shipping_info.neighborhood` (`shipping info.neighborhood alanı gereklidir.`) and later `billing_info.district` (`billing info.district alanı gereklidir.`). The controlled payload already derives shipping district through the official Shopify address2 split.
- The controlled Sopyo one-shot payload now derives billing district from retained `billing_address.address2` using that same existing helper. It requires a safe split and checks the retained evidence against the persisted billing district snapshot; province is not a fallback. If billing district cannot be derived, creation remains blocked.
- Later live Sopyo validation also required `billing_info.address` (`billing info.address alanı gereklidir.`). Only for this controlled Sopyo payload, nonblank retained Shopify billing address lines 1 and 2 are joined in their original order with `, `; one available line is used alone, and no lines block creation. Shipping address is never a billing fallback. The independent safe billing-district gate still applies, so a line-1-only address can be composed but cannot currently pass the one-shot district check without line 2 evidence.
- **Current retained Shopify evidence and the address helper do not provide distinct, semantically explicit shipping or billing neighborhoods.** After a safe split, this Sopyo payload sets each neighborhood to its corresponding derived district. District and neighborhood are not thereby semantically identical. If authoritative explicit Shopify neighborhood evidence becomes available, the approved rule is to prefer it, but those sources and branches are not implemented or testable today.
- These are **temporary Sopyo-only compatibility rules**, not generic Turkey-address or Shopify rules and not rules for future integration providers. Do not move them into shared Shopify address helpers or reuse them automatically for another provider. Verify each future provider's own address-field contract from its documentation or live evidence, including its address composition and neighborhood semantics. Revisit the district/neighborhood fallbacks if Shopify provides reliable explicit neighborhood fields or Sopyo changes its contract.

### Automatic Sopyo order delivery — Phase A intent only
- Normal `orders/create` ingestion persists one durable, vendor-allocation-scoped Sopyo push intent only for a **new** allocation whose frozen outbound snapshot is `VENDOR_INTEGRATION` + `SOPYO`, after its allocation line items are written in the same database transaction. The intent stores the allocation ID as Sopyo `orderCode` and the allocation's assigned vendor, without customer data or credentials.
- Phase A makes **no Sopyo HTTP request** and enables no automatic external push. A later dispatcher must validate the reconstructed, allocation-scoped payload before any send; the successful one-line `#1138` test does not establish general monetary mapping.
- Historical allocations, Current-State Repair, split children, legacy `NULL/NULL` snapshots, Kargonomi, and other integration providers are outside this V1 intent path. Future providers must not inherit Sopyo-specific delivery or address rules automatically.

### Automatic Sopyo order delivery — Phase B manual dispatcher
- Phase B adds a durable dispatcher for exactly one selected `SopyoOrderPush` ID, originally exposed only through a manual operator invocation. It atomically claims a `PENDING` row; concurrent invocations cannot both send it. Phase C below adds a separate, disabled-by-default startup worker that delegates to this unchanged dispatcher; neither phase dispatches inside Shopify webhook ingestion.
- The dispatcher verifies the push/allocation vendor identity and frozen `VENDOR_INTEGRATION` + `SOPYO` snapshot, then reconstructs the payload from persisted allocation/order/line and the unique processed `orders/create` evidence. It reuses the proven Sopyo-specific address builder; its district, neighborhood, and billing-address compatibility rules are **not** general provider rules.
- Sporgym explicitly maps Sopyo `total_price` to the allocation's vendor merchandise amount; `order_items[].total_price` is that supported line's merchandise amount. Customer checkout shipping collected by Sporgym is excluded from both. This is a **Sporgym business mapping decision**, not a confirmed semantic guarantee from Sopyo documentation, and must not be reused automatically for another integration provider.
- V1 external create remains limited to one allocation, one order line, TRY, zero discount, taxes included, positive quantity, and matching unit-price/line amounts. Checkout shipping may be zero or positive, but the persisted Shopify grand total must equal vendor merchandise plus checkout shipping exactly; missing, negative, or unreconciled shipping blocks before any Sopyo call. Other unsupported monetary shapes remain `BLOCKED`. This does not define a general Sopyo monetary contract or introduce a separate Sopyo shipping-price field.
- After authenticating with that allocation's assigned vendor credential, it performs an exact paginated `order_code[eq]` lookup before create. One compatible `SOPYOAPI` match is reconciled to `SUCCEEDED` without POST; conflicts or multiple matches require reconciliation. Zero matches permit **at most one** create POST. A confirmed success stores the Sopyo order ID. Definite rejection is `BLOCKED`; ambiguous create outcomes receive one exact follow-up lookup and otherwise remain `RECONCILE_REQUIRED`, never blindly reset to `PENDING` or automatically resent.
- A separate explicit `SOPYO_PUSH_RECONCILE_ONLY=1` invocation performs lookup without create for `RECONCILE_REQUIRED` or processing older than 30 minutes. It never treats elapsed time or an empty lookup as proof no earlier POST happened. Neither mode persists credentials, customer PII, a payload, or a raw provider response.
- Only after an operator has reviewed a read-only production precheck, the backend-shell command is `SOPYO_PUSH_ID='<verified push ID>' node scripts/sopyo-order-push-dispatch.mjs`. For lookup-only recovery, add `SOPYO_PUSH_RECONCILE_ONLY=1`. Do not run the create-capable command speculatively or in a loop.

### Automatic Sopyo order delivery — Phase C pending worker
- A Sopyo-specific, in-process backend poller delegates bounded, oldest-first `PENDING` push IDs to the unchanged Phase B dispatcher. `PENDING` is the only automatic candidate state; Phase B still owns the database claim, vendor isolation, payload validation, lookup, and at-most-one create POST. An ingestion transaction never calls Sopyo.
- The worker is disabled by default through `SOPYO_ORDER_PUSH_WORKER_ENABLED=false`. Enabling it requires explicit `SOPYO_ORDER_PUSH_WORKER_INTERVAL_MS` and `SOPYO_ORDER_PUSH_WORKER_BATCH_SIZE`; the repository assumes no production cadence or batch size. No Render environment change is included in Phase C implementation.
- `PROCESSING` and `RECONCILE_REQUIRED` remain operator-controlled lookup-only recovery through Phase B. `BLOCKED` and `SUCCEEDED` are not automatically selected. There is no automatic reconciliation or blind retry.
- The production backlog before Phase C rollout was reported as one `SUCCEEDED` push and zero rows in every other state. This is rollout evidence, not a continuing invariant. Future provider integrations must not inherit these Sopyo-specific rules automatically.

### Sopyo push-identity delivered observation
- A successful per-allocation `SopyoOrderPush` can supply durable delivery provenance without local tracking or an inbound Vendor Integration client. The Sopyo delivery poller uses the assigned vendor's credential to read that push's numeric Sopyo order ID and requires exact returned ID, allocation order code, `SOPYOAPI` type, and status `6` before recording the canonical observation.
- A production-safe structural diagnostic confirmed that `GET /api/v2/orders/{id}` returned HTTP 200 with numeric-order detail under the object `body.data`: `data.id`, `data.order_code`, `data.order_type`, and `data.order_status`. The numeric-detail client reads and validates those four fields from `data`; no other provider fields or alternate response shape are assumed.
- Retained numeric-detail GET evidence for a separate historical Sopyo test order included `cargo_info.company` and `cargo_info.tracking_no` (both null in that read); retained Sopyo support correspondence identifies `company` as the free-text carrier-name field. The operator-only detail diagnostic can now report only those two cargo values or null when absent, after the existing pushed-order identity check. This does not establish whether the current production order has tracking; the delivery poller and observation authority do not consume these diagnostic cargo fields.
- The existing tracking-based Sopyo path remains for allocations without a push intent. An unresolved push cannot be bypassed by tracking; after success, tracking may establish delivery only for the same Sopyo order ID. The first database-timed observation wins and is never overwritten. No historical observation is backfilled.
- The separate operator numeric-detail command is read-only for business data: it performs local SELECTs, Sopyo login, and at most one order-detail GET. Failures report only allowlisted stage/reason metadata and an HTTP status when a response exists; raw provider bodies, exception text, and secrets remain suppressed. This diagnostic change does not alter delivery authority or FIN-BUG-003 logic.
- Finance still consumes only the provider-neutral, frozen-source-aligned `AllocationDeliveredObservation` plus the frozen SALE delay. This path does not change settlement or payout rules. FIN-BUG-003 is CLOSED after a natural Sopyo status-6 observation and read-only Admin settlement preview verified the derived payable SALE result for order `#1141`; see the canonical evidence in `docs/FINANCIAL_BUGS.md`.

### Sopyo shipment intent foundation (no Shopify submission yet)
- `SopyoShipmentIntent` is internal Sopyo cargo provenance and a future Shopify shipment-work intent, not inbound Vendor Integration client evidence or delivery authority. It requires an actionable Sopyo-frozen allocation, a matching successful per-allocation Sopyo push, exact numeric Sopyo order ID/order code/`SOPYOAPI` identity, and nonblank bounded carrier/tracking. Its frozen Shopify Location GID may be NULL; no intent is backfilled.
- The first verified carrier/tracking pair and database-timed first observation are preserved. Exact replay returns the same intent; a different later pair leaves the first pair untouched and moves the intent to `CONFLICT` with a bounded reason. Sopyo's cargo correction semantics remain unknown.
- The intent schema distinguishes cargo verified, Shopify selection/submission pending, outcome unknown, reconciliation pending, confirmed, and conflict states for later work. That initial foundation package did not select fulfillment orders, call Shopify or Sopyo, create a fulfillment, project allocation tracking or shipping status, or change `AllocationDeliveredObservation`/finance. Selection must match the frozen location to Shopify FulfillmentOrder assigned location and allow multiple fulfillment orders/line items rather than assuming a single fulfillment ID.

### Sopyo Shopify fulfillment execution-plan foundation (read only externally)
- The internal planner uses the existing Shopify Admin GraphQL client at configured application API version `2026-01` to read all visible order fulfillment orders (up to 100), their line items (up to 250 each), `supportedActions`, frozen-location identity, and the first existing fulfillment per fulfillment order. Missing page information or any truncated page fails closed. It never calls a Shopify mutation.
- A plan is limited to a uniquely owned Shopify order line whose complete positive allocation quantity remains fulfillable at the frozen location, with no existing fulfillment on a relevant fulfillment order and `CREATE_FULFILLMENT` supported. The stored explicit quantity is each selected `FulfillmentOrderLineItem.remainingQuantity`; the sum across selected lines must equal the allocation-owned quantity. Split ownership, partial prior fulfillment, missing quantities, other-location work, and ambiguous existing fulfillments require attention rather than an inferred quantity.
- One immutable `SopyoShopifyExecutionPlan` and its line rows preserve the Shopify order/location, selected fulfillment-order IDs, distinct fulfillment-order-line IDs (not order-line IDs), explicit quantities, planning time, and an empty existing-fulfillment baseline. Multiple fulfillment orders at the same location remain separate rows. Exact replay returns the saved plan; changed canonical work leaves it unchanged and marks the intent conflicted. A later Shopify writer must re-read canonical state immediately before mutation. Cargo changes remain independently fail-closed; this package does not project tracking or change delivery/finance authority.

### Sopyo Shopify fulfillment execution and reconciliation (internal-only)
- An internal executor revalidates the persisted allocation/vendor/push/location/plan and a fresh canonical Shopify fulfillment-order read, then atomically moves one `PLAN_READY` intent to durable `SUBMISSION_PENDING` before any external call. It sends one Shopify Admin GraphQL `2026-01` `fulfillmentCreate` with all same-order, same-location planned fulfillment orders, their persisted FulfillmentOrderLineItem GIDs and quantities, and the verified carrier/tracking pair. Shopify's 2026-01 `CREATE_FULFILLMENT` action reference still names deprecated `fulfillmentCreateV2`; the versioned mutation reference directs callers to `fulfillmentCreate`. There is no assumed Shopify create idempotency key and no scheduler or automatic worker in this package.
- A definite user-error response with no created fulfillment is retained as a bounded conflict. A transport/parse/indeterminate response becomes `OUTCOME_UNKNOWN`, never a blind second create. Replays of pending or unknown work only read canonical Shopify fulfillments. Reconciliation requires one new fulfillment with the exact order, planned fulfillment-order set, location, order-line quantities, and carrier/tracking; an empty read cannot prove the create did not occur, while overlap or multiple candidates remains conflicted. `CONFIRMED` preserves the authoritative Shopify fulfillment GID. A confirmed replay does not call `fulfillmentCreate` again. If an independently observed cargo mismatch conflicts the intent during submission, that conflict is not cleared; a proven Shopify fulfillment GID is retained on the conflicted intent for audit/reconciliation without treating the cargo correction as approved.
- Reconciliation does not use `Order.fulfillmentsCount.count == Order.fulfillments(first: 250).length` as completeness authority. It exhausts accessible `Order.fulfillmentOrders(displayable: false)` pages and each fulfillment order's `fulfillments` pages, deduplicates fulfillment IDs, then reads each distinct fulfillment's exact relationships and lines. These separate reads are not an atomic Shopify snapshot; absence after an uncertain mutation never authorizes a blind retry.
- The durable Sopyo intent/plan stores this multi-fulfillment-order identity without collapsing it into the historical single-primary local `Fulfillment` row. This executor does not project local carrier/tracking/In Transit; the separate cargo poller below now owns that projection. Shopify fulfillment confirmation is neither Sopyo delivered-observation nor finance settlement-clock authority. Tracking-update/cargo-correction semantics, manual/Kargonomi fulfillment paths, and automatic dispatch remain unchanged.

### Sopyo automatic cargo discovery and local projection
- A separate opt-in cargo poller uses the existing Sopyo delivery-polling enablement and a one-minute, delayed-first-tick cadence during the current testing phase. The status-6 delivered-observation poller also runs on a one-minute, delayed-first-tick interval, independently of cargo and Shopify sync. Cargo candidate lifecycle is independent of `AllocationDeliveredObservation`: a successful, vendor-matched push with a valid numeric Sopyo ID remains eligible for cargo discovery even if delivery status 6 was already observed.
- Numeric order detail is read with cargo included. The `SopyoShipmentIntent` recorder validates the exact pushed-order, vendor, frozen Sopyo provider, actionability, and first carrier/tracking identity; Shopify Location is not required for local cargo. Absent carrier or tracking leaves the allocation unchanged and eligible for another poll.
- A verified intent immediately projects its first carrier/tracking pair onto the same `VendorAllocation` and advances a pre-shipment status to `In Transit`, without waiting for Shopify fulfillment. An exact local pair is idempotent; `Delivered` is preserved, while a different local shipment identity or unsupported status fails closed with an intent conflict. Completed local projection stops cargo discovery; automatic later Sopyo tracking correction is not implemented.
- This local projection neither calls Shopify nor creates a Vendor Integration shipment event or a delivered observation. The separate status-6 poller remains the only Sopyo delivery-observation path, and finance still starts its delay from that immutable observation, not from cargo or `In Transit`. Shopify planning, fulfillment execution, and tracking-update orchestration remain separate and are not automatically invoked by cargo polling.

### Sopyo automatic Shopify fulfillment synchronization
- Shopify fulfillment-create submission authority is mutually exclusive across the Sopyo executor and the existing manual/vendor tracking path. Both claim under the same order-scoped advisory transaction lock. Sopyo respects a local pending fulfillment; the manual path now rejects a Sopyo intent that has durably crossed submission (including later unknown, conflict, or confirmed states), before claiming locally or calling Shopify. A pre-submission Sopyo intent alone does not disable manual fulfillment.
- Before a new Shopify submission, the worker still requires current allocation cargo, status, ownership, and frozen outbound/location authority to match the Sopyo intent. Once submission has durably begun, mutable local shipment drift no longer blocks the existing read-only reconciliation of that saved intent and immutable execution plan. Reconciliation cannot authorize another `fulfillmentCreate`.
- A separate worker, enabled by the existing `SOPYO_DELIVERY_POLLING_ENABLED` switch and the same one-minute, delayed-first-tick cadence as cargo polling during the current testing phase, scans durable shipment intents independently of cargo discovery and status-6 delivery observation. Before any new create, it requires the first verified cargo to have been projected locally, plus matching current allocation/vendor/push and nonblank frozen Shopify Location authority. Already-submitted intents instead use their saved intent and immutable plan for reconciliation. Eligible intents delegate to the existing planner and executor. It does not call Sopyo or create inbound Vendor Integration shipment events.
- `CARGO_VERIFIED` / `SELECTION_PENDING` without a plan may be planned; `PLAN_READY` may be executed once using the executor's durable submission fence. `SUBMISSION_PENDING`, `OUTCOME_UNKNOWN`, and `RECONCILIATION_PENDING` invoke the executor's canonical read-only reconciliation path only, never a second `fulfillmentCreate`. `CONFIRMED` and `CONFLICT` are excluded from automatic create work; definite rejection and ambiguous reconciliation are not automatically resubmitted. The worker requires the application's configured Shopify Admin API `2026-01` and fails closed on configuration mismatch.
- These are separate lifecycles: verified Sopyo cargo durably records provenance and projects Sporgym carrier/tracking and `In Transit` without Shopify Location or Shopify success; Shopify planning/execution requires a matching non-null frozen Shopify Location; Sopyo status `6` alone records `AllocationDeliveredObservation` for the finance settlement clock. Shopify confirmation is not delivered or finance authority. Later tracking correction / `fulfillmentTrackingInfoUpdate` remains unsupported in V1.

### Sopyo Delivered to existing Shopify fulfillment
- A separate opt-in, delayed-first-tick worker finds `CONFIRMED` Sopyo shipment intents with source-aligned immutable delivered observations, including pre-existing local Delivered rows. It reads the intent's exact existing Shopify fulfillment and exhausts its event pages; it never creates a second fulfillment. An existing `DELIVERED` event confirms sync without mutation.
- Otherwise a separate Delivered-sync state on `SopyoShipmentIntent` is durably claimed before one `fulfillmentEventCreate(DELIVERED)` call. An indeterminate result remains `OUTCOME_UNKNOWN` and is only reconciled by exact event reads, never blindly resubmitted; definite user errors remain `REJECTED`. `CONFLICT` shipment intents are excluded. Shopify's customer Delivered notification is not suppressed.
- A valid Sopyo observation plus local Delivered state is protected from ordinary older Shopify shipment-progression projections in webhook ingestion and reconciliation. This does not define new cancellation/terminal-state precedence. Delivered-sync state and Shopify event time are not settlement-clock authority; `AllocationDeliveredObservation.firstObservedDeliveredAt` remains unchanged.

### Vendor Shopify Location authority foundation
- Future `VENDOR_INTEGRATION` / `SOPYO` outbound configuration requires a nonblank valid Shopify Location GID. The Admin save validates the final provider/location combination, and new allocation snapshot resolution independently fails closed if a Sopyo configuration lacks location. The approved Yalispor mapping (`gid://shopify/Location/121454952785`) is an operator-managed configuration value, not a hard-coded application rule; this change does not itself update production configuration.
- Config changes apply only to newly created allocations. Existing allocation and Sopyo shipment-intent NULL locations, including orders `#1141` and `#1142`, are not backfilled or rewritten. Legacy NULL recovery remains a separate unresolved workstream.
- Admin vendor shipping configuration stores an explicit nullable `shopifyLocationGid`. A newly created allocation freezes that vendor's current value as nullable `shopifyLocationGidSnapshot`; normal orders/create, current-state repair CREATE, and split-child CREATE use the same creation-time resolver. Existing-allocation replay/update does not replace the snapshot, and the migration does not backfill historical allocations.
- A missing frozen location remains unknown; future Sopyo shipment-to-Shopify work must fail closed instead of inferring one from current configuration or warehouse/provider data. It must require the frozen GID to match the selected Shopify FulfillmentOrder `assignedLocation.location.id`.
- Economic transfer still changes the assigned vendor on the existing allocation without rebinding its location or outbound snapshots. The operational location policy for transfers remains unresolved. This foundation does not create Shopify fulfillment, change Sopyo polling, or change finance/delivery authority.

## Order Vendor Mapping
- `orders/create` webhook payload does not include metafields.
- Order metafield `custom.seller_info` must be fetched separately through Shopify Admin API.
- Recommended GraphQL query:

```graphql
query GetOrderSellerInfo($id: ID!) {
  order(id: $id) {
    metafield(namespace: "custom", key: "seller_info") {
      value
    }
  }
}
```

- REST fallback:

```text
GET /admin/api/2024-01/orders/{order_id}/metafields.json?namespace=custom&key=seller_info
```

## Seller Info Metafield
- Namespace: `custom`
- Key: `seller_info`
- Type: JSON
- Value maps SKU to vendor slug.
- Example:

```json
{
  "DH2987-100-41": "yalispor",
  "DH2987-100-40,5": "sporjinal"
}
```

- `seller_info` JSON key equals `line_items[].sku`.
- Key is the variant SKU.
- Line item SKU comes from the variant SKU.
- Values are vendor slugs, not display names.
- Turkish display-name normalization should not be needed when slugs are used.
- Comma sizes like `"40,5"` are preserved exactly as string keys.
- `sellerInfo[lineItem.sku]` is the primary mapping rule.

### Quantity
- `quantity > 1` still maps to one vendor by SKU.
- The same SKU appearing as two separate line items is currently not expected.
- If the same SKU appears twice, `seller_info` JSON can only contain one value for that SKU.

### Empty SKU
- If SKU is empty, current `seller_info` mapping cannot resolve vendor.
- Short-term rule: treat empty SKU as unresolved and fail ingestion into diagnostics or attention state.
- Do not invent a `variant_id` fallback unless `seller_info` format is explicitly changed.

### seller_info Timing
- `seller_info` is written by Shopify Flow after order creation.
- `orders/create` webhook delivery and Flow execution may race.
- The webhook may arrive before `seller_info` exists.
- Backend must retry fetching `seller_info` after webhook receipt.
- Suggested retry behavior:
  - wait 2 to 3 seconds
  - retry up to 3 times
- If `seller_info` is still missing, mark webhook or order ingestion as failed or needs attention.

## Refund / Return Mapping
- Customer return request is not the same lifecycle step as refund creation.
- `refunds/create` fires when money refund is created, not when a customer initially opens a return request.
- Vendor and admin operational flows should eventually show earlier pending return request visibility before refund creation.

### P05-I01 reported Return API possibilities (not deployed behavior)

The owner supplied Shopify AI findings for Admin GraphQL 2026-01: quantity-based
Return operations and `returnableFulfillments` may provide returnable-quantity
evidence; `returnApproveRequest` does not require a merchant-funded label;
`returnProcess` is a candidate for Return-aware processing and refund execution;
`Refund.return` and `Return.refunds` may link Refunds and Returns, while
`Refund.return` may be null; and `RefundLineItem` has no direct ReturnLineItem
relationship in that referenced version. These are **reported technical
findings**, not verification of the deployed app, its installed scopes or this
store's behavior. Native repeat self-service request behavior remains UNKNOWN.
Before a P05 Shopify mutation strategy is selected, verify the deployed API
version/scopes, store-specific quantity and relationship responses, mutation
semantics, retry behavior, closure ordering and restocking effect against
official documentation and safe store evidence. Product Panel inventory remains
the established local inventory authority; no Shopify restocking or refund
workflow change is authorized by this note.

### P05-I02C official lifecycle evidence and application boundary (2026-12-03)

- **Official Shopify documentation:** [webhook behavior](https://shopify.dev/docs/apps/build/webhooks/customize) says delivery order is not guaranteed within or across topics and recommends triggered/payload timestamps plus reconciliation. [Delivery headers](https://shopify.dev/docs/apps/build/webhooks/delivery-structure) define `X-Shopify-Triggered-At`; the current Return lifecycle writer does not use it as a status-order fence.
- **Official versioned Return contract:** [Return](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/Return) exposes lifecycle `status` separately from [Refund](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/Refund) and its financial evidence. [ReturnLineItem](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/ReturnLineItem) exposes requested, processable, processed and refundable quantities. These fields do not establish this application's refund eligibility or historical item quantities by themselves.
- **Official reopening evidence:** [Return's 2026-01 mutation map](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/Return) includes `returnReopen`; Shopify's [Return reopened trigger](https://help.shopify.com/en/manual/shopify-flow/reference/triggers/return-reopened) applies to a previously closed Return; the [2026-01 webhook topic enum](https://shopify.dev/docs/api/admin-graphql/2026-01/enums/WebhookSubscriptionTopic) defines `RETURNS_REOPEN`. The direct versioned `returnReopen` page was not accessible during this check. [Managing returns](https://help.shopify.com/en/manual/fulfillment/managing-orders/returns/processing-returns) describes opening, closing and refunding as distinct operations. Exact effects of reopening on already-refunded quantities and transactions remain UNKNOWN.
- **Official tracking evidence:** [ReverseDeliveryShippingDeliverable](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/ReverseDeliveryShippingDeliverable) has nullable label and tracking fields. An absent Shopify tracking value is not documented as an instruction to delete stored external provider tracking.
- **Application inference, not Shopify mandate:** when a successful, identity-checked Shopify Return detail read has a recognized status inconsistent with a delivered lifecycle topic, that topic is obsolete for the current observation. The I02C handler records that delivery without applying its operational status or triggering its approved-return shipment assessment. It does not impose a universal lifecycle rank, use an unavailable read to infer state, or decide a refund/reopening policy.
- **Deployment limitations:** source routes and registration script cover request, approve, decline, close and cancel paths as documented in the repository; no `returns/reopen` route or registration was found. Actual deployed API version, scopes and subscriptions are UNKNOWN from this source review. No subscription or Shopify mutation is added by I02C. Matching topic versus local refund-processed status, canonical reconciliation's rank guard, and conflicting non-null tracking values remain separate unresolved boundaries.

### Admin GraphQL 2026-01 Monetary Refund Evidence

- `RefundLineItem.lineItem.id` identifies the original Order LineItem, and `RefundLineItem.quantity` is the refunded quantity (Shopify GraphQL field semantics). For vendor merchandise finance, Shopify Support/team confirmed that `RefundLineItem.subtotalSet.shopMoney.amount` is the subtotal for that specific refunded quantity, already quantity-extended and after applicable line-level discounts; it excludes tax, shipping, and duties and is not cumulative across refunds. Official sample data is consistent with this interpretation, but the public field description does not explicitly state the quantity-extension rule. Use this canonical line subtotal as-is, without multiplying by quantity. Formal equivalence to `refunds/create` webhook `refund_line_items[].subtotal` remains UNKNOWN; webhook subtotal is not accepted vendor-finance authority.
- A Shopify `Refund` object or refund line-item subtotal does not by itself prove that money was refunded.
- Monetary refund ingestion requires canonical Admin GraphQL evidence from `Order.totalRefundedSet`, each `Refund.totalRefundedSet`, and unique `Refund.transactions` rows where `kind = REFUND`, `status = SUCCESS`, and `shopMoney.amount > 0`.
- Exact transaction totals must agree with each refund total and the order total in one shop currency. Refund line-item subtotals do not prove cash movement by themselves; after the canonical monetary gate, they determine allocation-scoped merchandise amounts.
- A successful zero-value `VOID` with zero refund and order aggregates is classified `ZERO_VALUE_VOID`; it creates no refund, refund-derived return, refund ledger/event, adjustment, or vendor debt.
- `PENDING`, `FAILURE`, `ERROR`, `AWAITING_RESPONSE`, or unknown refund transaction states are non-final and create no finance mutation.
- Canonical refund reads request at most 250 refunds, transactions, and refund line items. Exactly 250 refunds, `hasNextPage` on either connection, malformed money, duplicate transaction conflicts, currency mismatch, or aggregate mismatch fail closed for review.
- Live `refunds/create`, stored replay/recovery, canonical reconciliation, and Current-State Repair all use this shared canonical monetary-evidence gate before existing positive-refund ingestion.
- Successful refund money movement and full customer refund completion are separate classifications. A positive `REFUND / SUCCESS` transaction proves money moved, but does not prove the customer's complete order-level monetary position was refunded.
- Admin order reads derive customer refund completion from the same canonical refund transaction gate plus `Order.displayFinancialStatus`, `totalReceivedSet`, `totalRefundedSet`, `netPaymentSet`, and `totalOutstandingSet`. `totalRefundedShippingSet` is exposed as canonical diagnostic evidence; this read remains descriptive and does not itself initiate shipping refund execution.
- Full completion requires mutually consistent `REFUNDED` status, equal received/refunded shop money, zero net payment, and zero outstanding shop money. `PARTIALLY_REFUNDED` with positive canonical net payment remains partial. Missing or conflicting evidence fails closed to review and never falls back to local refund records or refunded line items.
- Fulfillment post-check completion remains independent from customer monetary completion. A selected allocation can require no further fulfillment while the order remains partially refunded.
- Refund completion does not recalculate historical checkout totals from current shipping fees or free-shipping thresholds.
- New terminal refund evidence conflicts persist the exact normalized incoming financial evidence observed at conflict time in a write-once record bound to its hash, evidence version, and normalization version. This evidence persistence is forward-only: older terminal reviews are not reconstructed from later Shopify reads, and whether a later read is historically equivalent remains UNKNOWN. Persisted conflict evidence supports future investigation only and does not authorize or apply a financial correction.
- FIN-VOID-1 prevents future false refund evidence. It does not correct the existing `#1105` production refund/return/ledger records; those remain a separate controlled correction. `#1106` is not repaired by this phase.

### Order-Level Checkout Shipping Refund Ownership

- Customer checkout shipping is order-level money; allocation-level refund-attempt protection alone cannot serialize it across vendors.
- `OrderShippingRefundClaim` provides database-enforced ownership for one active logical checkout-shipping refund attempt per Shopify order.
- The active-order key is nullable and unique: one active owner is allowed, while released claim rows remain retained audit history.
- The same `OutboundShopifyRefundAttempt` may resume its existing ownership and retains its stable Shopify refund idempotency identity.
- A different attempt cannot take ownership while the original owner is nonterminal, pending, failed with ambiguous submission evidence, or otherwise unreconciled.
- There is no timeout, TTL, age-based release, or automatic takeover. Canonical `RESOLVED` attempt state releases ownership; ambiguous money movement remains blocked for reconciliation.
- The Vendor Reject / Admin Refund flow now uses this ownership primitive before including pre-shipment customer checkout shipping in `refundCreate`.
- Checkout-shipping eligibility is order-level: every customer-facing allocation must be vendor-blocked before shipment, and concrete shipment/fulfillment evidence prevents inclusion. Unknown fulfillment evidence fails closed for the shipping component.
- Shopify `SuggestedRefund.shipping.maximumRefundableSet` is the current refundable shipping authority. The final `suggestedRefund` call receives that explicit `shippingAmount`, and its `suggestedTransactions` remain the refund transaction authority.
- No checkout shipping fee, free-shipping threshold, VAT, tax, gross/net, or historical tariff is reconstructed locally.
- `RefundInput.shipping.amount` is sent only from the fresh Shopify maximum. The client cannot force shipping inclusion.
- A canonically verified partial product refund can use the same flow for shipping-only remediation without repeating product line items.
- Mutation acceptance remains pending evidence: fresh shipping maximum and canonical customer monetary state are checked afterward, while the existing canonical ingestion path alone resolves the attempt and releases its ownership.
- Customer checkout shipping is Sporgym-funded and does not alter vendor commission, payable, debt, settlement, payout, or carrier-cost accounting.
- Delivered-return checkout-shipping refunds remain not implemented.

### Return Lifecycle Webhook Topics
- Confirmed return lifecycle topics to support:
  - `RETURNS_REQUEST` (fires first when customer starts self-serve return request)
  - `RETURNS_APPROVE` (fires after merchant approval)
  - `RETURNS_DECLINE` (fires after decline)
  - `RETURNS_CLOSE` (fires when return is completed or closed)
- Additional lifecycle topics exist and may be useful in later phases:
  - `RETURNS_CANCEL`
  - `RETURNS_REOPEN`
  - `RETURNS_UPDATE`
  - `RETURNS_PROCESS`
- These topics should be registered through GraphQL `webhookSubscriptionCreate`, not assumed to be available only through the manual Shopify Admin webhook UI.
- Existing custom app can register these webhooks.
- Required app scope: `read_returns`.
- After adding `read_returns`, the custom app must be reinstalled and a fresh Admin API token must be copied into local `backend/.env`.
- Shopify does not require a specific callback path format; any HTTPS callback path is acceptable.

### Proposed Callback Endpoints
- Planned backend callback endpoints for return lifecycle ingestion:
  - `/webhooks/shopify/returns-request`
  - `/webhooks/shopify/returns-approve`
  - `/webhooks/shopify/returns-decline`
  - `/webhooks/shopify/returns-close`

### Return Webhook Payload Strategy
- Do not rely on raw return webhook payload for detailed line-item vendor mapping.
- Treat return lifecycle webhook payload as trigger or envelope metadata.
- Use `payload.id` (Return GID) as the primary key to fetch canonical return details through Shopify GraphQL.
- Live verification update (May 12, 2026):
  - `RETURNS_REQUEST` raw payload used numeric `id` (for example `23117529425`), not GID string.
  - Return GID was present as `admin_graphql_api_id` (for example `gid://shopify/Return/23117529425`).
  - Safe canonical rule for GraphQL fetch:
    - prefer `admin_graphql_api_id` when present
    - otherwise construct `gid://shopify/Return/{id}` from numeric id

### Confirmed GraphQL Return Fetch Strategy
- Candidate query shape:

```graphql
query GetReturn($id: ID!) {
  return(id: $id) {
    id
    order {
      id
    }
    returnLineItems(first: 20) {
      edges {
        node {
          id
          ... on ReturnLineItem {
            fulfillmentLineItem {
              id
              lineItem {
                id
                sku
              }
            }
          }
        }
      }
    }
    reverseFulfillmentOrders(first: 20) {
      edges {
        node {
          lineItems(first: 20) {
            edges {
              node {
                fulfillmentLineItem {
                  id
                  lineItem {
                    id
                    sku
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
```

- `returnLineItems[].fulfillmentLineItem` may require inline fragment usage on `ReturnLineItem`.
- `reverseFulfillmentOrders` can be used as a fallback path when the direct return line-item path is insufficient.
- GraphQL return query can provide `fulfillmentLineItem.lineItem.sku`.
- GraphQL return query can provide `fulfillmentLineItem.lineItem.id`.
- `fulfillmentLineItem.lineItem.id` matches the same Shopify LineItem GID used by order line items.
- There is no standalone root query for `fulfillmentLineItem`; access it through the parent return query.
- Live verification update (May 12, 2026):
  - Inline-fragment `returnLineItems` path worked and returned:
    - `fulfillmentLineItem.id`
    - `fulfillmentLineItem.lineItem.id`
    - `fulfillmentLineItem.lineItem.sku`
  - `reverseFulfillmentOrders` fallback was not needed for the verified return sample.

### Order Line Item Image Snapshots
- REST `orders/create` webhook line items do not include a product image URL directly. Do not infer a line-item image from webhook-only fields.
- Admin GraphQL can resolve order line item images with this priority:
  1. `lineItem.image.url`
  2. `lineItem.variant.image.url`
  3. `lineItem.product.featuredMedia.image.url`
  4. no URL, UI placeholder
- Confirmed query shape:

```graphql
query OrderLineItemImages($orderId: ID!) {
  order(id: $orderId) {
    lineItems(first: 50) {
      edges {
        node {
          id
          sku
          image {
            url
            altText
          }
          variant {
            id
            image {
              url
              altText
            }
          }
          product {
            id
            featuredMedia {
              ... on MediaImage {
                image {
                  url
                  altText
                }
              }
            }
          }
        }
      }
    }
  }
}
```

- Snapshot decision:
  - Persist nullable `ShopifyOrderLineItem.imageUrl` at order ingestion when the Admin GraphQL lookup succeeds.
  - If the lookup fails, order ingestion must continue and log only safe diagnostics.
  - Existing orders are lazily backfilled on Order Detail load when `imageUrl` is missing and the Shopify order id is available.
  - Lazy backfill failure must not block Order Detail rendering.
- Fallback behavior:
  - Order Detail renders the stored image URL when present.
  - If no URL exists, or the image fails to load, the UI keeps the stable initials/placeholder thumbnail.

### Return Shipping / Tracking Visibility
- Confirmed from Shopify Admin GraphQL docs:
  - `Return.reverseFulfillmentOrders` exposes reverse fulfillment orders for a return.
  - `ReverseFulfillmentOrder.reverseDeliveries` exposes reverse deliveries.
  - `ReverseDelivery.deliverable` can be a `ReverseDeliveryShippingDeliverable`.
  - `ReverseDeliveryShippingDeliverable.tracking` exposes:
    - `carrierName`
    - `number`
    - `url`
- Use this GraphQL path for customer-entered return shipment visibility:

```graphql
return(id: $id) {
  reverseFulfillmentOrders(first: 20) {
    edges {
      node {
        reverseDeliveries(first: 20) {
          edges {
            node {
              deliverable {
                ... on ReverseDeliveryShippingDeliverable {
                  tracking {
                    carrierName
                    number
                    url
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
```

- These fields are for return shipment visibility only.
- Do not use them to mutate refund, payout, outbound fulfillment, or lifecycle status logic.
- If Shopify does not provide return tracking, keep local return shipment fields empty and do not invent carrier, tracking number, or tracking URL.

### Vendor Attribution for Return Requests
- Preferred mapping path:
  - `RETURNS_REQUEST` webhook
  - `payload.id` (Return GID)
  - `GetReturn(returnId)` GraphQL query
  - `return.order.id`
  - `returnLineItems[].fulfillmentLineItem.lineItem.sku`
  - fetch or read order metafield `custom.seller_info`
  - `sellerInfo[sku]`
  - internal `vendorId`
  - create or update vendor-scoped pending return request state
- `seller_info[sku]` remains the vendor attribution mechanism.
- SKU is reached indirectly through GraphQL return detail.
- If SKU is missing or `sellerInfo[sku]` is missing, do not silently assign vendor; mark needs attention.
- A single return request can contain multiple SKUs across multiple vendors.
- Implementation must attribute each return line item separately using `SKU -> sellerInfo[sku]`.
- Backend and UI should support vendor-split pending return records.

### Live Verification Requirement (Before Production Return Lifecycle Ingestion)
- Verify `RETURNS_REQUEST` fires when a customer opens a return request.
- Verify `payload.id` contains Return GID.
- Verify GraphQL `GetReturn` works with that Return GID.
- Verify whether the inline-fragment `returnLineItems` path or `reverseFulfillmentOrders` fallback path is needed for this store/API version.
- Verify `returnLineItems[].fulfillmentLineItem.lineItem.sku` is populated (or confirm fallback source path).
- Verify `sellerInfo[sku]` maps to expected vendor.
- Verify `RETURNS_APPROVE`, `RETURNS_DECLINE`, and `RETURNS_CLOSE` arrive in expected sequence.
- Log and store enough diagnostics to explain which GraphQL extraction path worked.
- Do not implement production vendor attribution based only on unverified raw payload shapes.

- `refunds/create` webhook contains `refund_line_items[].line_item.sku`.
- Refund mapping can use the original order `seller_info` mapping:
  - `sellerInfo[refundLineItem.line_item.sku]`
- `seller_info` remains the order creation snapshot and should not change during refunds.
- This preserves historical vendor assignment.
- Prefer preserving the original mapped vendor snapshot over recalculating against later catalog state.

## Fulfillment / Tracking
- Use Shopify Fulfillment Orders API.
- Do not use the old deprecated Fulfillment API.
- Vendor submits carrier and tracking information in our panel.
- Backend validates assigned vendor ownership before fulfillment actions.
- Backend fetches fulfillment orders for Shopify order:

```text
GET /fulfillment_orders.json?order_id={id}
```

- Backend creates fulfillment:

```text
POST /fulfillments.json
```

- Use `line_items_by_fulfillment_order` to fulfill only the vendor-owned line items.
- A multi-vendor order can have separate fulfillments and separate tracking data per vendor.
- Inbound fulfillment status synchronization should use webhook topics as trigger/envelope data and fetch canonical state before mutating allocation status.
- Confirmed relevant inbound topics for fulfillment status work:
  - `FULFILLMENTS_CREATE`
  - `FULFILLMENTS_UPDATE`
  - `FULFILLMENT_EVENTS_CREATE`
  - `FULFILLMENT_ORDERS_CANCELLED`
- Fulfillment cancellation behavior confirmed by Shopify AI:
  - cancelling a fulfillment emits `FULFILLMENTS_UPDATE`
  - cancellation can also emit `FULFILLMENT_ORDERS_CANCELLED`
  - `ORDERS_UPDATED` may also fire, but it is broad/noisy and should not be the primary cancellation path
  - `FULFILLMENT_EVENTS_CREATE` is not reliable for cancellations
  - there is no dedicated `FULFILLMENTS_CANCEL` topic
  - preferred cancellation topic is `FULFILLMENT_ORDERS_CANCELLED`
- Canonical cancellation signals:
  - `fulfillmentOrder.status === CANCELLED`
  - `fulfillment.status === CANCELLED`
  - `order.displayFulfillmentStatus` is display-only aggregate state, not the source of truth for allocation mutation
  - cancellation can restore `remainingQuantity` / line-item fulfillment state
- Required app scope for fulfillment webhook topics: `read_fulfillments` (or the documented marketplace/order alternatives where applicable).
- Canonical order fulfillment refresh should read:
  - Shopify order id
  - `displayFulfillmentStatus`
  - fulfillments
  - fulfillment status
  - fulfillment `createdAt` / `updatedAt`
  - fulfillment line items
  - linked Shopify line item ids
  - tracking info when present
  - fulfillment events when available
- Vendor allocation updates must be scoped by exact Shopify line item ids. Do not mark a vendor allocation fulfilled because another vendor line item in the same Shopify order was fulfilled.
- Fulfillment cancellation updates must also be scoped by exact Shopify line item ids. Do not clear another vendor allocation's tracking/fulfilled state because a different fulfillment order was cancelled.
- If Shopify tracking info is absent, do not invent carrier, tracking number, or tracking URL.
- Shopify can report a fulfillment as complete while `trackingInfo` is empty; the app should still persist fulfillment/shipment timestamps from canonical fulfillment data but keep carrier/tracking fields unassigned.
- `FULFILLMENT_EVENTS_CREATE` may indicate delivery progression, but unknown event status values should go to diagnostics instead of false delivery state.
- Delivery/in-transit/failure event status must be scoped to the matching Shopify fulfillment id before updating vendor allocation shipping status.

## Full Order Cancellation
- Full order cancellation is separate from fulfillment cancellation.
- Primary webhook topic for full order cancellation:
  - `ORDERS_CANCELLED`
- Fallback webhook topic:
  - `ORDERS_UPDATED`, only when the payload contains `cancelled_at`
- Canonical cancellation signal:
  - `cancelled_at != null`
- `financial_status=voided` alone is not sufficient to process a full order cancellation.
- Recommended marketplace pattern:
  - webhook envelope
  - fetch canonical Shopify order through Admin GraphQL
  - reconcile locally from canonical state
- SHOP-CANCEL-1 bridges full order cancellation webhooks into existing canonical cancellation reconciliation.
- SHOP-CANCEL-2 persists canonical full-order cancellation metadata on `ShopifyOrder.cancelledAt` and `ShopifyOrder.cancelReason`.
- `ShopifyOrder.cancelledAt` is the shared backend source of truth for full-order cancellation eligibility. `VendorAllocation.cancellationReason` is legacy/secondary metadata and is not sufficient for canonical detection.
- Raw `VendorAllocation` ownership, fulfillment, and shipping fields may retain their previous values so historical evidence is not rewritten. These values do not make a full-cancelled order operationally eligible.
- Full-cancelled orders remain historically visible, but are operationally terminal:
  - Vendor Orders shows `Cancelled`, `Fulfillment not required`, `Shipment not required`, and `Tracking not required`.
  - Shipment/tracking workload queues and dashboard counts exclude full-cancelled orders.
  - Shipment creation, tracking updates, vendor reject, allocation split, and Vendor Integration status/shipment/invoice writes are blocked.
  - Automation, SLA, settlement candidate, payout preparation, payout review, and Mark Paid eligibility use the shared cancellation policy.
- Conflict cancellations preserve fulfillment, shipping, refund, settlement, and paid evidence, but block new operational and finance progression and require review.
- No `AllocationStatus.CANCELLED` was introduced; full-order cancellation remains an order lifecycle fact.
- SHOP-CANCEL-2A does not implement missed-order repair, vendor debt, payment reversal, or fulfillment-cancellation redesign.
- SHOP-REPAIR-1 provides the separate admin-only missed-order recovery path. It fetches the current canonical Shopify order, refund, and return state and does not replay historical webhook payloads.
- Current-state repair is dry-run by default, accepts one explicit Shopify order ID or number, and requires `execute: true` before mutation.
- The admin Recovery Center is the operator entry point: inspect the explicit order first, use Repair Missing Shopify Order only for missing local commerce state, review the dry-run plan, then confirm execution separately.
- Replay Stored Webhook is limited to failed `refunds/create` events with retained payload because refund ingestion is identity-based and idempotent. Before finance mutation, the refund path fetches current canonical monetary evidence; stateful order and fulfillment payloads remain unsafe replay candidates.
- Recover Failed Webhook is limited to retained `FAILED` or stuck `RECEIVED` events. It resumes stored-payload processing; for `refunds/create`, current canonical monetary evidence is fetched before the retained payload may reach refund ingestion.
- Missing orders rejected before `WebhookEvent` persistence or never delivered must use current-state repair; replay and recover cannot reconstruct them.
- Executed repair creates missing order/allocation/finance evidence and applies refund, return, and full-order cancellation lifecycles inside one transaction. Failure rolls back repair data and records a safe failed reconciliation job/signal.
- Current-state repair must be used instead of Fresh Order Backfill when a missed order is now cancelled, refunded, or returned.
- Repair history contains only safe source, timestamp, actor, mode, status, and error-summary metadata. Raw Shopify payloads are not retained by the repair path.
- SHOP-REPAIR-1B aligns canonical recovery reads with Admin GraphQL API `2026-01`: `Order.refunds` is read as a direct refund list, each refund keeps its `refundLineItems` connection, and `Order.returns` remains a connection whose stable return identity comes from the Shopify GraphQL ID rather than unsupported `Return.legacyResourceId`.
- Canonical repair fetch failures are classified safely as order, refund, return, or response-parse failures without returning GraphQL headers, tokens, or raw payloads.
- FIN-VOID-1 does not rewrite existing `#1105` false monetary-refund evidence; that production correction remains separately controlled. `#1106` remains outside this phase.
- Fulfillment cancellation remains on the existing fulfillment cancellation path and must not be treated as full order cancellation.

## Customer Notifications
- `tracking_info.number` stores tracking number.
- `tracking_info.company` stores carrier.
- `tracking_info.url` is optional but useful.
- `notify_customer: true` lets Shopify send the tracking email to the customer.
- Customer notification policy is still an operational choice and remains an open question for production behavior.

## Customer Cancellation Request Foundation

### Production Customer Account Full-Page Navigation Blocker

- `customer-account.order.action.menu-item.render` runs in production: cancellation eligibility resolves and the eligible action becomes visible.
- The active app release includes the `customer-account.order.page.render` destination extension.
- Shopify documents the order-specific cross-extension route shape as `extension:<destination-extension-handle>/customer-account.order.page.render/<orderId>[/<path>]`.
- The retrieved Shopify Customer Account UI Extensions `2026-07` documentation does not define the exact runtime representation of `<orderId>`; numeric ID, raw GID, and percent-encoded GID remain unverified.
- No further navigation implementation change is allowed until Shopify provides authoritative confirmation of the required `<orderId>` representation.
- Production `CUSTOMER_CANCELLATION_AUTO_REFUND_ENABLED` remains `false`.
- Production customer cancellation rollout remains blocked by the unresolved Customer Account full-page navigation contract.

- `CUSTOMER_CANCELLATION_INTAKE_ENABLED` defaults to `false` and controls only new authenticated custom cancellation intake. Disabled intake fails closed for eligibility and creation while the authenticated status read remains available for existing requests. It is independent from `CUSTOMER_CANCELLATION_AUTO_REFUND_ENABLED` and does not release holds or alter existing request processing.
- Customer Cancellation Request is a separate operational authority from Vendor Reject. It does not use `VENDOR_BLOCKED`, `cancelRefundReviewStatus`, `reassignmentRequired`, or allocation cancellation metadata.
- The local persistence foundation retains request-level and item-level state, requested quantities, customer/shop identity, admin review metadata, and database-enforced idempotency.
- Creating a `PENDING` request is non-monetary. It does not cancel the Shopify Order, change allocation ownership/status, create refunds or finance entries, or alter shipment/tracking state.
- A persisted `PENDING` request item is now an authoritative shipment hold for its allocation. Provider/Kargonomi creation and retries, manual tracking that creates Shopify fulfillment, and Vendor Integration shipment ingestion all re-check the hold under the canonical Shopify-order transaction lock before claiming or persisting new shipment authority; blocked HTTP paths return `409` with `CUSTOMER_CANCELLATION_PENDING`.
- The same persisted pending authority now creates a separate, non-monetary allocation finance hold. It blocks new settlement, payout, and economic-transfer progression with `CUSTOMER_CANCELLATION_PENDING` but does not create a refund, reverse a sale, create vendor debt, pay anything, or mutate Shopify. Admin resolution and refund behavior remain outside this phase.
- `APPROVED_FOR_REFUND` is an intermediate workflow state: Admin authorization or default-disabled clean pre-shipment auto-authorization may exist, but Shopify refund execution and canonical reconciliation have not completed. It remains active hold authority for the affected item/allocation. For full-order pre-fulfillment customer cancellations, Shopify `suggestedRefund.shipping.maximumRefundableSet` is the customer-paid checkout-shipping refund authority; positive refundable shipping is included through `RefundInput.shipping.amount`, while zero/free/fully-discounted shipping records an intended `0.00` shipping refund and sends no shipping input. `REFUNDED_AWAITING_ORDER_CANCEL` means exact product refund quantity and intended checkout-shipping refund amount have been canonically verified, but Shopify Order cancellation has not yet been canonically confirmed. It remains active shipment and finance hold authority. Final `APPROVED` now requires the future Shopify order-cancellation confirmation step and releases this customer-cancellation hold; `DECLINED`, `TOO_LATE`, and `CONFLICTED` retain their existing no-hold semantics.
- Shipment authority remains allocation-scoped for multi-vendor orders. Existing carrier/provider/Shopify evidence is preserved and reconciled rather than cancelled or discarded; if durable shipment intent or real shipment evidence wins the same order lock first, the later customer request is recorded as `CONFLICTED` or `TOO_LATE` instead of becoming a shipment hold.
- This phase does not block inbound canonical Shopify fulfillment webhooks and does not add automatic carrier cancellation, refunds, finance mutations, or admin approval/decline actions.
- The authenticated Customer Account backend boundary now exposes read-only eligibility and request-creation endpoints. It verifies the Shopify Customer Account HS256 session token, audience, canonical shop destination, expiry/not-before/issued-at claims, and signed-in customer subject; it then re-fetches the canonical Shopify Order and requires its customer GID to match before local mapping.
- Customer cancellation creation is still non-monetary and uses only server-derived order, line, allocation, and quantity authority. A successful `PENDING` request immediately activates the existing allocation-scoped shipment hold.
- The Customer Account UI extension is not live. Customer Account session-token verification uses `SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_ID` as the JWT audience and the dedicated `SHOPIFY_CUSTOMER_ACCOUNT_CLIENT_SECRET` as the HS256 signing authority. It never uses the Admin API token or falls back to `SHOPIFY_WEBHOOK_SECRET`; that variable remains webhook-HMAC-only. The dedicated pair may belong to a separate Customer Cancellation Shopify app. With intake disabled, the dedicated secret may remain absent without blocking backend startup; all Customer Account authentication still fails closed until it is configured. Shopify protected-customer-data access must be sufficient for the signed-in customer `sub`; there is no insecure fallback when `sub` is absent.
- `CUSTOMER_CANCELLATION_AUTO_REFUND_ENABLED` defaults to `false`. When explicitly enabled, the durable item-scoped processor revalidates clean pre-shipment authority, transitions `PENDING` to `APPROVED_FOR_REFUND` without a fake Admin actor, and submits an exact-quantity Shopify refund for all customer-cancelled product lines plus the canonically refundable checkout-shipping amount, if positive, with `notify=false`. Refund submission alone does not release holds; canonical monetary evidence must reconcile the exact product quantity and intended shipping amount to `REFUNDED_AWAITING_ORDER_CANCEL`. That state is the idempotent starting point for the future Shopify `orderCancel` step and prevents another refund submission. Exceptions remain held for later Admin Review. Vendor Reject behavior, native Shopify cancellation settings, and the not-yet-live Customer Account UI extension are unchanged.
- Customer cancellation `orderCancel` uses Admin GraphQL `orderCancel` with `reason=CUSTOMER`, `restock=false`, `refundMethod.originalPaymentMethodsRefund=false`, and `notifyCustomer=false`. It never uses the deprecated `refund` argument and does not issue a second refund or shipping refund. Mutation acceptance is not final authority: the returned Shopify `Job` must complete, and canonical Shopify order `cancelledAt` must be observable before the request/item may transition from `REFUNDED_AWAITING_ORDER_CANCEL` to `APPROVED`.
- Custom customer cancellation intake is full-order only. The public client supplies no line, quantity, vendor, or allocation authority. The backend derives every canonical order line at its full quantity, requires every line/allocation to be safe, and persists all internal child rows or none under the canonical-order lock. A prior partial refund, return overlap, shipment/fulfillment authority, unsafe allocation, progressed finance, ambiguous mapping, or insufficient full-quantity authority makes the complete order unavailable.
- Internal cancellation children remain allocation-scoped hold, refund, reconciliation, and exception records. Sibling refund jobs serialize through the existing order lock and active outbound-attempt evidence; an active sibling is retryable/deferred, and canonical refund authority is refreshed before each subsequent submission. The parent reaches `APPROVED` only after every child is verified `APPROVED` by the future order-cancellation confirmation step; children in `REFUNDED_AWAITING_ORDER_CANCEL` keep the parent non-final. `PARTIALLY_RESOLVED` is an internal exception state, not customer-visible partial cancellation.
- Historical Shopify RequestedEdit evidence, including order `#1124`, is not imported into the local request model.
- Local customer-cancellation preview tooling must use `backend/.env.customer-cancellation-preview` through the supported `backend:customer-cancellation:preview`, `backend:customer-cancellation:preview:check`, and `backend:customer-cancellation:preview:probe` commands. The tooling resolves this env file by absolute repository path, independent of the caller's current working directory, and rejects `DATABASE_URL` before any preview Prisma probe unless the host is `localhost`, `127.0.0.1`, or `::1` and the database name is exactly `vendor_dashboard_customer_cancellation_preview`. Do not run raw Prisma/customer-cancellation preview snippets with manually sourced env files; use the guarded preview commands instead.

## Shopify-First Missed Order Discovery
- The backend can opt into a Shopify-first recent-order discovery scan with `SHOPIFY_MISSED_ORDER_DISCOVERY_ENABLED=true`.
- Discovery uses Admin GraphQL `2026-01` and reads only `Order.id`, `legacyResourceId`, `name`, `createdAt`, and cursor page information.
- `Order.legacyResourceId` is compared with unique local `ShopifyOrder.sourceShopifyOrderId`; order name is display and repair-input metadata only.
- Operational defaults are a 15-minute interval, 15-minute grace period, seven-day overlapping lookback, 100-order page size, and 1,000-order run cap.
- Missing orders create one deterministic `shopify_order_missing_local` `OperationalSignal`. Repeated observations update the same signal without replacing its original detection timestamp.
- A completed scan resolves a missing-order signal only after positive confirmation that the local `ShopifyOrder` exists. Failed or truncated scans do not resolve existing missing-order signals.
- Discovery is read-only toward commerce state. It never creates or modifies orders, allocations, finance entries/events, fulfillment, refunds, returns, settlements, or payouts.
- Recovery remains admin-supervised: inspect the signal in Recovery Center, run existing Current-State Repair dry-run, review it, and explicitly confirm execution when safe. Discovery never invokes Current-State Repair or Fresh Order Backfill.

## Known Race Conditions
- `orders/create` webhook can arrive before Shopify Flow writes `custom.seller_info`.
- Future fulfillment operations may depend on fulfillment orders being available after order creation.
- Retry logic is required instead of assuming order metadata is immediately consistent.
- When mapping data is unresolved, prefer diagnostics or failed state over silent fallback.

## Required Retry Behavior
- After receiving `orders/create`, fetch `custom.seller_info`.
- If missing, wait 2 to 3 seconds and retry.
- Retry up to 3 times before failing into diagnostics or attention state.
- Future ingestion should record enough audit data to explain whether failure was caused by missing mapping, bad payload, or repeated webhook delivery.

### Orders/Create State-Aware Retry Contract
- Same-ID `orders/create` handling is state-aware:
  - `PROCESSED` is a successful duplicate no-op.
  - `PROCESSING` is non-reprocessable because active versus stale ownership is not yet authoritative.
  - `RECEIVED` and strictly eligible `FAILED` events must win one atomic conditional transition to `PROCESSING` before ingestion.
- A same-ID delivery with a different payload hash is acknowledged as an evidence conflict and never replaces or processes the retained payload.
- Automatic retry uses the original retained raw payload. Retry/recovery ingestion is missing-order-only: it may create an absent local order but must not update an existing local order from a stale snapshot.
- An existing local order requires admin Current-State Repair instead of retained-payload ingestion.
- Only explicitly classified and durably recorded transient failures return non-2xx so Shopify can retry. Validation, configuration, and unknown failures fail closed with `202` needs-attention semantics.
- Admin failed-webhook recovery for `orders/create` uses the same generation/attempt/lease claim, heartbeat, fenced processing service, order transaction fence, and retained missing-order-only behavior as the executor. An active `PROCESSING` lease cannot be directly recovered, and exhausted attempts are not reset; operators use Current-State Repair instead.
- Operational jobs record bounded retry state but are not execution locks. No automatic OperationalJob worker exists.
- Missed-order discovery uses `WebhookEvent` status, availability, lease, and remaining attempt budget as execution authority. `OperationalJob` status alone never suppresses a signal. Actionable enrolled work suppresses only while the executor is enabled; with the executor disabled it remains visible with safe execution evidence. Terminal, exhausted, dead-letter, and legacy unenrolled work never suppresses missing-order detection.
- Admin reconciliation diagnostics evaluate `orders/create` events that remain `PROCESSING` for 15 minutes from `receivedAt` and surface a deterministic supervised-review `OperationalSignal`. An unexpired lease is authoritative and is not marked stale solely because of age. Expired and legacy no-lease work remains reviewable after the threshold, while exhausted `PROCESSING` is always HIGH severity. Review remains diagnostic-only and exposes only safe generation, attempt, lease, job, and local-commerce evidence.
- The review reuses Order State Inspector and the canonical Current-State Repair boundary. Repair remains dry-run first and explicitly confirmed; skipped or execution-blocked plans do not expose execute. Detection never calls Shopify and never mutates webhook/job or commerce state.
- A completed exact-order Current-State Repair can resolve only the separate review signal while preserving the historically `PROCESSING` event/job evidence. Request-driven evaluation adds no scheduler, worker, schema change, or migration.
- Shopify five-second acknowledgement is addressed in production by the durable fast-ack path described below. The code default remains disabled, while the verified production environment enables both Fast ACK and its required executor.

### Orders/Create Fenced Processing Preparation

- The existing `orders/create` business processing has been extracted behind a reusable service while the HTTP route still awaits it synchronously before responding.
- A request-independent `orders/create` executor runtime now exists and is disabled by default through `SHOPIFY_ORDERS_CREATE_EXECUTOR_ENABLED=false`.
- The executor processes only explicitly enrolled `WebhookEvent` rows whose `executionAvailableAt` is non-null and due, or whose non-null processing lease has expired. Legacy rows with null availability or lease remain excluded and are not backfilled.
- Due RECEIVED work, due FAILED retries, and expired PROCESSING takeover use database-backed atomic claims. `WebhookEvent` generation, attempt, lease, availability, and status fields remain the execution and retry authority; `OperationalJob` is best-effort metadata only.
- Heartbeats extend current ownership, and generation fencing plus the commerce transaction fence prevent an expired or replaced owner from finalizing failure or committing commerce.
- Exhausted expired PROCESSING ownership is fenced and terminalized without running commerce or Current-State Repair.
- Executor-owned seller_info, image, and tax Admin requests use a deadline derived from half the configured lease. The synchronous webhook path has no new request deadline.
- Fenced ingestion uses an order-scoped PostgreSQL transaction advisory lock and verifies the current event generation and unexpired lease before commerce mutation and final success.
- Current-State Repair uses the same deterministic order-scoped advisory transaction lock. Dry-run reports `active_shopify_order_intake`; execute reacquires the lock, rechecks authoritative actionable intake and local plan assumptions, and requires a fresh dry-run if either changed. Legacy no-lease `PROCESSING` does not claim active-intake authority.
- Explicit admin recovery can fence a legacy `RECEIVED`/`FAILED` attempt, but a retryable legacy failure keeps `executionAvailableAt` null so the action does not enroll that historical row for automatic execution.
- The current synchronous route does not supply a fenced execution context and does not require lease fields.
- When explicitly enabled with a database configuration, the executor polls immediately and periodically, consumes durable retries, heartbeats active work, and drains active ownership for at most one lease during graceful shutdown.
- Durable fast acknowledgement has a code default of `SHOPIFY_ORDERS_CREATE_ASYNC_ACK_ENABLED=false`. With the flag disabled, the existing synchronous route remains unchanged and does not enroll incoming events. The verified production environment overrides this default with Fast ACK enabled.
- Enabling fast acknowledgement requires `SHOPIFY_ORDERS_CREATE_EXECUTOR_ENABLED=true`; invalid startup configuration fails closed.
- With both flags enabled, the verified route atomically persists the retained event envelope and enrolls it with `sourceShopifyOrderId` plus database-current `executionAvailableAt`, then returns `202` without seller-info lookup, operational-job creation, commerce processing, or direct executor invocation.
- A persistence failure returns retryable `503`, so Shopify is not told that an event was durably accepted when no inbox row exists. Duplicate responses are derived from retained event status and scheduling fields without mutating legacy unenrolled rows.
- Request timing logs include the safe route name, response status, elapsed time, and response size; intake logs correlate only by internal webhook event id and outcome, never by raw payload or secret material.
- Production fast acknowledgement was not activated as part of this implementation phase.
- The first production fast-ack canary durably enrolled its event and returned `202`, but executor commerce processing exposed Prisma's inability to deserialize the `void` result selected from PostgreSQL `pg_advisory_xact_lock`.
- The shared order advisory-lock query now casts that result to a Prisma-supported `text` scalar. Its order key, `hashtextextended(..., 0)`, blocking transaction-scoped lock behavior, fencing boundary, and shared executor/recovery/Current-State Repair usage remain unchanged.

### Production Fast ACK Rollout Closure

- A subsequent successful production canary used Shopify order `#1124` (`8131796599121`) and `WebhookEvent` `cmtbnqjx90001n92curc7387l`.
- HMAC verification passed and the webhook returned HTTP `202` in approximately 10 ms after durable intake, before executor completion.
- The executor claimed generation `1`, attempt `1`, processed in approximately 1,111 ms, and finalized the event as `PROCESSED`.
- The canary created exactly one local order, the correct vendor allocation and finance state, no duplicate commerce writes, and the order was visible in the panel.
- No additional `orders/create` or `orders/updated` HTTP `401` delivery was observed for the canary, and `/ready` returned HTTP `200`.
- Permanent production activation was subsequently verified with `SHOPIFY_ORDERS_CREATE_ASYNC_ACK_ENABLED=true` and `SHOPIFY_ORDERS_CREATE_EXECUTOR_ENABLED=true`.

## Operational Rules
- Shopify is the commerce and order source of truth.
- This application owns post-order operational state:
  - allocations
  - assignedVendorId
  - fulfillment workflow
  - reassignment
  - audit trail
  - finance reporting
  - diagnostics
- Use vendor slug mapping from `seller_info`, not display-name heuristics, for production ingestion.
- Backend must validate vendor ownership before creating fulfillments or updating tracking.
- Backend must preserve historical vendor assignment for refunds by using the original order mapping snapshot.
- Webhook registration tooling must be mixed-state-safe: already-registered topics must not block registration of missing topics.

## Open Questions
- Exact Shopify Admin API version to use.
- Whether fulfillment orders are already split in a way that maps cleanly to vendor-owned line items.
- How cancelled or closed fulfillment orders should be handled.
- Whether customer notification should always be `true` or configurable.
- Whether return authorization details beyond `refund_line_items` are needed.
- Whether `seller_info` should include `variant_id` fallback in the future.
- Whether all four return lifecycle topics are available for this store after `read_returns` scope is added.
- Whether `RETURNS_APPROVE`, `RETURNS_DECLINE`, and `RETURNS_CLOSE` payloads all include `return.id`.
- Whether `returnLineItems` can span multiple vendors in a single return request and how UI should present that.
- Whether return request cancellation exists as a separate event or topic.
- Whether every return workflow in this store creates reverse deliveries with tracking immediately, or only after customer/merchant shipping information is entered.
- Whether all stores emit `RETURNS_CANCEL`, `RETURNS_REOPEN`, `RETURNS_UPDATE`, and `RETURNS_PROCESS` consistently.
- Whether `RETURNS_CANCEL` payload clearly differentiates customer cancellation vs. merchant cancellation.
- Whether this store emits `FULFILLMENT_EVENTS_CREATE` for every manual Shopify Admin delivered-state change.
- Whether `FULFILLMENTS_UPDATE` is sufficient for tracking edits after fulfillment creation or whether an order-level fallback should be tested later.

## Implementation Guardrails
- Before coding Shopify-dependent behavior, read this document.
- If Shopify behavior is unknown, ask Shopify AI before implementation.
- Do not invent payload shape, metafield timing, fulfillment behavior, or refund behavior.
- Prefer diagnostics or failed state over silent fallback when mapping is unresolved.
- Keep mock and frontend behavior separate from production Shopify assumptions.
- Do not infer vendor ownership from raw return webhook payload alone.
- Do not map return requests directly from refund data.
- Do not create refund ledger entries for return requests until `refunds/create` occurs.
- Keep return request state and refund state as separate lifecycle states.

## P05-I03A Return item evidence (2026-12-03)

The [Admin GraphQL 2026-01 ReturnLineItem](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/ReturnLineItem) exposes a globally unique `id` and `quantity` (the quantity being returned), separately from processable, processed, refundable and refunded quantities. [Return](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/Return) exposes return line items as a paginated connection. [FulfillmentLineItem](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/FulfillmentLineItem) identifies the fulfillment line and its associated original order line; its quantity represents fulfilled units, not requested Return units.

The application's Return detail read now requests `quantity` only for configured `2026-01`; the repository default remains `2024-01` and the currently deployed API version is **UNKNOWN**. Its first 20 Return line items are treated as complete for item-evidence storage only when Shopify explicitly reports `hasNextPage: false`. Fallback reverse-fulfillment identities have no authoritative ReturnLineItem ID or requested quantity. A complete canonical read with one ReturnLineItem per existing local Return record can store those two exact values. If multiple ReturnLineItem IDs map to one local record, the scalar fields remain null for a new record; no arbitrary item is chosen. A persisted conflicting identity causes ingestion to need attention. This does not resolve the existing local-record cardinality limit or establish native customer-account behavior from mocked fixtures.

Historical missing item identity and quantity remain unknown; purchased, allocation and refunded quantities are not substitutes. No backfill, refund decision, return-shipping entitlement or Shopify mutation is part of I03A.

I04C local connection (2026-12-04): the existing canonical `returns/request` mapper stores related `ReturnItemEvidence` for every mapped exact Shopify ReturnLineItem only when the configured API version is `2026-01`, the direct page is explicitly complete, and every item has an exact original order-line ID and positive requested quantity. Incomplete pages, fallback identities and missing quantities remain without decision evidence. A complete later read that conflicts with stored identity needs attention; quantity changes after a decision are rejected by the I04B database trigger. The internal decision service is not exposed through a production route and does not issue a Shopify mutation. The deployed API version, Return pages beyond the first 20, and live customer-account response shapes remain UNKNOWN.

## P05-I03C — approved automation versus Shopify 2026-01 contract (2026-12-04)

**Owner policy, not deployed behavior:** K01–K07 in `docs/UI_REDESIGN_PROGRESS.md`
supersede mandatory manual Admin approval/refund for newly submitted accepted
Return quantities. Receipt alone is not acceptance or refund. Existing historical
decisions are neither attributed to an actor nor replayed into automatic refunds.

**Official schema verified:** [returnProcess](https://shopify.dev/docs/api/admin-graphql/2026-01/mutations/returnProcess)
accepts selected ReturnLineItem IDs and quantities, confirms processing and
disposition, and permits optional refund financial transfers. [ReturnLineItem](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/ReturnLineItem)
separately exposes `quantity`, `processableQuantity`, `processedQuantity`,
`refundableQuantity` and `refundedQuantity`. The [2026-01 Return object](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/Return)
describes `removeFromReturn` with selected item IDs and quantities and
`returnClose` as a separate completion mutation. Removal is not documented as
a native rejection decision or reason. [Refund](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/Refund)
has nullable `return`; [RefundLineItem](https://shopify.dev/docs/api/admin-graphql/2026-01/objects/RefundLineItem)
links to the original order LineItem, so neither field alone guarantees exact
ReturnLineItem attribution in ambiguous cases. A Refund object alone does not
prove a successful monetary transaction; the existing canonical transaction
gate remains authoritative. The [2026-01 disposition input](https://shopify.dev/docs/api/admin-graphql/2026-01/input-objects/ReverseFulfillmentOrderDisposeInput)
references the [ReverseFulfillmentOrderDispositionType enum](https://shopify.dev/docs/api/admin-graphql/2026-01/enums/ReverseFulfillmentOrderDispositionType),
which includes `NOT_RESTOCKED`. This verifies schema support, not correct
inventory treatment for our store.

**Operational UNKNOWNs:** repeated partial processing in this store; safe
removal of rejected residual quantities; Return-to-RefundLineItem attribution;
timeout recovery and retry; atomicity of processing, disposition and money;
automatic closure for partial or not-restocked Returns; exact closure/removal
sequence; Product Panel inventory treatment; rejected-product physical handling;
and live mutation scopes/permissions. The available schema does not select
`returnProcess`, `removeFromReturn` or `returnClose` as the execution strategy.
No live Shopify mutation or store-specific verification occurred in I03C.

## P05-I04F cancellation contract boundary (2026-12-04)

The owner supplied a Shopify AI clarification with [versioned 2026-01 Return lookup](https://shopify.dev/docs/api/admin-graphql/2026-01/queries/return), [returnCancel](https://shopify.dev/docs/api/admin-graphql/2026-01/mutations/returnCancel), [ReturnStatus](https://shopify.dev/docs/api/admin-graphql/2026-01/enums/ReturnStatus), [webhook topics](https://shopify.dev/docs/api/admin-graphql/2026-01/enums/WebhookSubscriptionTopic), [returnCreate](https://shopify.dev/docs/api/admin-graphql/2026-01/mutations/returnCreate), and [returnableFulfillments](https://shopify.dev/docs/api/admin-graphql/2026-01/queries/returnableFulfillments). The [unversioned return-management guide](https://shopify.dev/docs/apps/build/orders-fulfillment/returns-apps/build-return-management), [webhook guide](https://shopify.dev/docs/apps/build/webhooks), and [Help Center](https://help.shopify.com/en/manual/fulfillment/managing-orders/returns/processing-returns) are guidance, not versioned API response guarantees. The documented contract supports lookup by Return ID; CANCELED means the reported Return is cancelled; `returnCancel` cancels eligible OPEN Returns and restores items to fulfilled status; `returns/cancel` exists, but webhook delivery is not guaranteed. A cancelled Return cannot be reopened; a new Return may be created only for currently eligible fulfillment items, with `returnableFulfillments` exposing current quantities. I04F does not call any of these APIs.

Cancellation-specific idempotency, exact repeated-cancel response, lost-response outcome, whether a timed-out request remains in flight, strict read-after-write behavior, whether OPEN proves non-execution, a safe automatic retry and a maximum waiting period proving non-execution remain **UNKNOWN**. Do not extrapolate a CLOSED error example to CANCELED Returns. Canonical CANCELED observation establishes reported state, not which request caused it. These unknowns prohibit automatic retry or replacement Return creation in this persistence-only stage.

Earlier I03A/I04C entries marked the deployed API version UNKNOWN at the time of those reports. A later owner-supplied verified Render observation found configured version `2026-01`, actual requested URL version `2026-01`, and effective `X-Shopify-API-Version` `2026-01`. This is a **prior runtime observation**, not a new live I04F check. Current deployed version at the time of I04F is **UNKNOWN**.
