# Vendor Workspace UI Redesign — Implementation Progress

## P01 — Admin Allocation Finance Summary Preservation (2026-11-18)

Scope: preserve the existing Orders panel's allocation financial summary in the
standalone Order Detail before any future P04 panel removal. Only P01 is implemented.
Baseline: `6675f6230fb2fde445cb843034c873d7a683629a` (`origin/main`).
Branch: `codex/ui-p01-admin-finance-summary`.

### Changed files and decisions

- `src/pages/OrderDetailPage.tsx`: adds an Admin-only **Allocation finance summary**
  article before the existing settlement preview. Uses existing detail styling and
  a page-local presentation helper; no shared component or CSS refactor.
- `src/pages/OrderDetailPage.test.tsx`: adds 34 focused presentation/authorization
  cases alongside the existing Order Detail regressions.
- `docs/UI_REDESIGN_PROGRESS.md`: records this new initiative without rewriting
  the historical Package 4–6 closure records.

### Financial authority and isolation

The only source is the existing `order.allocationFinanceSummary`, already returned
for Admin reads and preserved by `src/services/real/orders.ts`. No API, DTO, backend,
schema, monetary calculation, ledger writer, settlement or payout behavior changed.
The Orders panel remains unchanged. Existing detail finance preview, related ledger
links, Shopify snapshot, shipment actions and notification choices remain intact.

Preserved display contracts:

- Product value, commission, commission VAT and shipping deduction use the existing
  panel's TRY formatting. The DTO has no independent currency field; Shopify order
  currency is not substituted and no conversion is performed.
- Shipping deduction status is displayed separately from its amount using the DTO's
  `available`, `pending` or `unavailable` value.
- Estimated, approved, paid-payout and cashless-offset contributions have distinct
  labels. Settlement and payout statuses stay separate. Paid time comes only from
  the supplied `paidAt`; approval never manufactures payment evidence.
- Missing monetary values remain `Not available`, not zero. An omitted summary
  does not create a substitute. `available: false` displays the existing review-required
  message and no amounts, including ambiguous-authority responses.
- The panel's negative `estimated` / `partially_refunded` primary-payable suppression
  is preserved; it does not suppress other contribution types.

Rendering reuses the existing Admin predicate and the detail page's authenticated,
selected-Vendor/allocation identity checks. Vendor, Support and Finance roles cannot
see the article, even if a fixture includes summary data. Vendor-scoped query keys,
no previous-data placeholder and the keyed detail component remain unchanged.

### Executed validation

- Focused existing/new regressions: **393 passed, 0 failed, 0 skipped**, five files:
  Order Detail, Orders, allocation-finance-summary, Admin Orders read route and
  operational deep links. The new P01 subset is 34 cases.
- `npm run build`: passed (TypeScript + Vite; existing large-chunk warning).
- `npm run backend:typecheck`: passed.
- `npm run backend:build`: passed.
- `npm run backend:smoke`: passed in explicit no-DB mode; DB-backed webhook
  processing was intentionally skipped by the existing script. No production or
  provider access. This is not PostgreSQL integration evidence.
- Full `npm run test -- --reporter=json --outputFile=/private/tmp/p01-tests.json`:
  **4,529 passed, 0 failed, 724 skipped**, 343 test files. All 724 skipped cases
  are existing conditional PostgreSQL tests across 58 files; none is a new P01 test.
  Order Detail: 224 passed (34 new P01); Orders: 134 passed; allocation summary:
  13 passed; real Orders summary mapper: 2 passed. No skips/assertions were added
  or weakened.
- `git diff --check`: passed before documentation; repeated before commit.

UI tests use mocked services/fixtures. Existing financial authority tests use mocked
database inputs; none of these results proves production behavior. Local test runs
use an inert loopback database URL and no production configuration. No new database
test is necessary for this frontend-only rendering addition. Existing conditional
PostgreSQL suites require their own disposable environments and must not be counted
as locally executed when skipped.

Backend runtime smoke is checked separately in isolated no-DB mode with external
network egress guarded and the provider URL set to inert loopback. Real-API dry-run
is not executed: no disposable real-API backend was started for this UI rendering change. No
lint script exists in the project. Browser CI execution is reported separately from
the mocked component evidence.

### Delivery status and limitations

At this document's commit, GitHub CI is pending feature-branch/Draft-PR delivery;
the actual run URL and job outcomes are reported in the P01 delivery response.
This record does not claim merge, deployment or production validation.

TRY remains the existing presentation contract, not a newly established multi-currency
guarantee. Admin allocation summary is distinct from ledger preview, related finance
records and whole-order Shopify amounts. No new Finance links were introduced.

P02–P09 remain unimplemented. P04 must verify remaining shipment/information parity
before removing the Orders panel. No panel, automatic detail query, legacy link or
provider behavior was removed during P01. Merge and deployment require separate approval.

## P02 — Orders Shipment Actions & Operational Information Parity (2026-11-18)

Baseline: `1db1f560a026ac152ab746f73bd4cb5a5a898a06`, PR #69 merged.
Branch: `codex/ui-p02-orders-shipment-parity`.
Scope: P02 only. Orders panel and P01 remain intact. The user explicitly approved
opening a returned label only while the same Vendor/allocation detail remains open;
a changed context or unmounted page must not open it. P04 is not ready by this record.

### Verified comparison and bounded changes

| Function | Panel versus original detail | P02 result / source |
| --- | --- | --- |
| Smart label orchestration | NO_PARITY: panel combines open/create/retry; detail has separate controls | Contextual entry uses existing handlers; returned label opens in the user-approved current context only |
| Shipment creation | PARTIAL_PARITY: same API; detail supports shipment-only overrides | Existing `handleCreateShipment` payload/recovery retained; no new mutation |
| Existing label opening | PARTIAL_PARITY: same `openShipmentLabel` utility; different presentation/access conditions | Utility unchanged; contextual open performs no create/retry POST |
| Failed retry | PARTIAL_PARITY: panel checks failed status; detail has evidence-based recovery guards | Existing `canRecoverFailedShipment` and ordinary retry handler retained; no Admin dry-run retry substitution |
| Automatic opening | NO_PARITY: panel opens create/retry labels; detail presents result/manual open | User-approved difference: automatic opening only while same Vendor/allocation remains mounted; no opening after context change |
| Tracking | PARTIAL_PARITY: number/link available, presentation/terminal handling differs | Existing helpers and role/terminal sections retained; no duplicate tracking card |
| Provider/carrier | PARTIAL_PARITY: rail summary versus existing detail evidence | Existing provider/carrier formatting and role boundaries retained |
| Fulfillment synchronization | PARTIAL_PARITY: panel summary versus detailed persisted sync evidence | Existing distinct operational/shipping/fulfillment/sync axes unchanged |
| Warnings/guidance | PARTIAL_PARITY: context-specific copy | Existing warnings, Support/operational guidance and terminal states retained |
| Pending/success/error | PARTIAL_PARITY: panel tags selection feedback; detail uses shipment action state | Existing result/error helpers retained; synchronous reservation and mounted/Vendor completion guards added |
| Terminal restrictions | PARTIAL_PARITY: existing operational story disables shipment creation | Same story gates new entry; cancelled/blocked/refund-terminal cases tested |
| Restricted Vendor | EXACT_PARITY: existing restricted-account checks | New entry disabled using existing restriction; no permission expansion |
| Late responses | PARTIAL_PARITY: different page/selection lifecycles | Ordinary create/retry completion cannot populate feedback after keyed detail unmount/Vendor change; explicit user-approved context policy tested |
| Operational metadata | PARTIAL_PARITY: detail already has customer/channel/Shopify reference; allocation ID missing | Admin-only Allocation reference added to existing header |
| Last update | NO_PARITY in the original detail: panel chooses shipmentUpdatedAt/provider response/fulfilledAt/order date | Same precedence/formatter added as a read-only field; not a new event timestamp |
| Timeline | PARTIAL_PARITY: different event projections | Existing assignment/rejection, shipment and fulfillment timeline retained; no fabricated events or duplicate timeline |
| Shopify snapshot | PARTIAL_PARITY: detail already contains authorized snapshot/integration data | Existing section retained; no duplicate snapshot |
| Invoice | EXACT_PARITY for these fields: existing detail has number/date/amount/received time/URL with Admin gate | Existing section and links unchanged |

Relevant production sources: `src/pages/OrdersPage.tsx` (`handleSmartLabelAction`, panel),
`src/pages/OrderDetailPage.tsx` (existing create/retry/result/recovery handlers and
operational sections), `src/lib/shipmentLabelOpening.ts`,
`src/services/real/orders.ts`, `backend/src/modules/shipping/shipping-execution.routes.ts`
and `shipping-execution.service.ts`. No backend or API contract change was required.

Exact changed files:

- `src/pages/OrderDetailPage.tsx`: contextual label entry; synchronous shared guard
  for ordinary create/failed-retry; completion guards; Admin Allocation ID and Last
  update. Reuses existing styles and missing-field form, including Admin errors
  reached through the contextual entry. No full-width redesign or panel removal.
- `src/pages/OrderDetailPage.test.tsx`: 26 focused P02 cases added; existing assertions
  remain unchanged. Tests cover open without mutation, correct create/retry payload,
  non-failed no-label blocking, rapid clicks, reservation release on errors,
  missing-field recovery, restricted/terminal/Support boundaries, foreign read,
  A→B→A and same-Vendor allocation navigation with delayed completion.
- `docs/UI_REDESIGN_PROGRESS.md`: this record only; historical closure records untouched.

### Preserved contracts

- `/orders/:orderId` still identifies an allocation. Existing authenticated Admin
  selected-Vendor and Vendor membership/ownership checks are unchanged.
- Contextual action is real-mode only, for Admin or the existing eligible Vendor;
  Support receives no new action. Existing terminal/actionability and restriction
  predicates remain in force. Existing historical label controls are untouched.
- No shipment exists: use the current creation path. Label exists: only open it.
  Recoverable failure: current ordinary failed-retry path. Non-recoverable/no-label:
  no retry/create; provider availability message. Known missing fields continue
  through the existing required completion form.
- Guard is reserved synchronously before ordinary mutation; released in `finally`.
  No backend cancellation or cross-instance duplicate guarantee is claimed.
- Create/retry payloads, customer overrides and Navlungo retry options remain intact.
  Admin diagnostic retry and provider-specific operations are not redesigned.
- `notifyCustomer` remains initially false and user-controlled on tracking submission.
  No Shopify, provider, authorization, Finance, settlement or payout rules changed.
- P01 summary/helper/role conditions, Finance links, Orders panel, Returns,
  navigation, CSS and CI are unchanged.

### Explicitly approved label-opening policy

The user selected: "Etiketi yalnız aynı Vendor ve sipariş hâlâ açıkken otomatik aç;
bağlam değiştiyse açma." Ordinary create/failed-retry handlers now reuse the existing
label-opening utility only after the current mounted/Vendor completion guard. The
Vendor/allocation-keyed detail component invalidates the old mount on navigation,
including A→B→A. Existing manual opening remains. No create/retry runs on mount.
Label-format/open errors are shown separately in the contextual action without
replacing the existing successful shipment-record feedback or repeating the operation.
This intentionally differs from the panel's unguarded label-open
continuation and is not evidence that all list-panel code is removable. No unresolved
label-opening decision remains for P02; unrelated D08 decisions remain outside scope.

### Validation and delivery

- Focused five-file regressions after the approved auto-open and error handling:
  **448 passed, 0 failed, 0 skipped** (Order Detail,
  Orders, shipment client, shipping foundation, operational deep links).
- P02 adds 26 component cases; P01's 34 cases remain included.
- Frontend TypeScript/Vite build: passed; existing large-chunk warning remains.
- Backend typecheck and build: passed; backend source unchanged.
- Final full suite (`npm run test -- --reporter=json --outputFile=/private/tmp/p02-delivery-tests.json`):
  **4,555 passed, 0 failed, 724 skipped**, 343 files. Skips are existing conditional
  PostgreSQL cases; no new skips or weakened assertions. Order Detail: 250 passed;
  Orders: 134; shipping foundation: 58; shipment client: 1; operational deep links: 5.
  P01: 34 passed; P02: 26 passed (included in these totals).
- `npm run backend:smoke`: passed in explicit no-DB mode, provider URL inert
  loopback and external egress guarded. Existing DB-backed smoke processing was
  intentionally skipped; this is not PostgreSQL verification.
- An intermediate full regression caught label-opening errors replacing the successful
  shipment-record feedback. UI presentation was corrected to keep both results
  separate; the original regression assertion was preserved. Final full suite passed.
- Tests use mocked services/synthetic data and the existing test egress guard.
  Database-dependent suites need their own disposable environments. No production,
  Shopify or shipping-provider mutation was executed. No new PostgreSQL test is
  necessary for the unchanged backend contract; no real-backend/browser claim is made.
- Real-API dry-run not executed: no disposable real-API backend started for this
  frontend change. No lint script exists. Git diff checks repeated before commit.

At this record's commit, Draft-PR CI is pending delivery. Exact commit/PR/run/job
identities and observed results are reported in the delivery response. No merge or
deployment is authorized; no P03/P04 work starts automatically.

## P03 — Returns Detail information parity

### Verified baseline and scope

- Isolated branch `codex/ui-p03-returns-detail-parity`, based on main
  `27c9da6a694da9b84f1990c97b2fdcfe5b46d02c`; PR #70 verified merged.
- Original checkout and unrelated modifications preserved. P03 changes only
  `src/pages/ReturnDetailPage.tsx`, `src/pages/ReturnDetailPage.test.tsx` and this file.
- D07/D08 investigation leads were checked against current source. No panel,
  operational sidebar, route, navigation, backend, DTO, mapper, stylesheet or
  financial/provider behavior is removed or changed.

### Panel versus Detail matrix

| Area | Before | After | Evidence / limit |
| --- | --- | --- | --- |
| Return lifecycle labels | EXACT_PARITY | EXACT_PARITY | Existing operational/terminal helpers retained |
| Refund pending/terminal interpretation | EXACT_PARITY | EXACT_PARITY | Existing refund projection and review guards retained |
| Request date | EXACT_PARITY | EXACT_PARITY | Existing date field, no new timestamp |
| Reason/customer note | EXACT_PARITY | EXACT_PARITY | Existing detail content retained |
| Vendor carrier/tracking | NO_PARITY | EXACT_PARITY | Read-only summary from authorized detail fields |
| Item name/SKU/variant/quantity/image | PARTIAL_PARITY | PARTIAL_PARITY | Actual detail lines retained; legacy summary-only SKU fallback unresolved |
| Item amount | NO_PARITY | PARTIAL_PARITY | Actual formatted detail-line amounts displayed; no summary-total synthesis |
| Support | PARTIAL_PARITY | EXACT_PARITY | Existing local Return ID/modal/tickets retained; first item SKU added to snapshot |
| Timeline | PARTIAL_PARITY | PARTIAL_PARITY | Existing request/receipt/review/refund/Support projections retained; Closed timestamp gap below |
| Review actions/restrictions | EXACT_PARITY | EXACT_PARITY | Existing receipt/approve/reject/Support/restricted/terminal gates retained |
| Admin shipment diagnostics | EXACT_PARITY | EXACT_PARITY | Existing Admin card unchanged, no duplicate Vendor card |
| Vendor/route lifecycle and deep links | EXACT_PARITY | EXACT_PARITY | Existing Vendor+Return query/remount/response guards retained and tested |

EXACT_PARITY describes these shared UI contracts, not identical layouts or live
provider/production verification.

### Shipment and amount semantics

- A Vendor gets a summary only when carrier, tracking number or tracking URL is
  present. A provider ID alone is insufficient. Missing text uses `Not provided`;
  URL-only tracking uses `Open tracking`. Existing cancellation/terminal predicates
  label retained tracking as historical. No provider IDs, diagnostics or controls
  are added for Vendors; Admin retains the original detailed card.
- `getReturnedItems` still prefers actual `refundedItems`, then `items`. Formatted
  nonblank item amounts, including zero, are displayed verbatim as **Item amount**.
  No multiplication, currency conversion or whole-return-total fallback is added.
- Missing amount on a Shopify return request without a refund reference uses
  `Not posted`; other missing amounts use `Not available`. This defensive UI handling
  does not change the API's string type or the real client's existing formatting.
- Backend `toAllocationReturnedItem` uses allocation line value, whereas
  `toRefundReturnedItem` uses refund-line subtotal. Therefore the existing field
  `refundAmount` is not universally evidence of a completed cash refund. Displaying
  it does not create a refund event or financial authority.

### Timeline, Support and remaining decisions

- Existing detail `getTimeline` and panel `buildTimeline` were compared. Dedicated
  receipt/review dates exist; some existing approval/shipment/refund projections
  use `updatedAt` fallbacks. These projections are unchanged, not newly certified
  event timestamps. Admin Finance events remain separate.
- Terminal panel adds `Closed` using `updatedAt`/request-date fallback. Detail has
  no distinct persisted closed-event timestamp in its current contract. P03 does
  not fabricate that event/date or alter the existing normalization protected by
  regression tests. Exact Closed-event parity is **USER_DECISION_REQUIRED** if it
  must be preserved before P05: establish an authoritative event/date contract or
  separately approve an explicitly qualified presentation. No API change is made.
- Panel legacy SKU-only fallback repeats the whole-return amount and invents a
  quantity of one. This is not copied. If actual detail lines are absent, existing
  `No returned items` stays. Preserving legacy per-item quantities/amounts requires
  authoritative line evidence; **USER_DECISION_REQUIRED** for that affected portion.
- Existing Contact support/modal/local ReturnRecord ID/linked-ticket flow and
  review-blocking rules remain. First actual item SKU restores panel snapshot
  context. No Support endpoint, workflow or permissions change.
- Full parity and P05 panel-removal readiness are **not claimed**. The above
  timeline/legacy decisions and their verification remain dependencies before
  any separately authorized panel removal. P03 is partial with those bounded
  decisions, not blocked for the completed shipment/item-line presentation.

### Validation and delivery

Validation results and Draft-PR CI state are recorded below after execution.

- Final full suite: **4,584 passed, 0 failed, 724 skipped**, 343 files.
  P03 adds 29 passing component cases. Return Detail: 94; Returns list: 55;
  Returns real-client mapping: 13; review route/service: 16; Admin reads: 9;
  operational deep links: 5. These six focused files total **192 passed** in
  the final run. Order Detail: 250; Orders: 134; P01's 34 and P02's 26 cases
  remain passing (included in totals).
- Initial focused run found one new Admin assertion selecting an existing provider
  ID repeated in several Admin sections; scoped it to the existing shipment card.
  Broader focused run then found the old Vendor test expecting carrier/tracking to
  be entirely hidden. Updated that test for the explicitly approved read-only
  summary while preserving its Admin-diagnostics and lifecycle protections.
  No old test was deleted or skipped; no assertion hides a production regression.
- Existing conditional PostgreSQL suites account for all 724 skipped tests; no
  new skips. No disposable PostgreSQL, real-backend browser or live provider test
  was run for these frontend-only changes. Mock component evidence is not backend
  authorization or production evidence. Backend ownership source is unchanged.
- Frontend TypeScript/Vite build, backend typecheck and backend build passed.
  Existing Vite chunk-size warning remains. Backend smoke passed with explicit
  no-DB mode, inert loopback provider URL and egress guard; DB-backed processing
  was intentionally omitted. Prisma client generation completed locally.
- Full suite used an inert `DATABASE_URL` on loopback port 9 and unset
  `TEST_DATABASE_URL`; no production credentials/database/services were used.
  `real-api:dry-run` was not run because no disposable real backend was started.
  No lint script exists. `git diff --check` passed.
- Delivery is a Draft PR only. At this commit its number and CI result are pending;
  exact PR/head/run/job evidence is supplied in the delivery response rather than
  represented as a historical PASS here. No merge or deployment is authorized.
- Classification for overall parity: `P03_PARTIAL_BLOCKED_BY_USER_DECISION` for the
  explicitly documented Closed-event/legacy-line portions; completed presentation
  has local PASS. This does not certify P05 panel removal.


## P03-FIX-01 — authoritative current closure evidence (2026-11-20)

- Isolated implementation based on main `2a0e7796d599795c0de62e77bf815a45a5a2ab66`.
- Adds four nullable ReturnRecord closure fields and a PostgreSQL sequence in one
  additive migration. No historical records are backfilled. PG16/PG18 bootstrap
  SQL and manifests are regenerated with the existing official refresh script;
  the schema checksum guard requires both updates.
- Reserve observation order before each existing canonical Return read. Atomic
  SQL fences older responses, matches exact Return/Order identities, and leaves
  operational timestamps/status/ownership unchanged. Existing-row evidence is
  committed independently before operational status guards; rejected operational
  transitions cannot undo an accepted closure observation. Existing row creation
  also applies the same fenced evidence within its existing transaction. The
  request-ingestion canonical read now occurs before opening that transaction;
  no database transaction is held across the Shopify request.
- Missing/invalid/failed canonical evidence preserves prior values; explicit null
  remains distinct. Mock-source reads do not establish Shopify authority.
- Existing Returns panel and detail use the same closure presentation helper:
  actual canonical date, `Kapanış tarihi bilinmiyor` when unknown, or no current
  closure event for known non-CLOSED canonical state. Panel remains present.
- Local final focused regressions: 269 PASS / 0 FAIL / 0 SKIP across 12 files,
  including seven actual disposable PostgreSQL 18 cases. Four additional directly
  affected route/runner suites: 38 PASS / 0 FAIL / 0 SKIP. Component/API mocks do
  not prove production behavior. PostgreSQL tests cover overlapping old/new reads,
  identity denial, rollback independence, UTC storage, null/omission/failure,
  duplicate application and mock-source rejection. The rollback case uses a real
  rejected transaction; unchanged operational-guard assertions remain unit tests.
- Frontend build, backend typecheck and backend build pass. No-DB backend smoke
  passes with outbound requests guarded and an inert loopback provider URL. PG16 and PG18 baseline
  refresh/restore checks pass; fresh PG18 bootstrap accepts 135 migrations. The
  bootstrap correctly refused a populated target during validation; a new empty
  disposable database was then used successfully.
- New PostgreSQL suite requires explicit isolated loopback database flags and was
  executed locally. It is not added to mandatory CI PostgreSQL suite lists in this
  change. No production database, live Shopify request or browser smoke was used.
- Draft delivery only; CI status is pending at this commit. FIX-01 is not marked
  complete until review, migration verification and GitHub CI are resolved.
  No financial/quantity/currency rules or operational status guards are changed;
  no history, backfill, P04/P05 work, merge or deployment is authorized.

## P04-01 — Order Detail Shopify delivery-sync presentation (2026-11-22)

Baseline: `ebcd6bc8546a53af1f520967560f517fb7765b54` (`origin/main`).
Branch: `codex/p04-01-delivery-sync-parity`.
Scope: closes the verified delivery-sync presentation gap only. P04 full-width
redesign and Orders panel removal are not implemented or declared complete.

- `src/pages/OrderDetailPage.tsx`: displays existing `order.shopifyDeliverySync`
  evidence inside the existing Fulfillment article. Exact panel copy is retained:
  confirmed → `Shopify delivery synced`; pending → `Shopify delivery sync pending`;
  rejected → `Shopify delivery sync failed`; outcome_unknown →
  `Shopify delivery sync needs verification`.
- Only exact `shippingStatus === 'Delivered'` and the existing operational story's
  `active_or_unknown` state permit the message. Canonical cancellation/conflict,
  refund-terminal and Vendor-blocked states suppress it. Admin sees all four
  applicable statuses; Vendor sees confirmed/pending only. Admin rejection uses
  the existing danger StatusBadge; unknown outcome uses warning. Null/absent
  evidence creates no message. Local Delivered and fulfillment success are not
  substituted for canonical Delivered-sync evidence.
- `shopifyDeliveryStatusSyncSkippedReason` remains a separate unchanged shipment
  diagnostic. Existing queries, Vendor/allocation identity checks, actions,
  operational rules, Finance, backend/API mapping, Shopify and Orders panel are
  unchanged. The presentation derives directly from current query data, with no
  new effect, request or state cache.
- `src/pages/OrderDetailPage.test.tsx`: 20 new mocked component cases cover the
  four Admin statuses/tones, Vendor visibility, null/absent evidence, non-Delivered
  gating, canonical terminal/blocked suppression, independent fulfillment sync,
  same-Vendor order navigation and a delayed A response after switching to B.
- Executed once: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx --reporter=json
  --outputFile=/private/tmp/sporgym-p04-01-tests.json`:
  **404 passed, 0 failed, 0 skipped/pending** (Order Detail 270; Orders 134).
  `npm run build` passed (TypeScript and Vite; existing large-chunk warning).
  `git diff --check` passed. No database, Docker, live Shopify or browser tests
  were executed; mocked component evidence does not prove production behavior.
- Third changed file: this existing progress record. Draft delivery and GitHub CI
  outcomes are reported separately; no merge or deployment is claimed here.
  Remaining complete panel-removal parity and full-width acceptance are unverified
  by this bounded change. Existing P01/P02 functionality is retained, not rebuilt.

## P04-02A — Non-Admin Payment Status preservation (2026-11-22)

Baseline: `ad69f9cecc1a697ef3850250188dddcb43a3cd66` (`origin/main`).
Branch: `codex/p04-02a-payment-status-parity`.

The P04-02 pre-removal review found that the Orders panel displays Payment Status
for non-Admin users, while Order Detail's Shopify financial-status field was
Admin-only. This bounded fix preserves that existing information without removing
the panel or implementing the full-width layout.

- `src/pages/OrderDetailPage.tsx`: adds Payment Status to the existing non-Admin
  Order financial summary, outside the unchanged current-state header. The section
  remains visible when monetary rows are absent; existing unknown amounts stay
  absent. Active/unknown operational state uses the existing trimmed
  `order.orderSnapshot?.financialStatus`, with `—` for absent/null/blank evidence.
  Canonical states instead use `getOperationalStory(order).financeLabel`: Sale
  voided, Review required, Refund completed or Held as applicable. These are
  existing display labels, not new payment/settlement/payout authority.
- Vendor, Support and Finance retain existing `orders:read` access and the same
  non-Admin visibility as the panel. Admin snapshot and P01 allocation summary
  are unchanged. No gateway, Admin diagnostics or additional full-order financial
  details are exposed. No route, query, effect, mutation, API or backend changes.
- `src/pages/OrderDetailPage.test.tsx`: 28 new mocked cases cover roles, active
  values, trimming/missing values, canonical precedence for all three non-Admin
  roles, absent monetary rows, Admin preservation, allocation navigation and a
  late previous-Vendor response using an explicitly switch-enabled membership fixture.
- Validation: the two-file Order Detail/Orders run initially recorded **431 PASS,
  1 FAIL, 0 SKIP**. The new no-monetary-rows fixture used `Not available`, whereas
  the existing source contract uses `Unknown`. Only that fixture was corrected;
  no application logic or assertions were weakened. Its focused rerun recorded
  **1 PASS, 0 FAIL**, with 297 other cases excluded by the test-name filter.
  Across these execution records, all 432 distinct cases have passing evidence:
  Order Detail 298 (including 28 new), Orders 134. Unchanged passing cases were
  not rerun. `npm run build` passed (TypeScript + Vite; existing chunk-size warning).
  `git diff --check` passed. No database, Docker, live provider or browser tests ran.
- Third changed file: this appended progress entry. Local mocked evidence is not
  production verification. Draft PR/CI status is reported separately; no merge or
  deployment is claimed. P04 is not complete: full panel-removal acceptance for
  timeline/timestamps, remaining metadata/product variants, deep links/Back and
  responsive/full-width behavior remains unverified. Do not remove the panel or
  begin P05 automatically.

## P04-02C — G1 read-only shipment information parity (2026-11-22)

Baseline: `57c7535723e210d1c0125b84468a7f27a56a4f06` (`origin/main`).
Branch: `codex/p04-02c-read-only-shipment`.
Scope: G1-14 existing-label opening, G1-26 shipment tracking-number fallback and
G1-27 existing tracking URL only. Orders panel remains unchanged.

- `src/pages/OrderDetailPage.tsx`: adds a small Shipment information presentation
  inside the existing Fulfillment article only for non-Admin, noncanonical-terminal
  states where the existing mutation-eligibility branch does not already show it.
  Admin and eligible/restricted eligible Vendor shipment cards remain unchanged,
  avoiding duplicate tracking cards. Support/Finance and read-only Vendor cases
  use the existing authorized Order Detail object, not a new query or permission.
- Uses the existing nullish tracking-number/URL helpers: allocation evidence first,
  then existing shipment-execution evidence. No number or URL is manufactured.
  Missing values remain Not available. Tracking links retain external-link safety
  attributes. Existing labels open only through handleOpenShipmentLabel and the
  unchanged safe openShipmentLabel utility; unsupported/failed PDF opening uses
  existing feedback and never falls back to create, retry or refresh.
- Canonical cancellation, conflict, refund-terminal and Vendor-blocked stories
  suppress the new presentation. Existing Admin historical displays are unchanged.
  Existing panel secondary label opening is read-only even for restricted Vendors;
  this does not enable their disabled Smart Label/mutation actions. Existing
  canUseFulfillmentActions, ownership, restriction, create/retry/refresh/update/
  cancel/Shopify predicates and P02 automatic-opening policy are unchanged.
- `src/pages/OrderDetailPage.test.tsx`: 37 new mocked cases cover all four roles
  across active/fulfilled allocations, false mutation availability, restricted
  Vendor reads, allocation/execution precedence, missing evidence, unsupported
  and failed PDF opening, all four canonical terminal stories, foreign ownership,
  allocation navigation and delayed previous-Vendor/allocation refetches. Assertions
  verify no shipment creation/retry/tracking/provider-refresh/Shopify probe or other
  shipment mutation is invoked by these reads and label opening.
- Executed once: OrderDetailPage + OrdersPage component suites:
  **469 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Order Detail 335, Orders 134;
  new G1 subset 37). Frontend TypeScript/Vite build and git diff --check pass.
  Existing large-bundle warning remains. No local PostgreSQL, Docker, live Shopify,
  provider operations, production access or browser smoke was used. Component
  mocks do not establish real-backend/browser/production behavior.
- Third changed file: this appended progress record. GitHub Draft PR and CI results
  are reported separately; no merge/deployment is claimed. G2 carrier precedence,
  G3 fulfillment timestamp and U1-U10 remain outside this implementation. P04
  full-width/removal acceptance is not complete; do not remove the panel or begin P05.

## P04-02D — G2 carrier presentation preservation (2026-11-22)

Baseline: `2ae7528799e514918171ba7e29ff6c9d54fa783d` (`origin/main`, PR #76 merged).
Branch: `codex/p04-02d-carrier-parity`. Scope: G2 only; G1 remains present.

### Consumer analysis and bounded presentation change

- `formatShopifyCarrierForShipment` supplies `shipmentShopifyCarrier`, which is
  used by Shopify-sync eligibility, the tracking mutation payload and diagnostic
  copy as well as the original Carrier UI. Changing that helper would change more
  than presentation. Its implementation, calculation, action predicates, payload
  and diagnostic consumers remain unchanged.
- `getRailProviderLabel` is used only by the Orders panel. Its active source order
  is formatted providerCarrierName, provider, allocation carrier, Provider pending;
  canonical stories use Blocked. Orders production code remains unchanged.
- `formatShippingProviderName` is shared by Orders, Detail and Vendor Profile UI,
  tracking-label formatting, diagnostics and the original operational helper.
  This shared formatter remains unchanged. Other providerCarrierName consumers
  are existing Support context/diagnostic data, API types, backend DTO mapping
  and a mock runtime fixture; none is modified.
- `src/pages/OrderDetailPage.tsx`: adds a local display-only helper. Non-TryOto
  meaningful providerCarrierName uses the same formatting as the panel. If absent
  or blank, the existing Detail fallback remains allocation carrier, then provider.
  This intentionally does not reorder the established fallback when no carrier
  evidence exists: the panel's provider-before-allocation order is not substituted
  into the Shopify payload or existing fallback contract.
- Try OTO delegates to the unchanged helper, preserving Sürat Kargo normalization,
  its existing supplied-name handling and allocation/Try OTO fallbacks. No provider
  is newly mapped to a physical carrier. Missing evidence stays Not available.
- The display value replaces only the existing active Carrier rows and adds one
  Carrier row inside the existing G1 read-only section for its already-authorized
  roles. No duplicate Carrier field or second shipment card is introduced.
  Canonical terminal states retain their existing Detail historical presentation;
  G1 remains suppressed there. Admin-only provider diagnostics remain Admin-only.

### Validation and delivery boundaries

- `src/pages/OrderDetailPage.test.tsx`: 40 new mocked cases cover four roles,
  active/fulfilled/restricted states, source/blank/missing fallbacks, Try OTO/Sürat,
  all four canonical terminal stories, G1 tracking/label access, delayed Vendor and
  allocation responses, and an explicit mock tracking submission proving the
  displayed carrier does not change the existing payload carrier.
- Initial two-file run: **506 PASS / 3 FAIL / 0 SKIP**. One existing assertion
  expected raw lowercase `kargonomi`; it now checks the exact Carrier row for the
  supplied/formatted `Kargonomi` value, retaining all provider-control assertions.
  Two new Admin cases incorrectly expected diagnostics to be hidden; they now
  assert existing Admin visibility while non-Admin suppression remains asserted.
  No application change or unrelated fix was made after that validation.
- Focused corrected-case rerun: **3 PASS / 0 FAIL**, with 372 cases excluded by
  the name filter. Across the records, all 509 distinct cases have passing evidence:
  Order Detail 375 (40 new G2), Orders 134. Unchanged passing cases were not repeated.
  Frontend TypeScript/Vite build and git diff --check pass; existing chunk warning
  remains. G1 and previous parity regressions remain passing in the initial run.
- Third changed file: this appended progress entry. Tests use frontend mocks only;
  no PostgreSQL, Docker, live Shopify/provider, production operation or browser
  smoke was executed. Draft PR/CI status is reported separately, not assumed PASS.
- No Orders/backend/API/auth/Finance/tracking/label integration or mutation handler
  changed. G3 and U1-U10 remain outside scope. No full-width implementation, panel
  removal, merge, deployment or P04 completion is claimed.

## P04-02E — G3 independent fulfillment completion evidence (2026-11-23)

Baseline: `06eda77c2de330a1899bd61d9295346473a3de37` (`origin/main`, PR #77 merged).
Branch: `codex/p04-02e-fulfillment-timestamp`. Scope: G3 only.

- Original loss: the panel has a separate Fulfillment synced entry whose date is
  fulfilledAt. Detail only used fulfilledAt as a fallback for tracking, Delivered
  and Last update; newer shipment/provider timestamps could obscure that evidence.
- Existing source: Orders service exposes allocation.fulfillment.fulfilledAt via
  toIsoString; the existing real mapper passes dto.fulfilledAt through (null becomes
  undefined). Native timeline mapping comes from assignment history and does not
  guarantee a fulfillment completion event. No backend/DTO/mapper change is needed.
- `src/pages/OrderDetailPage.tsx`: adds one read-only Fulfillment synced Activity
  event using order.fulfilledAt directly. Its condition matches the existing panel:
  no canonical operational story, and either fulfilledAt, fulfillmentIdPresent or
  shopifyFulfillmentSync.status === synced. Raw Fulfilled status alone does not
  create the event. Pending reassignment retains the existing panel condition.
- When sync evidence exists without a completion date, the unchanged shared
  OperationalTimeline date formatter displays its existing `—`. Invalid supplied
  dates also use that formatter fallback; no shipment/order/provider/delivery time
  is substituted. Display formatting does not change timestamp authority.
- Exact native fulfillment-synced labels (case-normalized) with the same valid
  instant as supplied fulfilledAt are replaced by this single current evidence
  entry before existing grouping. Date parsing is used only to compare identity,
  not to generate the displayed timestamp. Native entries with a different date
  remain intact; no fuzzy event-name or history inference is introduced.
- Admin, Vendor, Support and Finance retain authorized read access. Cancellation,
  conflict, refund-terminal and Vendor-blocked stories suppress the new event.
  Existing native timeline, operational rules, G1/G2, Delivered-sync, tracking,
  delivery and Finance authorities otherwise remain unchanged. No query/effect,
  shipment action, financial operation or permission is added.
- `src/pages/OrderDetailPage.test.tsx`: 36 new mocked G3 cases cover independent
  dates, all four roles, empty/equivalent/different native evidence, UTC-equivalent
  duplicate handling, missing/null/invalid dates, timestamp-only evidence, missing
  tracking/shipment data, pending reassignment, all four terminal stories, G1/G2
  preservation and delayed previous-allocation/Vendor responses. Mutations are
  explicitly asserted unused during rendering.
- One complete two-file execution: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx --reporter=json
  --outputFile=/private/tmp/sporgym-p04-02e-tests.json`:
  **545 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 411, Orders 134; new G3 36).
  No test correction or repeat run was needed. Frontend TypeScript/Vite build and
  git diff --check pass; existing bundle-size warning remains.
- Third changed file: this appended record. No shared timeline, API, backend,
  Shopify, financial, authorization or operational timestamp semantics changed.
  No local PostgreSQL, Docker, live provider/Shopify, production or browser smoke
  was used. Mocked component results are not real-backend/production evidence.
  Draft PR/CI state is reported separately. U1-U10 and full-width/panel-removal
  acceptance remain outside scope; no P04 completion, merge or deployment claimed.

## P04-U2 — Admin historical Vendor integration acceptance (2026-11-23)

Baseline: `8178f81502a8e56b382fb680d53550721705e812` (`origin/main`).
Branch: `codex/p04-u2-historical-integration`. Scope: U2 only.

- Original acceptance difference: the Orders panel masks Vendor integration status
  for canonical terminal stories, while Admin Order Detail retains the supplied
  value inside the existing Shopify order snapshot disclosure.
- Owner-approved contract: Admin may inspect existing historical integration
  evidence for cancelled/conflict/refund-terminal/Vendor-blocked orders. This is
  read-only snapshot evidence, not current shipment/fulfillment authority or a new
  permission. The existing Detail already satisfies this contract; no production
  component, Orders panel, API, mapper, backend, role or integration code changed.
- `src/pages/OrderDetailPage.test.tsx`: 27 added cases cover active and all four
  canonical terminal stories; supplied status/note/provider/external tracking and
  shipped-at evidence; absent/null/empty/whitespace status and absent snapshot;
  Admin-only visibility across Vendor/Support/Finance; no shipment/tracking/Shopify
  mutations; allocation navigation and delayed previous-allocation/Vendor responses.
  External tracking retains its existing target/rel safety attributes. Canonical
  terminal presentation and Smart Label restrictions remain in force; snapshot
  status is not substituted into current operational or Fulfillment presentation.
- One two-file execution: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u2-tests.json`:
  **572 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 438, Orders 134;
  new U2 cases 27). No failed cases, assertion weakening or repeat run.
- `npm run build` (TypeScript + Vite) and `git diff --check` passed; the existing
  chunk-size warning remains. Tests use frontend mocks; no local PostgreSQL,
  Docker, live Shopify/provider operation, production access or browser smoke ran.
- Changed files: this appended record and the existing Order Detail test file.
  U2 has local acceptance evidence and awaits GitHub CI/review; it is not marked
  merged or fully complete. No panel removal, role-model change, U3-U10 work,
  full-width implementation, merge, deployment or P04 completion is claimed.


## P04-U3 — Canonical refund-terminal Activity date attribution (2026-11-24)

Baseline: `b20fdd52a4fce593975550b7fcca6b2fd82adbab` (`origin/main`, PR #80 merged).
Branch: `codex/p04-u3-refund-timestamp`. Scope: U3 only.

- The backend-driven `ALLOCATION_REFUND_TERMINAL` story establishes terminal state,
  but its `Refund completed` and `Fulfillment not required` events have no supplied
  event-specific completion time. Finance record `date` maps local ledger
  `createdAt`; assignment/Vendor-block time is also not refund-completion evidence.
- `src/pages/OrderDetailPage.tsx`: for `refunded_completed` canonical events, use
  only the story event's own `at`, without the unrelated Finance/assignment fallback.
  Current undated events retain their labels and display the existing `—`.
  No new timestamp authority, event, query, mutation or permission is introduced.
- Existing separate Finance Activity records retain their amounts, ledger dates,
  authorized visibility and links. Cancellation and legitimate Vendor-block event
  date handling, G3 fulfillment completion and terminal action restrictions remain
  unchanged. Orders panel, backend, Finance/refund processing and Shopify are untouched.
- `src/pages/OrderDetailPage.test.tsx`: 18 new mocked cases cover Admin/Vendor,
  absent/empty/invalid timestamps, one/multiple ledger records, distinct block times,
  both canonical events, Finance links/amounts/dates, scope and mutation restrictions,
  and legitimate block-date preservation. Native-title collision fixtures are
  intentionally excluded from U3, leaving U4 behavior unchanged.
- Old production behavior with finalized new assertions: **8 PASS / 10 FAIL**;
  438 existing tests were not selected by the focused test-name filter. Every failure
  showed an unrelated date instead of `—`. An earlier test-authoring run exposed an
  incorrect expected Finance URL parameter; it was corrected to existing `ledgerId`
  before this baseline proof (no production link change).
- Corrected source validation: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx src/lib/orderOperationalStory.test.ts --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u3-final-tests.json`:
  **602 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 456, Orders 134, story 12;
  new U3 cases 18). Existing cancellation, G1/G2/G3/U2 and isolation regressions pass.
- `npm run build` (TypeScript + Vite) and `git diff --check` passed; existing bundle
  size warning remains. No database, Docker, live Shopify/provider, production
  operation or browser smoke was run. Component tests are not production evidence.
- Changed files: the component, its existing test file and this appended record.
  Draft PR/GitHub CI status is reported separately; local PASS does not imply CI PASS.
  U4 title-only suppression and coarse grouping risks remain unresolved. No U10
  readiness, panel-removal acceptance, P04 completion, merge or deployment is claimed.


## P04-U4-A1 — Canonical refund Activity audience visibility (2026-11-24)

Baseline: `11028a494705d8d309cc3de53e86f03db7c1de1c` (`origin/main`, PR #81 merged).
Branch: `codex/p04-u4-a1-canonical-visibility`. Scope: U4-A1 only.

- Reproduced with frontend fixtures: an Admin-only native refund/fulfillment title
  suppressed a Vendor-visible canonical refund-terminal event before the native
  entry was hidden. Production occurrence remains UNKNOWN.
- `src/pages/OrderDetailPage.tsx`: only for the canonical `refunded_completed`
  story and non-Admin audience, build the suppression-title set from native entries
  eligible under the existing raw-entry and native-visibility rules. Hidden native
  history cannot replace visible canonical evidence. The native records themselves
  and their audience rules are unchanged; no new permission is introduced.
- Admin suppression/precedence and non-refund canonical stories are unchanged.
  The backend terminal fact, canonical labels, terminal action restrictions and U3
  missing-date `—` remain intact. G3 same-instant fulfillment deduplication and
  different-instant history remain intact. No general grouping, ordering, native
  cancellation-label, event identity, mapper, backend or integration change.
- `src/pages/OrderDetailPage.test.tsx`: 8 new cases cover Admin/Vendor with no
  collision, refund-only, fulfillment-only and both collisions. They assert both
  canonical rows, absence of hidden native dates/content for Vendor, existing Admin
  native dates/history, Vendor/allocation scoping and no operational mutations.
- Test-first execution on original production source:
  `npm run test -- src/pages/OrderDetailPage.test.tsx -t 'P04-U4-A1 canonical refund
  audience visibility' --reporter=json --outputFile=/private/tmp/sporgym-p04-u4-a1-red.json`:
  **5 PASS / 3 FAIL**; 456 existing tests were outside the selected test-name filter.
  All failures were missing canonical rows in Vendor collision scenarios.
- Corrected source: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx src/lib/orderOperationalStory.test.ts --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u4-a1-tests.json`:
  **610 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 464, Orders 134, story 12).
  Includes existing cancellation, Vendor-block, G1/G2/G3/U2/U3 and isolation tests.
- TypeScript/Vite `npm run build` and `git diff --check` passed; the existing bundle
  size warning remains. Changed files: the component, its test file and this record.
  Draft PR/GitHub CI status is reported separately; no CI PASS is presumed.
- Tests use frontend mocks. No database, live Shopify/provider, production operation
  or browser smoke ran. Visible-native/Admin precedence, same-day grouping, broad
  audience/grouping interactions, event identity and ordering remain separate U4
  work. U4 is not closed; no panel-removal readiness, merge or deployment claimed.


## P04-U4-B1 — Distinct linked Return Activity preservation (2026-11-24)

Baseline: `01f4664f4961c2044a5991064acb40ef624030c6` (`origin/main`, PR #82 merged).
Branch: `codex/p04-u4-b1-distinct-return-activity`. Scope: U4-B1 only.

- Reproduced: two different linked Return records with the same title/status/UTC
  day collapsed to the first Activity row, losing the second detail link and its
  description/time. Production occurrence remains UNKNOWN.
- `src/pages/OrderDetailPage.tsx`: the existing grouping key additionally uses a
  Return record identity only when the event's existing `return-${id}` has a
  nonblank ID and its href exactly matches `/returns/${id}`. Existing relatedReturns
  mapping supplies both from the same record. No new ID or business authority is
  inferred from a title, timestamp, provider or Shopify text.
- Different verified Return IDs retain separate rows, links, own dates/descriptions
  and existing status presentation. Same-ID same-day grouping and empty-ID behavior
  remain unchanged. Events without the matching ID/URL pair retain the existing
  grouping equivalence; native Return/tracking controls verify this boundary.
- Canonical suppression, Admin precedence, audience/scoping, ordering, Finance,
  backend, Shopify/provider integrations and Orders panel remain unchanged. U3,
  U4-A1, G3 and existing terminal restrictions are preserved.
- `src/pages/OrderDetailPage.test.tsx`: 14 new mocked cases cover Admin/Vendor,
  distinct IDs at identical/same-day/different-day times, description/link/date
  association, single/same/empty IDs, unrelated-order exclusion, native Return and
  tracking grouping, scoped order access and no operational mutation calls.
- Finalized new tests on original production code:
  `npm run test -- src/pages/OrderDetailPage.test.tsx -t 'P04-U4-B1 distinct linked Return Activity'
  --reporter=json --outputFile=/private/tmp/sporgym-p04-u4-b1-red-final.json`:
  **10 PASS / 4 FAIL**; 464 existing tests were outside the selected filter. All four
  failures expected two distinct links but received one. An earlier authoring run
  also had two native-heading case mismatches, corrected before this baseline proof.
- Corrected source: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx src/lib/orderOperationalStory.test.ts --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u4-b1-tests.json`:
  **624 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 478, Orders 134, story 12).
- `npm run build` (TypeScript/Vite) and `git diff --check` passed. Existing bundle
  size warning remains. Changed files: the component, its test file and this entry.
  Draft PR/GitHub CI status is reported separately; local PASS is not CI PASS.
- No database, live Shopify/provider, production operation or browser smoke ran.
  General same-day tracking/shipment grouping, broader audience interactions,
  Admin canonical/native precedence, cancellation mapping and ordering remain
  separate U4 work. No U4 closure, panel removal, merge or deployment is claimed.


## P04-U4-D1 — Canonical-present cancellation Activity safety (2026-11-24)

Baseline: `9bf1e95f5a51a560fc4ad7789a77ce3e48e9a19d` (`origin/main`, PR #83 merged).
Branch: `codex/p04-u4-d1-cancellation-activity`. Scope: U4-D1 only.

- Original fixture-reproduced defect: when canonical cancellation existed, literal
  native `Shopify order cancelled` history could appear to Admin as a second,
  misleading Order created row at the history timestamp. A label-only correction
  would instead risk suppressing canonical cancellation and losing cancelledAt.
  Production existence of this native history action remains UNKNOWN.
- `src/pages/OrderDetailPage.tsx`: only in `shopify_order_cancelled` or
  `shopify_order_cancelled_conflict`, exclude the exact normalized literal native
  cancellation entry from the Activity input used by both title suppression and
  native event composition. Matching uses existing trim/lowercase normalization,
  not substring inference. Canonical evidence therefore remains independent of the
  native entry at both suppression/grouping stages. Persisted history is untouched.
- Canonical labels, cancelledAt, cancellation-conflict review messaging and existing
  missing-canonical-date assignment fallback remain unchanged. The fallback is not
  reclassified as authoritative cancellation time. Admin-only native data is not
  exposed to Vendor. Similar unknown labels and ordinary Order created/received
  mapping retain existing behavior; no global label/dedup/ordering change.
- Native-only cancellation presentation is deliberately unchanged, including its
  existing misleading Admin creation label. It lacks verified cancellation-time
  semantics and a separate approved display contract. That limitation requires a
  future owner decision; this change does not claim to resolve it.
- `src/pages/OrderDetailPage.test.tsx`: 35 new mocked cases cover normal/conflict,
  Admin/Vendor, no collision, identical/same-day/different-day native times,
  missing/invalid native time, legacy canonical fallback, native-only preservation,
  ordinary creation/received labels, exact-match scope, scoped order access and no
  mutation calls. Canonical rows retain their reason and timestamp presentation.
- Original source test-first execution: `npm run test --
  src/pages/OrderDetailPage.test.tsx -t 'P04-U4-D1 canonical-present cancellation Activity'
  --reporter=json --outputFile=/private/tmp/sporgym-p04-u4-d1-red.json`:
  **23 PASS / 12 FAIL**; 478 existing tests were outside the selected filter.
  All failures were extra misleading Admin Order created rows in collision cases.
- Corrected source: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx src/lib/orderOperationalStory.test.ts --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u4-d1-tests.json`:
  **659 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 513, Orders 134, story 12).
  All 35 D1 tests and existing U3/U4-A1/U4-B1/G3, terminal and isolation regressions pass.
- `npm run build` (TypeScript/Vite) and `git diff --check` passed; existing bundle
  size warning remains. Changed files: the component, its test file and this entry.
  Draft PR/CI status is reported separately; local PASS is not GitHub CI PASS.
- No backend, mapper/DTO, provider, Finance, database, Shopify, permission or Orders
  panel change. No live operations, database tests or browser smoke ran. General
  grouping/identity work, native-only cancellation and U4-C1 remain outside scope.
  No U4 closure, panel-removal readiness, merge or deployment is claimed.


## P04-U4-C1 — Native assignment Activity source identity (2026-11-24)

Baseline: `41ace90cd9773e3721be2fd9d37f5927ab6017c4` (`origin/main`, PR #84 merged).
Branch: `codex/p04-u4-c1-native-activity-identity`. Scope: U4-C1 only.

- Backend already returns persisted allocation-assignment history IDs. Frontend
  mapAssignmentHistory previously dropped them, and native timeline mapping retained
  only label/time. Different source records could therefore collapse by title/status/day.
  Fixtures demonstrate this limitation; production occurrence remains UNKNOWN.
- `src/lib/api/contracts.ts`: optional AssignmentHistoryEntry.id and optional
  OrderDetail.timeline.assignmentHistoryId retain compatibility with legacy/mock data.
- `src/services/real/orders.ts`: retain the exact nonblank string DTO history.id,
  then pass it into timeline.assignmentHistoryId. Missing, null, blank or nonstring
  input does not create a source identity. Whitespace is checked, not stripped from
  a retained ID. Backend/DB/query contracts are unchanged.
- `src/pages/OrderDetailPage.tsx`: native Activity carries this source ID separately
  from its namespaced React presentation ID. Only native Tracking synced and Shipment
  created rows use identity-aware grouping. Distinct source IDs in the same existing
  bucket survive; repeated identical source-ID/bucket presentations remain one row.
  The original bucket is still marked seen, preserving suppression of later derived
  and legacy rows. Other labels, missing/invalid-ID grouping, canonical suppression,
  sorting, Return identity, G3 equivalence and D1 cancellation boundaries are unchanged.
- IDs are not shown as UI text. Existing raw-provider/audience filters remain active.
  The two eligible normalized native headings already have Vendor-visible rules;
  no fabricated same-heading hidden/visible role distinction is introduced. A
  hidden-first fixture verifies Admin-only shipment history and raw-provider entries
  do not gain Vendor visibility while distinct eligible tracking records survive.
- Tests: 48 new mocked Order Detail cases and 7 real-frontend-mapper cases. Cover
  tracking/shipment, Admin/Vendor, identical/same-day/different-day/invalid timestamps,
  repeated/missing/blank/nonstring IDs, input reversal, derived-row equivalence,
  scope/hidden-first/raw restrictions, creation/refund boundaries and no mutations.
  Existing `orders.finance-summary.test.ts` is extended because it already supplies
  a real getOrder DTO fixture; no financial semantics or calculations change.
- Finalized tests on original source: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/services/real/orders.finance-summary.test.ts -t 'P04-U4-C1' --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u4-c1-red-final.json`:
  **31 PASS / 24 FAIL**, 515 existing tests outside the selected filter. Failures:
  2 lost-ID mapper cases and 22 native-row preservation cases. An earlier authoring
  run also had 2 creation-count expectations that omitted the separate-day order
  snapshot row; corrected before this baseline proof.
- Corrected source validation: OrderDetailPage, OrdersPage, orderOperationalStory,
  real orders finance-summary/auth/economic-transfer/shipments test files:
  **725 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (561 + 134 + 12 + 9 + 2 + 6 + 1).
  Includes all 55 new C1 cases and existing U3/U4-A1/U4-B1/U4-D1/G3 regressions.
  JSON report: `/private/tmp/sporgym-p04-u4-c1-tests.json`.
- `npm run build` (TypeScript/Vite) and `git diff --check` passed; existing bundle
  size warning remains. Changed files: contracts, real orders mapper, Order Detail,
  its tests, existing real orders finance-summary tests and this entry.
- No database, provider/Shopify operation, browser smoke or production verification.
  No backend writers, operational rules, provider fingerprints or inactive Navlungo/
  TryOto behavior changed. C1 cannot restore history absent from current data sources.
  General grouping, provider-event identity, native-only cancellation and U4-C2
  remain outside scope. Draft PR/CI is reported separately; no U4 closure, panel
  removal, merge or deployment is claimed.


## P04-U4-E1 — Audience-first Order Detail Activity grouping (2026-11-24)

Baseline: `1da22c8a165c327d902aa0581bf51b18fc78657e` (`origin/main`, PR #85 merged).
Branch: `codex/p04-u4-e1-activity-audience-safety`. Scope: U4-E1 only.

- Reproduced through existing Order Detail native mapping: an Admin-only native
  heading can normalize to Order created and win its bucket before a Vendor-visible
  Order received/derived creation row; renderer then hides the winner for Vendor.
  Fixtures use literal historical Shopify order cancelled without canonical
  cancellation and conditional Order audit note history. The frontend source path
  accepts these existing-contract inputs; a current writer/production occurrence
  for these historical actions is not established. No production incident claimed.
- `src/pages/OrderDetailPage.tsx`: pass the existing OperationalAudience into local
  grouping; skip visibility=admin for non-Admin audience before any representative
  or identity bucket is recorded. This is the existing filterOperationalEvents
  visibility contract applied locally, not a new permission. Admin skips nothing
  and retains original source-order grouping precedence.
- Shared filterOperationalEvents also sorts, so it is not moved upstream. Existing
  grouping among eligible events, later page/renderer sorting, raw-provider filters,
  timestamps, labels, IDs, descriptions, links and statuses remain unchanged.
  existingTimelineTitles/canonical suppression is untouched. U3/A1/B1/D1/C1/G3
  boundaries remain intact; shared timeline utilities/components are unchanged.
- `src/pages/OrderDetailPage.test.tsx`: 26 new mocked cases cover hidden-first and
  visible-first, same/different UTC day, missing/invalid dates, Admin precedence
  with a later-time first row, visible-only/hidden-only duplicate grouping, native
  tracking/shipment IDs and same-ID repetition, distinct Return links, scope/no
  mutations and refund/cancel/conflict/Vendor-blocked canonical preservation.
- Original production-source test-first execution:
  `npm run test -- src/pages/OrderDetailPage.test.tsx -t 'P04-U4-E1 audience-first Activity grouping'
  --reporter=json --outputFile=/private/tmp/sporgym-p04-u4-e1-red.json`:
  **19 PASS / 7 FAIL**; 561 existing cases outside selected filter. All failures
  involved missing eligible Vendor creation evidence (one unknown-time case lost
  its undated visible row while the dated order snapshot still remained).
- Corrected source: `npm run test -- src/pages/OrderDetailPage.test.tsx
  src/pages/OrdersPage.test.tsx src/lib/orderOperationalStory.test.ts --reporter=json
  --outputFile=/private/tmp/sporgym-p04-u4-e1-tests.json`:
  **733 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (Detail 587, Orders 134, story 12).
  Includes all 26 E1 cases and existing U3/U4-A1/U4-B1/U4-D1/U4-C1/G3 regressions.
- `npm run build` (TypeScript/Vite) and `git diff --check` passed; existing bundle
  size warning remains. Only Order Detail component/tests and this entry changed.
  Mapper contracts are unaffected, so mapper suites were not repeated. Draft PR/CI
  status is reported separately; local PASS is not GitHub CI PASS.
- Frontend mocks only; no browser, database, live provider/Shopify or production
  operation. Navlungo/TryOto remain inactive and excluded. Separate canonical title
  suppression, native-only cancellation labels, uncertain provider identity and
  broader grouping issues remain outside scope. No U4 closure, panel-removal
  readiness, merge or deployment is claimed.

## P04-U4-F3 — Distinct Admin return history Activity (2026-11-24)

Baseline: `53382b6b73741264dc9f6b16f7caff28668e1e82` (`origin/main`, PR #86 merged).
Branch: `codex/p04-u4-f3-admin-return-history-identity`. Scope: U4-F3 only.

- The active Admin return-to-Vendor transaction writes an `admin_returned_to_vendor`
  allocation assignment-history record with its own persisted ID. Existing C1
  mapping carries that ID to Order Detail native Activity. The heading `Admin
  returned to vendor` contains `return`, so the general title/status/UTC-day
  grouping could collapse distinct records from the same day. Production occurrence
  remains UNKNOWN.
- Test first on original source: 12 focused mocked cases, **8 PASS / 4 FAIL / 587
  FILTERED (reported as skipped) / 0 PENDING**. Distinct persisted IDs with identical timestamps, different
  times on one UTC day, invalid timestamps and reversed source order each lost a
  row. This proves the component behavior for existing-contract inputs, not a
  production incident.
- `src/pages/OrderDetailPage.tsx`: extend only the existing C1 native-history ID
  grouping eligibility to the exact normalized `admin returned to vendor`
  heading. Different IDs survive; repeated same ID in the same existing bucket
  is suppressed. Blank/missing/invalid IDs retain legacy grouping; the original
  bucket remains recorded for later derived/legacy entries. Each surviving row
  retains its source timestamp and existing sort. No identity appears as UI text.
- Existing Admin-only visibility and E1 audience-first filtering remain. Vendor
  access, allocation scope and backend authorization/writer are unchanged. B1
  linked Returns, C1 Tracking synced/Shipment created, D1 cancellation, A1 refund,
  U3 dates and G3 completion remain covered by existing regressions.
- Changed files: `src/pages/OrderDetailPage.tsx`,
  `src/pages/OrderDetailPage.test.tsx`, this progress document. Focused corrected
  tests: **12 PASS / 0 FAIL / 587 FILTERED (reported as skipped) / 0 PENDING**. Combined Order Detail, Orders,
  operational story and relevant mapper suites: **754 PASS / 0 FAIL / 0 SKIP /
  0 PENDING**. `npm run build` and `git diff --check` passed; existing bundle-size
  warning remains. Frontend mocks only; no database, browser or live provider call.
- F1/F2/F4/F5 remain separate. Inactive Navlungo/TryOto integrations are excluded.
  U4 is not formally closed; no panel removal, merge or deployment is claimed.

## P04-U4-F4 — Delivery observation and tracking Activity time (2026-11-25)

Baseline: `80e451d02a1ce482fa82913449969b113abc970f` (`origin/main`, PR #89 merged). Its post-merge CI run `45582248875` passed `build-and-test` and `postgres-18-finance`. Owner approved the bounded combined A+B timestamp presentation.

- `AllocationDeliveredObservation.firstObservedDeliveredAt` is a database-recorded first verified delivery observation for one allocation, not the physical delivery time. Existing Kargonomi/Sopyo writers and Finance settlement clocks are unchanged. The Order Detail query now selects only this additional timestamp, checks allocation and outbound-source identity, and returns ISO time or `null`. It does not expose provider references or raw responses.
- The existing Order Detail DTO, real-order mapper and frontend contract carry the optional observation time. The `Delivered` Activity row keeps its current status gate and shows the observation date and time with “First delivery observed by SPORGYM”. Without a valid observation it shows `—` and an unavailable-time explanation. Provider response, fulfillment, shipment-update and order dates are no longer presented as delivery times.
- The derived `Tracking synced` row retains its tracking description, number and link, but shows `—` and notes that the event time is unverified. Persisted native tracking-history timestamps and IDs remain intact. Grouping is performed using the previous inputs; only the two approved derived rows are adjusted afterward. Unknown-time derived rows sort after timed rows rather than borrowing order creation time. Shared timeline and global grouping rules are unchanged.
- Test-first reproduction on original source: **0 PASS / 5 FAIL / 624 filtered** across the backend DTO and four role-based G3 expectations. Focused corrected run: **61 PASS / 0 FAIL / 592 filtered**. Combined Order Detail, Orders, operational-story, Order Detail API, route/isolation and real mapper suites: **863 PASS / 0 FAIL / 0 SKIP / 0 PENDING**. Two additional same-day/URL-only assertions were added afterward; the final focused G3 run passed **45 / 0 FAIL / 586 filtered / 0 PENDING**. Frontend build, backend build, backend typecheck and `git diff --check` passed after generating an isolated Prisma client for this worktree. No production database, Shopify or provider call was made.
- `Shipment created` retains heterogeneous timestamp provenance and was not changed. Production observation-data availability is **UNKNOWN**. U4-F5 remains open; U4 is not closed.

## P04-U4-F2 — Vendor blocked current state and history separation (2026-11-25)

Baseline: `b0c646c07a407d2006536538d9174a9679d8246f` (`origin/main`, PR #88 merged).
Approved scope: Option A for the verified `vendor_blocked` interaction only.
Branch: `codex/p04-u4-f2-vendor-block-state-history`.

- Current allocation status drives the `vendor_blocked_awaiting_admin_resolution`
  story. The active Vendor rejection writer also creates a distinct persisted
  `vendor_blocked` assignment-history record with ID and `createdAt`; the existing
  DTO/mapper carries both into Order Detail. A native `Vendor Blocked` display
  title previously suppressed the canonical current-state Activity entry before
  audience filtering, even for a Vendor who could not see the Admin-only history.
  Repeated presentation of one native history ID was not deduplicated.
- Test-first baseline: **1 PASS / 2 FAIL / 610 filtered / 0 PENDING** across three
  focused tests. Admin current-state row was absent and a repeated persisted ID
  appeared twice; the Vendor control case passed.
- `src/pages/OrderDetailPage.tsx` preserves the canonical blocked-state entry
  despite native title equality. Admin now sees `Current state: Vendor blocked`;
  Vendor retains `Order blocked from shipment`. The description identifies the
  current state and qualifies any date as the latest block-history record time,
  not an independently measured state transition. With no valid history time,
  the Activity date remains `—`; unrelated date fallbacks were not introduced.
- A native block row is called `Vendor block history entry` only when its existing
  source ID, exact `vendor_blocked` action, identical `createdAt` and valid time
  match one persisted history record. It is Admin-only and its time is explicitly
  history-record time. Different IDs survive; repeated same-ID presentations in
  the same bucket are deduplicated. Missing/unverified source evidence preserves
  its previous native presentation. No ID appears in visible copy.
- New focused F2 cases cover one/multiple blocks, same/different UTC days, reversed
  source order, block–Admin return–block, resolved historical-only state, absent
  history, missing/invalid time or identity, Admin/Vendor visibility, reason and
  mutation boundaries. Final focused run: **12 PASS / 0 FAIL / 610 filtered / 0
  PENDING**. Existing Order Detail, Orders, operational story and relevant mapper
  combined run after source correction: **775 PASS / 0 FAIL / 0 SKIP / 0 PENDING**;
  two further F2 cases were added after that run and passed in the focused run.
- Only the Order Detail component, its tests and this progress entry changed.
  Backend writers, permissions, operational-state calculation, F4/F5, Finance,
  Shopify and provider integrations remain unchanged. No live/browser/database
  operation ran. Navlungo/TryOto remain inactive. U4 is not closed; no panel
  removal, merge or deployment is claimed.

## P04-U4-F1 — Native-only cancellation history provenance (2026-11-24)

Baseline: `901b66697210d59588d9165276c35200d94cd9f2` (`origin/main`, PR #87 merged).
Branch: `codex/p04-u4-f1-native-cancellation-provenance`. Scope: U4-F1 only.

- The persisted `AllocationAssignmentHistory` record has its own ID, action and
  `createdAt`; the Order Detail DTO and frontend mapper carry these into
  `assignmentHistory` and `timeline`. No current writer for the literal
  `Shopify order cancelled` action was established. Production occurrence is
  **UNKNOWN**. The current frontend accepts that historical native label.
- Reproduction on original source: **0 PASS / 1 FAIL / 599 filtered (reported as
  skipped) / 0 PENDING**. Without a canonical cancellation story, an exact native
  label appeared as `Order created`, not a cancellation-related history row.
- `src/pages/OrderDetailPage.tsx` now maps only the exact normalized native
  `Shopify order cancelled` label to `Cancellation history entry`. Its description
  distinguishes the history record time from the unverified actual Shopify
  cancellation time. A displayed history time requires exactly one matching
  persisted history ID, exact normalized action, identical `createdAt` and a valid
  date. Otherwise the Activity date is `—`; no order, Finance or current-time
  fallback is used. The internal ID is not rendered.
- This exact heading is included in the local existing native-ID grouping rule:
  distinct verified IDs remain distinct, repeated same-ID presentations in a
  bucket are grouped, and missing IDs retain same-day legacy grouping. General
  grouping keys and other labels remain unchanged. Native history stays Admin-only;
  existing E1 audience-first filtering and Vendor isolation remain. D1 still removes
  the exact native literal when canonical cancellation or conflict is present.
- Frontend-only changed files: `src/pages/OrderDetailPage.tsx`,
  `src/pages/OrderDetailPage.test.tsx`, this progress document. Combined Order
  Detail, Orders and operational-story regression run: **755 PASS / 0 FAIL / 0
  SKIP / 0 PENDING**. `npm run build` passed with the existing bundle-size warning;
  one additional nonmatching-label test was then added and the focused F1 run
  recorded **11 PASS / 0 FAIL / 599 filtered / 0 PENDING**. `git diff --check`
  passed. Mapper contracts were not changed, so mapper suites
  were not rerun. No browser, database or live provider/Shopify operation.
- F2/F4/F5 remain separate. Inactive Navlungo/TryOto integrations are excluded.
  U4 is not formally closed; no panel removal, merge or deployment is claimed.

## P04-U4 — Formal closure preparation (2026-11-25)

Baseline: `3594858e60e206327bd87b9edf9a6bcf6d47d91e` (`origin/main`). PR #90 is merged at this SHA. Its [post-merge CI](https://github.com/onurdpl/1vendor-dashboard/actions/runs/45606505026) passed `build-and-test` and `postgres-18-finance`. U3 and U4-A1/B1/C1/D1/E1/F1/F2/F3/F4 are merged through PRs #81–#90; the historical implementation and test evidence above remains unchanged.

The owner approved documentation-only formal U4 closure without further code changes. The existing `Shipment created` title and date are **accepted as a documented limitation**: `shipmentCreatedAt` can originate from Shopify fulfillment creation, local shipment processing, or Vendor integration `shippedAt`; it does not universally verify physical carrier handover. No title, timestamp, mapping, Activity behavior, Shopify/provider path, or Finance clock was changed.

U4-F5 is **audit-only** with classification `P04_U4_F5_AUDIT_NO_CHANGE_RECOMMENDED`. No active writer was found for the six secondary canonical titles reviewed. Historical assignment-history action collisions are conditionally possible, but production counts are **UNKNOWN**; no database query ran and no production incident is claimed. The optional aggregate check is not required for the approved closure path. First delivery observation availability and production deployment/execution of this main SHA also remain **UNKNOWN**. CI PASS is not production verification.

The canonical [P04-U4 closure record](P04_U4_CLOSURE.md) lists each merged PR and CI run, Admin/Vendor and Activity identity protections, timestamp provenance, accepted limitations, unknowns, and the owner decision. Its `P04_U4_CLOSED_WITH_DOCUMENTED_LIMITATIONS_AND_DEFERRALS` classification is **proposed** until the documentation-only Draft PR is reviewed and merged into `main`. U4 is not yet repository-recorded as closed. This does not authorize full P04 closure, Orders panel removal, deployment, or other implementation.

## P04-U1-B1 — Shipment action authorization correction (2026-11-26)

Baseline: `7dc28e67afc828ae9cc6062e773bb6815d21926f` (`origin/main`, PR #91 merged). Post-merge CI run `45710586047` passed `build-and-test` and `postgres-18-finance`. This change is limited to U1-B1; U1 and P04 remain open.

The owner approved Admin and Vendor shipment creation and ordinary failed-shipment retry within existing operational constraints, with Support and Finance denied. The Orders panel previously showed Smart Label create/retry to Support and Finance. The two backend routes authenticated and resolved Vendor context, then checked Vendor restrictions, but did not check the Admin/Vendor role. A test using the actual authentication and Vendor-context middleware reproduced four failures on the original source: Support and Finance each received HTTP 200 for create and retry where 403 was required (8 other cases passed). This demonstrates route reachability with mocked shipment services, not a production mutation; production occurrence is **UNKNOWN**.

A narrow Admin/Vendor role prehandler now protects `POST /shipments/create` and `POST /shipments/:id/retry` before their shipment services execute. The existing authentication, Vendor-context, ownership, restricted-Vendor and operational-state checks remain in place. The Orders Smart Label control now exposes create/retry only to Admin and Vendor; a handler check also prevents forbidden mutation calls. Support and Finance retain existing read-only shipment information and opening of an already available label. Order Detail, provider operations, Shopify synchronization, Finance and allocation behavior were not changed. Existing Admin Vendor-context selection still follows its prior linked-Vendor rule; no new membership check was added.

Changed files: `backend/src/modules/shipping/shipping-execution.routes.ts`, `src/pages/OrdersPage.tsx`, `src/pages/OrdersPage.test.tsx`, `src/p04-u1-b1-shipment-authorization.test.ts`, `src/shipping-execution-foundation.test.ts`, and this progress document. Final focused authorization tests: 12 PASS, 0 FAIL, 0 SKIP. Orders plus Order Detail: 771 PASS, 0 FAIL, 0 SKIP. Shipment foundation: 59 PASS, 0 FAIL, 0 SKIP. Frontend build, backend build, backend typecheck and `git diff --check` passed after generating Prisma client in the isolated worktree only. No live shipment, database, Shopify or provider mutation was performed. B2 delayed-response label opening, B3 pending-reassignment eligibility and U5–U10 remain outside this change.

## P04-U1-B2 — Asynchronous Orders label context correction (2026-11-26)

Baseline: `f3b36b4e24b497d7c9be1c422e47cb28221fd865` (`origin/main`, PR #92 merged). Its post-merge CI run `45842957129` passed `build-and-test` and `postgres-18-finance`. The existing P02 owner decision permits automatic opening only while the same Vendor and allocation remain continuously open; navigation or unmount invalidates the old action, including A→B→A.

The Orders create/retry handlers formerly checked the selection key only before writing feedback, after opening the returned label. Two corrected existing create tests failed against that original source because the old label opened after allocation or Vendor change. A deferred retry test also failed against the original source (2 selected retry cases failed, 162 filtered). These are mocked component reproductions; production occurrence is **UNKNOWN**.

The Orders page now records a selection generation on committed context changes and tracks component mount lifetime. Each create/retry action captures its original generation and context key. Completion opens the label and updates feedback only while that same uninterrupted context remains mounted. The explicit detail refetch is likewise guarded; the existing mutation and cache invalidation still finish. A focused test found no extra fetch of the newly selected allocation after the stale completion. The shared pending control stays disabled when another allocation is selected during a request; this behavior was observed but not redesigned. Out-of-order user actions are constrained by that shared pending control, while stale completions remain guarded individually. The existing-label manual action, B1 Admin/Vendor mutation boundary, restricted-Vendor rules, backend calls, Shopify and provider behavior are unchanged.

Changed files: `src/pages/OrdersPage.tsx`, `src/pages/OrdersPage.test.tsx`, this progress document. Focused B2 tests: **26 PASS / 0 FAIL / 140 filtered**. Complete Orders: **166 PASS / 0 FAIL / 0 SKIP**; Order Detail: **631 PASS / 0 FAIL / 0 SKIP**; B1 authorization: **12 PASS / 0 FAIL / 0 SKIP**. Frontend `npm run build` and `git diff --check` passed. No browser, database, live shipment, Shopify or provider operation was run.

A separate label-opening exception presentation defect remains unresolved: a thrown browser opening error in the Orders create/retry path can be reported as shipment creation failure; the manual existing-label path lacks equivalent exception handling. B3 pending reassignment, U9 missing Detail evidence, the rest of U1, and P04 closure remain outside this change.

## P04-U1-B3 — Shipment mutation eligibility alignment (2026-11-26)

Baseline: `05da3c0d20b24a58f6b0d22b95c8cc5fae57a4ab` (`origin/main`, PR #93 merged). Its post-merge CI run `45891740658` passed `build-and-test` and `postgres-18-finance` at this exact SHA. B3 is limited to the existing backend requirement that provider create and ordinary failed retry use an `ACTIVE` allocation; broader U5 guidance remains separate.

- Test-first source reproduction: six focused cases failed on the unchanged implementation because the pending-reassignment Smart Label buttons remained enabled for Admin and Vendor create/retry in Orders and for Admin create/retry in Order Detail. This is mocked frontend evidence, not a production incident. Existing Orders tests for successful create/retry also revealed four fixtures with a `fulfilled` allocation; those fixtures were corrected to `active` without relaxing their behavioral assertions.
- `src/pages/OrdersPage.tsx`: the Smart Label control is disabled for create/retry when the selected allocation is not `active`, and the handler independently refuses those mutations. The existing-label branch runs first and remains read-only. Existing role, restricted-Vendor, shipment-state, pending-operation and B2 uninterrupted-context checks remain in place.
- `src/pages/OrderDetailPage.tsx`: the Admin Smart Label control is disabled for create/retry outside `active`; both mutation handlers independently check allocation status. Existing-label opening remains available under the prior page visibility rules. The existing Vendor action predicate, ownership and context checks are unchanged.
- Changed files: `src/pages/OrdersPage.tsx`, `src/pages/OrderDetailPage.tsx`, both corresponding page tests, and this document. Focused B3: **9 PASS / 0 FAIL / 797 filtered**. Complete Orders: **172 PASS / 0 FAIL / 0 SKIP**. Complete Order Detail: **634 PASS / 0 FAIL / 0 SKIP**. B1 authorization: **12 PASS / 0 FAIL / 0 SKIP**. Focused B2 context: **29 PASS / 0 FAIL / 141 filtered**. Frontend build passed. No live shipment, Shopify, provider or database operation was performed.
- Production occurrence of `PENDING_REASSIGNMENT` is **UNKNOWN**. Manual browser smoke remains **UNVERIFIED**. The separate B2 label-opening exception defect, U9, broader U5 work and Orders panel removal remain outside B3. This is a locally validated implementation pending Draft PR and required GitHub CI; B3 is not formally complete or merged.

## P04-U5 — Pending reassignment guidance (2026-11-27)

Baseline: `32661b1bdf83f23eff100047776503a1afa9d26c` (`origin/main`, PR #94 merged). Its post-merge CI run `45900838238` passed `build-and-test` and `postgres-18-finance` for this exact SHA. The original U5 acceptance question concerned pending-reassignment guidance and available actions; B3 had already aligned shipment create and ordinary retry with the existing `ACTIVE` requirement.

The source-level mismatch was that Admin Order Detail displayed `Pending Reassignment` alongside `Next operational action: Continue fulfillment`, although shipment create/retry was unavailable. A test using the existing pending-reassignment fixture failed on unchanged production source: **0 PASS / 1 FAIL / 634 filtered**; the rendered current-state section contained `Continue fulfillment` and lacked `Review allocation`. The owner approved the existing `Review allocation` wording for Admin only.

`src/pages/OrderDetailPage.tsx` now selects `Review allocation` only for Admin and `pending_reassignment` in the existing current-state action field. It does not change the shared operational story, Vendor presentation, allocation status, reassignment rules, shipment eligibility, label opening, authorization, backend, Shopify or provider behavior. `src/pages/OrderDetailPage.test.tsx` adds Admin and Vendor checks. Changed files: those two files and this document.

Focused U5 tests: **2 PASS / 0 FAIL / 634 filtered**. Complete Order Detail and Orders suites together: **808 PASS / 0 FAIL / 0 SKIP**; these include existing B2 and B3 cases. B1 authorization: **12 PASS / 0 FAIL / 0 SKIP**. The first combined call could not import B1's backend dependency from the isolated worktree; linking the existing local backend dependencies allowed the B1-only rerun to pass. Frontend build and `git diff --check` passed. No browser, database, live shipment, Shopify or provider operation was run.

Production occurrence of `PENDING_REASSIGNMENT` remains **UNKNOWN**. This bounded guidance correction does not establish acceptance of every original U5 scenario or close P04. The separate label-opening exception issue and Orders panel removal remain outside this change. Draft PR and GitHub CI are pending at the time of this entry.


## P04 U6 — Frozen Vendor Integration outbound restriction (2026-11-27)

Baseline: `1938917352cb4c853efa306750a6816208c3c868` (PR #95 merged). Baseline CI `45986191954` completed successfully on that exact SHA. Branch: `codex/p04-u6-outbound-provider-enforcement`.

The owner explicitly approved prohibiting **new outbound Kargonomi creation** for frozen VENDOR_INTEGRATION allocations with a selected integration provider. The rule uses only persisted allocation snapshot fields and does not compare against SOPYO. The current enum supports only SOPYO; no fake enum/provider was introduced. Previous operation-time compatibility remains documented historically in FIN_BUG_003_VENDOR_OUTBOUND_CONFIG_SPEC.md; the new bounded decision is appended separately.

Backend preview/create rejects this operation before destination/provider creation, and the new execution claim rechecks frozen selection under the existing order lock after existing-execution reuse. No prohibited claim is persisted. Existing retry preview calls explicitly retain prior behavior; refresh and return services are unchanged. Existing labels, tracking links and historical executions remain available under existing authorization. Unknown/null snapshots and KARGONOMI allocations keep their previous eligibility. Frontend list/detail DTOs carry the two existing snapshot fields without inference. Both Admin/Vendor Orders and Order Detail disable/guard new creation and explain Vendor Integration outbound selection without claiming a physical shipment exists. The affected Orders guidance reuses existing “Review shipment state” wording; unrelated guidance is unchanged.

Test-first: the initial original-source run produced 7 failures / 867 filtered. Six verified the missing backend preview/create or four UI restrictions; the locked-claim fixture initially hit an invalid destination before the intended check. After correcting that fixture with the existing valid allocation helper, the original backend source independently failed the locked-claim test (0 pass / 1 fail / 65 filtered). Implemented focused run: 11 pass / 0 fail / 867 filtered. Additional compatibility/mapping/read tests were then added.

Validation: combined mocked regression run initially recorded 1015 pass / 1 fail / 18 skipped; the failure was the new label-read fixture, corrected to use an active allocation with an existing label and an authorized Admin. Corrected label/read-provider-refresh run: 2 pass / 0 fail / 637 filtered. Final full Order Detail plus list/API mapper/operational-story suites: **674 pass / 0 fail / 0 skip**. Final full shipping execution suite: **69 pass / 0 fail / 0 skip**, including direct Admin/Vendor route overrides, no claim/provider call, locked revalidation, KARGONOMI/unresolved compatibility, existing execution reuse and ordinary failed retry. The other suites in the combined run (full Orders, snapshot API, B1 authorization, guidance, Kargonomi adapter/return preview and return lifecycle) passed. These are mocked/component tests, not production or browser evidence.

Three PostgreSQL suites (Vendor outbound configuration, allocation snapshots, Sopyo provider guard) had **18 skipped / NOT RUN** because no isolated TEST_DATABASE_URL was supplied. No local or production database connection was initiated. Existing mandatory CI remains the database acceptance gate. No browser or live Shopify/provider operation was run.

Frontend TypeScript/Vite build passed; backend build and typecheck passed after generating the baseline Prisma client in an isolated copy of backend dependencies. The first backend attempts exposed a stale shared generated client; the original checkout/client was not regenerated or changed. git diff --check passed. No schema/migration, integration/provider payload, finance, cancellation, return-shipping, legacy-client or retry/recovery policy change is included.

Changed files: backend orders service/types; backend shipping execution service; frontend API contracts and real-order mapper; orderOperationalStory presentation helper and test; Orders and Order Detail pages/tests; snapshot API, list mapping, real-order authorization/mapping and shipping-execution tests; this progress record and the outbound specification. Draft PR/CI evidence will be reported on delivery; U6 is not completed.

## P04 U6 I01 — Vendor-scoped Orders cache invalidation (2026-11-28)

Baseline: `e4141491386449835e5133d687f03d6c029db942` (PR #96 merged). Post-merge CI run `46000533992` passed both required jobs for that exact SHA. Isolated branch: `codex/p04-u6-i01-orders-cache-invalidation`.

T02 root cause: `queryKeys.orders.list(vendorId)` builds a complete default list key, including workflow/default-limit/offset/search/filter values. It does not match the active paginated Orders key containing limit 101. The existing mutation hook uses TanStack Query's normal prefix matching. Three test-first Orders regressions failed against original production code because an active Vendor A page did not refetch (observed 0 query-function calls instead of the expected 1); 174 other tests were filtered, not executed.

Correction: add explicit `queryKeys.orders.listPrefix(vendorId)` returning `['orders', 'list', vendorId]`, keeping the complete list builder and fetch keys unchanged. Orders and Order Detail use page-local mutation wrappers that retain the initiating Vendor/allocation before awaiting the operation, then invalidate that Vendor's list prefix and exact initiating Detail. Existing imperative Detail list invalidation also uses the prefix. This retains the original configured mutation QueryClient and leaves the global `useMutationAction` implementation unchanged. Pending mutation state, B1/B2/B3, selected panel, navigation, shipment payloads/eligibility, existing label opening and unrelated consumers remain unchanged. An intermediate mutation-key approach was discarded when existing pending/B2 assertions failed; existing assertions were not weakened.

Real QueryClient coverage uses the actual page mutation paths, cached default/paginated/search/filter/workflow variants, Vendor B and unrelated entries, and an active QueryObserver with a controlled deferred refetch. It verifies completed active refetch, inactive invalidation without eager fetching, exact Detail refresh, late Vendor/allocation changes, B2 no-stale-opening behavior and unchanged unrelated-mutation invalidation semantics. Tests use the same QueryClient for page queries and the existing mutation hook. No new test file was necessary.

Final local validation: `npm run test -- src/pages/OrdersPage.test.tsx src/pages/OrderDetailPage.test.tsx src/lib/api/queryKeys.test.ts src/hooks/useQueryResource.test.tsx` (with JSON reporter): **829 PASS / 0 FAIL / 0 SKIP**: Orders 178, Order Detail 641, query keys 4, query lifecycle 6. This includes six new real-cache page regressions and one new prefix-key assertion. The final focused run (`-t 'I01 real|B2 delayed'`) passed **32 / 0 failed / 787 filtered**: six real-cache cases and 26 B2 cases. `npm run build` passed (TypeScript build plus Vite); Vite reported a large-chunk warning. Existing negative-path tests emit expected safe query-error diagnostics. `git diff --check` passed. Browser verification: **BROWSER_NOT_RUN**; no safe existing application fixture session was established. No backend/database/provider/Shopify operation was executed.

Changed files: `src/lib/api/queryKeys.ts`, `src/lib/api/queryKeys.test.ts`, `src/pages/OrdersPage.tsx`, `src/pages/OrdersPage.test.tsx`, `src/pages/OrderDetailPage.tsx`, `src/pages/OrderDetailPage.test.tsx`, and this progress document. Dashboard, Vendor Inbox and Admin Shopify Order query construction, global hooks, backend, API contracts, schema/migrations and CI are unchanged. Original checkout and its 29 modified/untracked paths were preserved.

I01 addresses T02 only. Draft PR, exact-head `build-and-test` / `postgres-18-finance`, and merge acceptance remain pending at documentation time; I01/T02 are not finally closed. T01 and T03–T15 remain open. These scoped Vendor tests do not complete T08. No U6 closure or panel-removal readiness is claimed.

## P04 U6 I02 — Shipment result versus label-opening outcome (2026-11-28)

Baseline: `8bf2cf2e11194d0801991c4c68aaa26e411b826e` (PR #97 merged). Post-merge CI `46125839215` passed both required jobs on that SHA. Isolated branch: `codex/p04-u6-i02-label-outcome-separation`. I01/T02 is complete per the owner's current task; this section addresses T05 only.

Verified root cause: the shared direct-URL opener called `globalThis.open` outside an exception boundary. Orders could catch that browser exception as a shipment mutation error after a successful create/retry; manual opening could reject without typed feedback. In the PDF branch, an exception before the cleanup timer was scheduled leaked the created object URL. Test-first original-source run: **8 PASS / 5 FAIL / 178 filtered**. Failures covered typed direct-URL failure, PDF cleanup after opening failure, successful create and retry with throwing browser open, and manual historical opening. Existing Detail completed-shipment exception separation was already implemented and is preservation evidence, not a newly reproduced defect.

Minimal correction: the existing `ShipmentLabelOpenResult` now covers direct-URL browser exceptions. PDF opening schedules its existing 60-second object-URL revocation in `finally`, for both successful and failed opening, without premature successful-resource revocation. Supported URL/PDF formats and `noopener,noreferrer` remain unchanged. Orders presents an opening failure after a completed API request as a separate warning (`Shipment request completed. ...`), without changing the returned execution identity/status, mutation success or cache updates. Manual opening retains existing error feedback. No automatic create/retry/refresh is introduced. A null browser return retains the existing no-exception outcome; it is not evidence that a popup or PDF actually displayed.

Only production files `src/lib/shipmentLabelOpening.ts` and `src/pages/OrdersPage.tsx` changed. `OrderDetailPage.tsx` required no change. Added the necessary shared-opener test file (none existed), extended Orders tests and one Detail manual-open regression. Current panel, create/retry payloads, eligibility, authorization, historical label reads and existing Detail controls remain unchanged. I01 Vendor/allocation capture and query-key implementation are untouched. B2 interruptions still suppress automatic opening and unrelated feedback without cancelling the backend operation.

Final local validation: `npm run test -- src/lib/shipmentLabelOpening.test.ts src/pages/OrdersPage.test.tsx src/pages/OrderDetailPage.test.tsx src/lib/api/queryKeys.test.ts src/hooks/useQueryResource.test.tsx` (JSON reporter): **851 PASS / 0 FAIL / 0 SKIP** — opener 11, Orders 188, Detail 642, query keys 4, query lifecycle 6. The full run includes 22 I02 tests, six I01 cache scenarios and 26 B2 delayed-context cases. A prior focused run passed 53 tests / 0 failures / 786 filtered before the final two acceptance cases were added; those two passed in the final full run. Coverage proves successful execution data and cache refresh survive opening failure; actual failed/pending response status is not rewritten; no compensating create/retry/provider refresh; historical Try OTO/Navlungo/Hepsijet/Kargonomi manual reads; and delayed PDF cleanup. Existing backend-error and Detail pending/recovery tests also remain passing.

`npm run build` passed (TypeScript plus Vite); Vite emitted a large-chunk warning. Negative-path tests retain expected safe query-error diagnostics. `git diff --check` passed. **BROWSER_NOT_RUN**: no established safe SPORGYM mock browser session was available. No backend, database, Shopify or provider operation was executed.

Changed files: the two production files above, `src/lib/shipmentLabelOpening.test.ts`, `src/pages/OrdersPage.test.tsx`, `src/pages/OrderDetailPage.test.tsx`, and this document. Exact-head GitHub CI and merge acceptance remain pending at documentation time; I02/T05 is not finally closed. T01, T03/T04 and T06–T15 remain open. No next package, panel removal or U6 closure is authorized by this change.


## P04-U6-I03 — Retired provider frontend operations cleanup (2026-11-28)

Baseline: `dcb47d52352bc34f0dccca9d3aa6cd5374af1619` (`origin/main`, PR #98 merged).
Exact-baseline push CI [46144835698](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46144835698)
passed `build-and-test` and `postgres-18-finance`. Isolated branch:
`codex/p04-u6-i03-retired-frontend-cleanup`. Scope is the frontend portion of T13 only.
The earlier inventory reports were not recovered as standalone repository records;
operation boundaries in the owner-approved I03 instructions were checked against committed source.
Numeric D/R/E inventory identifiers are not source line numbers.

### Removed executable operations

- Order Detail: retired Try OTO status refresh and its 30/90/180-second scheduling,
  attempt/in-flight refs, timer cleanup, refresh-only refetch ref, return creation,
  return detail/link/AWB probes and Shopify return-label upload probe. Generic order
  refetch and active Kargonomi refresh remain.
- Order Detail: Navlungo status sync/cancel/update, recipient/post-note/barcode form,
  update confirmation, detached/unreachable return-pickup controls, full-sender retry
  toggle and local probe mutations/state. Stored failed-update diagnostics, sanitized
  request comparisons, lifecycle logs and return probe summaries remain readable.
- Return Detail: Navlungo status sync, pickup address completion/save, preview,
  carrier/path selection, live-create confirmation/operation, operation-only state
  and instructions. The legacy-named diagnostic predicate remains: it also renders
  current Kargonomi/generic snapshots. No new Return Detail label-open control.
- Shipping Configuration: Try OTO pickup/origin and Navlungo sender/recipient/carrier/
  barcode editable branches, draft fields, validators and payload constructors.
- Retired frontend wrappers/re-exports, real request methods and runtime real/mock
  methods were removed after consumer tracing, including dormant Navlungo probes.
  Backend compatibility endpoints and their retirement responses were not edited.

### Preservation and boundaries

Historical Try OTO/Navlungo/Hepsijet provider identities, snapshots, tracking, stored
label opening and financial evidence remain. D33/D34 stored return tracking/label
access remains; opening uses the existing shared utility without a provider request.
No distinct Hepsijet-specific executable frontend control was found. Shared create/
retry/customer correction remains; backend Hepsijet factory/default retirement is I04/I05.

Active Kargonomi create/retry/refresh, customer overrides, manual tracking/notification,
Shopify fulfillment tracking synchronization, diagnostics/copy controls, Kargonomi
return preview/create/refresh/Shopify sync and review actions remain. The shared
Shopify tracking predicate still accepts existing Try OTO evidence; no Shopify rule
was invented. Vendor Integration configuration/tokens/scopes, frozen outbound
restriction (PR #96), integration tracking and outbound/return separation are unchanged.

Unrelated saves of an existing configured retired provider omit the already-optional
`preferredProvider` update, retain cargo integration, provider metadata and the
selected warehouse's stored provider. The backend's existing update skips an omitted
provider; no backend change, nullable-provider contract or I05 default correction.
Current Kargonomi controls, independent outbound selection save and warehouse sync remain.

I01 scoped list invalidation and initiating context capture, I02 typed opening outcome/
finally cleanup and B2 delayed context protections remain. Orders production code,
query keys and label-opening utility are unchanged. Authorization predicates are unchanged;
Admin/Vendor/Support/Finance historical read coverage and existing mutation restrictions
are retained. No Orders panel removal, new row action or Smart Label decision redesign.

### Validation and obsolete-test reconciliation

Test-first original source: **1 PASS / 6 FAIL / 819 filtered / 0 PENDING**. Failures
cover Try OTO/Navlungo executable controls, retired return pickup controls within a
Kargonomi diagnostic context and retired-provider conversion on unrelated saves.
Historical Hepsijet read behavior already passed. This is synthetic frontend evidence,
not a production incident or real provider request.

Final combined frontend regression command:
`npm run test -- src/pages/OrdersPage.test.tsx src/pages/OrderDetailPage.test.tsx src/pages/ReturnDetailPage.test.tsx src/pages/VendorProfilePage.test.tsx src/lib/orderOperationalStory.test.ts src/hooks/useQueryResource.test.tsx src/lib/shipmentLabelOpening.test.ts src/lib/api/queryKeys.test.ts src/services/real/orders.shipments.test.ts src/services/real/orders.finance-summary.test.ts src/services/real/orders.auth.test.ts src/services/real/returns.test.ts src/services/runtime-services-auth.test.ts src/App.runtime.test.tsx src/runtime-api-proxy.test.ts src/config/runtime.test.ts src/lib/auth/permissions.test.ts`
(with JSON reporter): **1096 PASS / 0 FAIL / 0 SKIP / 0 PENDING**.
Orders 188; Detail 642; Return Detail 90; Vendor Profile 83; operational story 19;
query lifecycle 6; label opener 11; query keys 4; runtime/auth/API/config/mapper/permission
suites 53. Includes existing I01 real QueryClient, I02 and B2 cases, B1/B3 frontend
permissions/eligibility, all four read roles, stored return opening and fake-timer
checks across the retired refresh schedule. Backend authorization/database suites
were not run locally for this frontend-only change.

`npm run build` passed (TypeScript plus Vite; existing large-chunk warning).
`git diff --check` passed. Backend build/smoke/database/dry-run scripts were not
applicable or executed; no local/production database or live provider/Shopify operation.

Browser verification used the isolated loopback Vite mock app with external network
egress blocked. Existing `PLAYWRIGHT_BASE_URL=http://127.0.0.1:5189 npm run smoke:browser -- tests/e2e/operational-smoke.spec.ts`
passed **14 / 14**. A temporary external browser harness passed **10 / 10** targeted
presentations: Admin Kargonomi/Try OTO/Navlungo/Hepsijet stored labels, historical
Try OTO return label, current Kargonomi and historical Navlungo return diagnostics,
Shipping Configuration, Vendor Kargonomi read evidence and Support/Finance historical
Hepsijet read access. The historical return label is checked within the Try OTO case.
All ten are synthetic mock/provider-stubbed scenarios, not production or live provider
acceptance. Initial harness attempts used a refund fixture without request-source
classification, a collapsed diagnostics section, and an inapplicable real-mode
Smart Label expectation for a mock Vendor view. Correcting those test-only setup/
visibility assumptions yielded the ten passing scenarios without application changes.
The Vendor browser case uses existing read-only shipment eligibility; real-mode
active Vendor operations are covered by the component regressions. Retired timer
absence is proved by fake-clock component tests, not elapsed browser time.

Twenty obsolete operation/form tests were removed, each requiring an explicitly
retired control. They are listed below to make removal reviewable. Read-only
failed-update/status/return-probe diagnostics were instead converted to stored-data
fixtures, retaining their assertions; missing-ID/skipped-return tests now require no
probe controls. The former automatic-refresh test now asserts zero requests across
30/90/180-second advances. The active Kargonomi save test now explicitly uses a
Kargonomi fixture instead of expecting conversion of an unrelated Navlungo record.

- `requires confirmation before cancelling a Navlungo shipment` — removed because it requires retired shipment/return operation, scheduling or editing.
- `allows admins to confirm and update a Navlungo shipment` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admins request full Navlungo sender details for one failed retry` — removed because it requires retired shipment/return operation, scheduling or editing.
- `renders Try OTO status refresh action and updates created shipment evidence` — removed because it requires retired shipment/return operation, scheduling or editing.
- `limits automatic Try OTO refresh attempts` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admins probe Shopify return label upload from return shipment details` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admins sync Shopify return tracking when Try OTO return label URL is missing` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admins probe Try OTO return details and shows safe diagnostics` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admins probe Try OTO return link and shows safe diagnostics` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admins probe Try OTO return AWB print and persist the return label URL` — removed because it requires retired shipment/return operation, scheduling or editing.
- `creates Try OTO return labels from delivered shipments` — removed because it requires retired shipment/return operation, scheduling or editing.
- `lets admin preview Navlungo return pickup from the return request context` — removed because it requires retired return pickup editing/creation/probing.
- `lets admin send Navlungo return pickup carrier overrides while locking API version` — removed because it requires retired return pickup editing/creation/probing.
- `lets admin probe Navlungo return pickup against the post return endpoint` — removed because it requires retired return pickup editing/creation/probing.
- `renders admin completion fields for missing Navlungo return pickup customer address data` — removed because it requires retired return pickup editing/creation/probing.
- `renders admin completion fields from alternate Navlungo missing-field diagnostics` — removed because it requires retired return pickup editing/creation/probing.
- `keeps completion fields and typed district visible across background refetch` — removed because it requires retired return pickup editing/creation/probing.
- `preserves return pickup diagnostics after live create returns validation errors` — removed because it requires retired return pickup editing/creation/probing.
- `repopulates persisted Navlungo update overrides after reload` — removed because it requires retired shipment/return operation, scheduling or editing.
- `hides completion fields after saved completion resolves missing sender district` — removed because it requires retired return pickup editing/creation/probing.

Remaining frontend provider references are historical reads/display (A), shared DTOs/
formatters and optional compatibility retry fields (B), historical test fixtures (C),
shared supported Shopify tracking synchronization (D), or I04/I05 defaults/boundaries
(E). Source search found no remaining approved retired executable frontend caller (F).
This does not prove external compatibility endpoint usage is absent; that remains UNKNOWN.

Changed files: `src/pages/OrderDetailPage.tsx`, `src/pages/ReturnDetailPage.tsx`,
`src/components/VendorShippingConfigEditor.tsx`, `src/features/orders/api.ts`,
`src/features/returns/api.ts`, `src/lib/api/orders.ts`, `src/lib/api/returns.ts`,
`src/services/real/orders.ts`, `src/services/real/returns.ts`,
`src/services/real/diagnostics.ts`, `src/services/runtime-services.ts`,
`src/pages/OrderDetailPage.test.tsx`, `src/pages/ReturnDetailPage.test.tsx`,
`src/pages/VendorProfilePage.test.tsx`, `src/services/runtime-services-auth.test.ts`
and this document.

Exact-head GitHub CI and merge acceptance remain pending at documentation time.
I03 is not merged and T13 remains OPEN pending I03 acceptance, I04 backend retirement
and I05 explicit unconfigured behavior. I01/T02 and I02/T05 remain COMPLETE.
T01, T03/T04 and T06–T15 remain OPEN. U6 is not complete; no panel-removal readiness,
merge, deployment, production functionality or full Hepsijet retirement is claimed.
The original checkout branch/HEAD/status and all 29 captured changed-file hashes
were verified unchanged before delivery; incident evidence was preserved.


## P04-U6-I04 — Retired backend provider operations (2026-11-28)

Baseline: `d3860ab330a8e0b81c192c0e16a867f30692f8b7` (`origin/main`, PR #99 merged).
Exact-baseline push CI [46152444834](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46152444834)
passed `build-and-test` and `postgres-18-finance`. Isolated branch:
`codex/p04-u6-i04-retired-backend-cleanup`. I01/T02, I02/T05 and I03 remain COMPLETE.
Earlier standalone audit artifacts were not recovered; the owner-supplied approved
I04 boundaries were checked against committed source rather than reconstructed.

### Verified existing protection and newly retired paths

Try OTO/Navlungo adapters, operational webhooks/probes and update routes were already
unavailable; preview/create/retry already checked their passive-provider guard.
The three refresh/cancel/create-return compatibility routes already returned 409.
These are preserved existing protections, not new I04 removals.

The remaining executable Hepsijet adapter returned a successful PENDING dry-run
when execution was disabled; the factory's omitted/unknown-provider fallback also
constructed it. I04 removes that adapter and operational fallback, rejects explicit
Hepsijet construction and extends the existing passive-provider service guard to
Hepsijet before request construction, durable claim or injected adapter execution.
The factory constructs only explicitly selected Kargonomi and otherwise rejects;
it does not select an interim provider. Existing non-retired unsupported-provider
handling is not redesigned. Missing-config HEPSIJET read projection, normalization,
Prisma defaults/enum/nullability and current frontend draft defaults remain I05.

Test-first on original source: **3 PASS / 12 FAIL / 69 filtered / 0 PENDING**.
Failures establish new retired config/warehouse selection acceptance, factory
construction/fallback, and Hepsijet create resolving instead of rejecting with
synthetic adapter evidence. Historical I03 preservation fixtures already passed.
No runtime incident or production/provider execution is claimed.

### Configuration and warehouse writes

Explicit new preferredProvider selections of Try OTO/Navlungo/Hepsijet now fail
using the existing passive-provider convention. Omitted preferredProvider preserves
stored identity and optional-update semantics. Historical Navlungo metadata merge
uses its existing stored provider when the field is omitted. No old metadata or
record is removed and no automatic conversion occurs.

Under the existing Vendor row lock, the transaction reads current config and
warehouses. Every incoming warehouse is validated before the config upsert. A
retired provider tuple is allowed only when the current same-Vendor/provider/
warehouseId record actually exists. New tuples, changed assignments, stale pre-lock
claims and different-Vendor records are rejected. Omitted warehouse provider uses
the verified current config provider; it cannot create a retired assignment.
I03's actual payload (omitted preferredProvider, preserved cargo integration,
metadata and explicit stored warehouse provider) passes through the actual service
and persists unchanged identities. Current Kargonomi and independent outbound
selection/Integration contracts remain. No frontend production changes.

### Deleted symbols and reference closure

Removed unreachable retired preview/request/customer/payment/reference builders,
retry-reference machinery, retired recovery/new-call branch and Navlungo-only
failure-summary lookup. Exact function/type removals in the shipping execution
service (all local consumers traced before deletion):

- `buildTryOtoRetryContext`
- `buildTryOtoInternalOrderReference`
- `buildTryOtoExternalOrderReference`
- `applyExistingTryOtoOrderReference`
- `resolveTryOtoPickupLocationCode`
- `resolveTryOtoDeliveryOptionId`
- `resolveTryOtoOriginCity`
- `resolveTryOtoPackageWeight`
- `buildNavlungoSender`
- `resolveNavlungoBarcodeFormat`
- `buildTryOtoCustomer`
- `buildNavlungoUpdateRecipient`
- `readNavlungoUpdateOverrides`
- `buildNavlungoUpdateOverrideSnapshot`
- `buildNavlungoReturnPickupPayload`
- `resolveTryOtoPayment`
- `sanitizeTryOtoReferencePart`
- `buildNavlungoReferenceId`
- `isInternalTryOtoOrderReference`
- `resolveNavlungoSenderAddressId`
- `parseNavlungoSenderAddressId`
- `resolveNavlungoSenderField`
- `resolveNavlungoCarrierId`
- `resolveNavlungoReturnBarcodeFormat`
- `isNavlungoEmailLike`
- `buildNavlungoRecipient`
- `sanitizeNavlungoReferencePart`
- `buildNavlungoShortUniqueReferencePart`
- `normalizeNavlungoPhone`
- `hasRequiredNavlungoSummaryKeys`
- `isValidSuccessfulNavlungoRequestSummary`
- `isSuccessfulNavlungoExecutionStatus`
- `findLatestSuccessfulNavlungoRequestSummary`
- `buildProviderFailureSnapshotWithDurableDiagnostics`
- `readNavlungoSnapshotEvidence`
- `NavlungoMappedRequestSummary`

The service-local `sanitizeNavlungoReferencePart` was exclusive to removed outbound
builders. The distinct function with that name in returns.service.ts is unchanged:
Kargonomi return references retain exact normalization/padding/truncation/output.
The legacy-named Navlungo adapter module already contained historical payload types/
summaries only; it is preserved and is not claimed as a newly removed live adapter.
Historical DTOs and snapshot fields, redactors, return success markers and stored
shipment/return labels/tracking/cost evidence remain. The shared desi constant and
resolveShipmentDesi/resolvePersistedShipmentDesi remain byte-for-byte unchanged.
Kargonomi's existing request payload branch, buyer builder, persistence/Shopify sync
functions and historical mapper/redaction functions were compared with baseline
and are unchanged. The active notification input/preview metadata path is retained:
resolveNotificationUrl remains shared with current routes and its retired-named URL
is not added to the Kargonomi provider request. No new notification or Shopify rule.

Remaining references classify as historical reads (A), snapshot/financial evidence
(B), shared active utilities/authorized historical Shopify sync (C), retirement guards
(D), unchanged compatibility endpoints (E), historical fixtures (F), or deferred
I05 representation/defaults (G). No reachable Try OTO/Navlungo/Hepsijet adapter/claim/
provider-call path remains (H). Retained retry diagnostics fields and retired eligibility
branches cannot bypass the service guard. External compatibility endpoint use is UNKNOWN.

### Validation

Final backend command:
`npm run test -- src/shipping-execution-foundation.test.ts src/kargonomi-adapter-scaffold.test.ts src/kargonomi-return-preview.test.ts src/kargonomi-forward-probe.test.ts src/kargonomi-location-lookup-probe.test.ts src/kargonomi-location-diagnostics-route.test.ts src/p04-u1-b1-shipment-authorization.test.ts src/abandoned-approved-return-auto-cancel.test.ts src/return-lifecycle-auto-create.test.ts src/vendor-integration-api.test.ts src/shipping-cost-foundation.test.ts src/sale-ledger-foundation.test.ts src/order-shipping-refund-claim.test.ts src/fulfillment-tracking-sync.test.ts src/shopify-fulfillment-orders.test.ts src/shopify-fulfillment-cancel.test.ts src/reconciliation-fulfillment-downgrade-protection.test.ts`
with JSON reporter: **396 PASS / 0 FAIL / 0 SKIP / 0 PENDING** (foundation 107).

Final affected frontend command:
`npm run test -- src/pages/VendorProfilePage.test.tsx src/pages/OrderDetailPage.test.tsx src/pages/OrdersPage.test.tsx src/pages/ReturnDetailPage.test.tsx src/services/runtime-services-auth.test.ts src/lib/shipmentLabelOpening.test.ts src/lib/api/queryKeys.test.ts src/hooks/useQueryResource.test.tsx`
with JSON reporter: **1027 PASS / 0 FAIL / 0 SKIP / 0 PENDING**. Includes I03 config/
historical reads and active operations, I01 real QueryClient invalidation, I02
label outcomes/cleanup, B2 delayed context and B1/B3 frontend permissions/eligibility.

Disposable PostgreSQL 18.3 cluster was created under `/private/tmp/sporgym-i04-postgres/data`,
loopback port 55484, user i04_audit; SQL identity and ownership were checked before
bootstrap/testing. Existing `backend:db:bootstrap:fresh` applied the canonical
baseline and forward migrations only to the newly created test database. No schema/
migration file changed. `TEST_DATABASE_URL` and `DATABASE_URL` were explicitly set to
the isolated target for these existing/new suites:

- `src/retired-provider-configuration.postgres.test.ts` and
  `src/customer-cancellation-shipment-hold.postgres.test.ts`: **14 PASS / 0 FAIL /
  0 SKIP / 0 PENDING**. New configuration suite proves persisted I03 identities,
  metadata, atomically rejected warehouse writes and unchanged legacy records.
- `src/sopyo-shipment-provider-guard.postgres.test.ts`: **5 PASS / 0 FAIL / 0 SKIP /
  0 PENDING**, using its required isolated database name and opt-in. Its first run
  refused the differently named disposable target (five tests not executed); the
  corrected invocation used SOPYO_SHIPMENT_GUARD_TEST_DATABASE_ISOLATED=1 and
  `sopyo_shipment_guard_validation` on the same disposable cluster, without test edits.

Additional existing config/snapshot acceptance on separately named disposable copies:
`FIN_BUG_003_TEST_DATABASE_ISOLATED=1` with fin_bug_003_validation ran
src/fin-bug-003-vendor-outbound.postgres.test.ts: **7 PASS / 0 FAIL / 0 SKIP**;
`FIN_BUG_003_PHASE2_TEST_DATABASE_ISOLATED=1` with fin_bug_003_phase2_validation ran
src/fin-bug-003-allocation-snapshot.postgres.test.ts: **6 PASS / 0 FAIL / 0 SKIP**.
Together all explicit PostgreSQL runs passed **32 tests / 0 FAIL / 0 SKIP**.

The smoke script refuses PostgreSQL 18 by design; its first attempt stopped before
fixtures at the identity/version gate. A separate empty PostgreSQL 16.15 cluster
under `/private/tmp/sporgym-i04-postgres16/data`, port 55485/user i04_audit, was identity
verified and canonically bootstrapped. `DATABASE_URL` targeted its disposable
vendor_dashboard_smoke_i04 database and BACKEND_SMOKE_DISPOSABLE_DB=1 was set:
`npm run backend:smoke` **PASS**. A local backend using only synthetic settings and
the test egress guard then passed `BACKEND_URL=http://127.0.0.1:4011 npm run real-api:dry-run`.
Initial local backend startup required synthetic Kargonomi config values; adding a
loopback-only stub URL/token satisfied existing startup validation, without provider calls.

`npm run backend:build`, `npm run backend:typecheck`, `npm run build` and
`git diff --check` **PASS**. Vite retains its existing large-chunk warning.
Five deterministic utility/request fixtures also passed on archived original source
(143 other tests filtered), proving unchanged 1kg/desi fallback, configured desi
and heuristics; existing exact Kargonomi return-reference/request tests pass above.
The ordinary default npm test run does not opt into PostgreSQL tests; these 32
PostgreSQL results are explicit local executions, not assumed CI coverage. No CI
workflow modification, new T07 concurrency package or production/database/provider
operation was performed. No new browser run was needed for backend-only production changes.

No tests were deleted. Seven generic claim/cancellation/cost/reuse/error/desi tests
formerly used Hepsijet operation fixtures; their behavioral assertions are retained
with explicit active Kargonomi config/destination fixtures. Their exact titles:

- re-reads terminal state under the shared order lock before creating the shipment claim
- persists provider result and shipment history when a valid durable claim predates terminal closure
- blocks provider creation when a pending customer cancellation wins the canonical order lock
- creates a shipment execution and links confirmed provider cost to finance shipping cost input
- uses vendor-specific shipping config and default desi when product heuristics do not match
- returns the existing shipment execution without creating a duplicate
- marks provider failures safely without leaking provider internals

The partial Navlungo metadata test now omits preferredProvider instead of selecting
that retired provider again, retaining all metadata-preservation assertions.

Changed files: shipping-execution.service.ts, shipping-provider.adapter.ts in
backend/src/modules/shipping; src/shipping-execution-foundation.test.ts;
new src/retired-provider-configuration.postgres.test.ts (necessary real persistence/
transaction acceptance); this existing progress document. API_CONTRACTS.md has no
shipping configuration-write section requiring a changed description. No unrelated
documentation, backend domain, frontend production, authorization, schema, migration,
provider enum, Finance calculation or historical record is changed.

Exact-head GitHub CI and merge acceptance remain pending at documentation time.
I04 is only T13's backend operational portion. T13 remains OPEN pending I04 final
acceptance and I05; U6/panel-removal readiness is not declared. T01, T03/T04 and
T06–T15 remain OPEN. I05 must separately address nullable/default/missing-provider
contracts, frontend draft defaults and explicit unconfigured representation. No
I05-I10/S01/S02 implementation, merge or deployment is authorized here.

Original checkout branch/HEAD/status and all 29 captured modified/untracked file hashes
were verified unchanged before committing; existing incident evidence was preserved.

## P04 U6 I05-B — complete compatible application, physical activation pending

Baseline: main `c235a02a1608b4f950473cf577a9603bcffe192f`, PR #100 merged;
exact-baseline push run `46176883817` independently verified SUCCESS for both
build-and-test and postgres-18-finance. Continued the eight-file unfinished worktree
on `codex/p04-u6-i05b-compatibility`; no original user changes were overwritten.

The incorrect new ApiError caller used an object instead of the established
(message, kind, options) constructor. Corrected the caller; shared error infrastructure
is unchanged. Missing config reads now expose null without creating a row; persisted
null and historical concrete values retain their source/identity. Removed automatic
application Hepsijet/Kargonomi selection. Prisma Client 6.19.3 is nullable; physical
schema, enums, migrations, warehouse/execution providers and both SQL snapshots remain
unchanged. Existing native refresh/check procedures changed only source hashes in the
two manifests and verified strict PG16/PG18 catalogs.

Configuration writes retain the Vendor lock and verified historical warehouse tuple
checks, split update/create, reject explicit null, preserve omission and require
preferredProviderSelection='explicit' for supported provider transitions. Both scoped
409 contracts are documented in API_CONTRACTS.md. The schema-controlled new-null gate
runs after existing validations, immediately before creation. Strict-schema first-time
unconfigured/outbound saves wait for C; existing-row and explicit provider saves work.
The same generated client/runtime passes against test-only expanded databases.

The shared Admin editor has Not configured without preselection, explicit-selection
state, capability checks on both save controls and the handler, keyed Vendor lifetime,
and stale completion protection. Historical identities/metadata/warehouses remain;
independent outbound config is available without diagnostics after legitimate loading.
Vendor Profile null summaries are explicit. Order Detail production code is unchanged.
Mock read/save/sync state aligns with expanded semantics and is not database proof.
Manual Kargonomi returns remain independent of null preference/integration outbound;
automatic approved-return creation still requires the existing Kargonomi preference.
No return-policy, Finance, Shopify or frozen-snapshot writer changed.

### New coverage and CI enforcement

- New shared-editor component suite: 15 assertions, including both 409s, direct submit
  capability check, historical preservation and delayed Vendor contexts.
- New mock configuration suite: 14 assertions, including historical preservation.
- New service/real login/JWT/cookie/CSRF/API PostgreSQL suite: 37 assertions per major.
  Dedicated identity/proof/role/owner/cluster/version checks precede test-only DDL;
  strict/expanded behavior, captured full legacy payload, atomicity, warehouses,
  frozen allocation, historical shipment cost/label and migration deploy are exercised.
- Both existing CI isolated runners register this suite and the existing I04 suite
  on distinct task-owned template clones. Exact file/count/title/status checks require
  37 and 10 PASS respectively with zero failed/skipped/pending/todo. Proof-checked cleanup
  runs on success/failure. Job names, other suites, required checks and triggers remain.
- Extended the existing shipping two-tab browser test with unconfigured/explicit/
  independent outbound interactions, retaining the established 15-test inventory.

### Local acceptance (new executions, not earlier prototype results)

- Final frontend/return invocation: 783 PASS / 0 FAIL / 0 SKIP (Detail 642, Profile 83,
  shared editor 15, Kargonomi returns 43). Profile's final scoped fixture cleanup was
  separately rerun: 83 PASS. Do not add that overlapping run to 783.
- Backend/list/mock invocation: 327 PASS / 0 FAIL / 0 SKIP (foundation then 107,
  Orders 188, B1 authorization 12, lifecycle trigger 6, mock 14). After three additional
  missing-provider/readiness cases, final foundation/session invocation: 123 PASS
  (foundation 110, API session ownership 9, session transition 4). Foundation overlaps.
- PostgreSQL 16.15 and 18.3: I05-B 37 PASS and I04 10 PASS on each; zero failures,
  skips or pending. PG16 independent outbound 7 PASS and frozen snapshots 6 PASS on
  separate expanded disposable databases. No shared template was expanded.
- Prisma generation, backend typecheck/build, frontend tsc/Vite build, PG16/PG18 fresh
  bootstrap and native catalog/manifest checks passed. Existing Vite chunk-size and
  Prisma package-config deprecation warnings remain.
- Isolated DB-backed backend smoke and local egress-guarded real-api dry-run passed.
- Workflow YAML parses; all eight multiline shell blocks pass bash -n. Both dedicated
  report validators accept genuine PG16/18 reports and reject injected skipped reports.
- Final return suite after adding null-preference manual-create coverage: 44 PASS /
  0 FAIL / 0 SKIP (supersedes its earlier 43; not added to the overlapping 783).
- git diff --check passed. Final Chromium inventory: 15 PASS / 0 FAIL / 0 SKIP;
  existing two-tab shipping test now includes the new configuration interactions.
  A focused one-test browser prototype also passed before incorporation; it is not
  added to the final 15. Exact-head CI and owner review remain pending delivery.

Intermediate failures were retained and corrected: obsolete default/normalization
expectations, missing capability and update mocks; over-strict draft identity remounts;
new test environment/window conflict; Prisma instanceof diagnostic recursion; uppercase
synthetic login email; Vite-transformed import.meta path in a child command; and browser
label/option-state selectors. No assertion was deleted or weakened for an active
workflow. Two historical editor tests now require explicit selection instead of
expecting automatic Kargonomi. Foundation keeps its execution-denial test with null
read output and uses update/data mocks matching locked persistence. The restricted
page test explicitly supplies Kargonomi to exercise its existing warehouse controls.

I05-C and T13 remain OPEN. No historical provider conversion, inferred snapshot
backfill, merge, production migration, Render change or deployment. Rollout overlap,
old-instance retirement, production metadata permissions and actual B artifact rollback
remain separate release gates; see RENDER_PRODUCTION_MIGRATIONS.md.

Changed files: backend shipping service/types/routes; Prisma application schema and
two source manifests; frontend API contract, shared editor, Vendor Profile summary
and mock runtime; foundation, I04 PostgreSQL, Order Detail, Vendor Profile and return
regressions; new shared-editor, mock and I05-B PostgreSQL suites; existing operational
browser test; focused ci.yml additions; API_CONTRACTS.md, RENDER_PRODUCTION_MIGRATIONS.md
and this progress record. No physical migration or bootstrap SQL diff.

## P04 U6 I05-C — physical activation package prepared; production not activated

Verified main: `d38cac793f430e59ffd19b8abe42d788c134aa16` (merged PR #101);
exact-main push CI `46298577319`: build-and-test and postgres-18-finance SUCCESS.
Isolated branch: `codex/p04-u6-i05c-database-activation`. Original user checkout and
completed B worktree are preserved. No backend/frontend production runtime or Prisma
model change: the same B runtime supports the expanded physical database.

- Added only `20261129120000_activate_nullable_shipping_provider`: DROP DEFAULT and
  DROP NOT NULL for VendorShippingConfig.preferredProvider. No data DML/conversion,
  enum removal, backfill, unrelated DDL, policy, return/finance/Shopify change.
- Established native refresh regenerated PG16/18 snapshots/manifests: one column-line
  SQL difference each, 136 migrations; generated hashes were not edited manually.
- New focused PG acceptance restores exact merged B physical artifacts/history,
  populates four historical/supported provider identities, warehouses, frozen SOPYO
  allocations, shipments, returns, refunds, costs and Finance ledger relationships,
  then executes actual migrate deploy. All 91 table counts/checksums and non-target
  catalog objects survive exactly. PG18's named target NOT NULL constraint is handled
  explicitly. Fresh C and migrated B catalogs/migration bookkeeping match per major.
- B suite retains 37 cases and old/new behavior. Its verified empty dedicated clone
  is made strict before any config insertion; shared canonical templates are untouched.
  Only new fixture setup and explanatory comments changed; no assertion was weakened.
- Focused CI integration adds 3 migration assertions to each existing job using an
  empty owned DB and exact immutable B Git artifacts. Existing B37/I0410 inventory,
  authentication/proof/version guards and cleanup stay mandatory. No new job/triggers.

### Executed local acceptance

- Main mocked component/service invocation: 1,102 PASS / 0 FAIL / 0 SKIP / 0 PENDING
  (Order Detail 642, Orders 188, Profile 83, editor 15, foundation 110, mock 14,
  Kargonomi return 44, return lifecycle 6).
- PG16.15: populated migration 3 PASS; B compatibility 37 PASS; I04 configuration
  compatibility 10 PASS. PG18.3: same final 3 / 37 / 10 PASS. No skips/pending/todo.
- PG16 independent outbound 7 PASS; allocation snapshots 6 PASS, on separate C clones.
- Exact merged B archive/client recovery: 10 actual authenticated API checks PASS per
  migrated populated major; unchanged B migrate-deploy retains C, null rows and all
  records. Exact B return suites 50 PASS (overlap with main invocation, not additive).
- Prisma generation, backend typecheck/build, frontend tsc/Vite build, native refresh,
  fresh bootstrap, catalog/safeguard/manifest/history comparisons, isolated DB-backed
  backend smoke, egress-guarded localhost real-api dry-run and diff checks PASS.
- Existing Chromium inventory: 15 PASS, mock configuration/context acceptance only.
- Both CI report validators accept genuine 3/37/10 reports and reject injected skips;
  eight multiline shell blocks pass syntax checks. Existing chunk-size and Prisma
  package-config deprecation warnings remain.

Corrections retained in local evidence: initial PG18 migration run had 2 PASS / 1 FAIL
because the test expected an unquoted mixed-case constraint field; corrected to the
native quoted form, then all 3 passed on a new empty DB. Initial PG18 fresh bootstrap
was started before manifest refresh completed; catalog verification correctly refused
it. That task-owned DB was discarded and the final fresh bootstrap passed. No
verification rule or application runtime was changed to hide either failure.

Changed files: the migration; both bootstrap SQL snapshots; both manifests;
src/unconfigured-provider-migration.postgres.test.ts;
src/unconfigured-provider-compatibility.postgres.test.ts; .github/workflows/ci.yml;
this document; API_CONTRACTS.md; RENDER_PRODUCTION_MIGRATIONS.md.

Draft delivery/CI and production acceptance are separate. No merge/deploy/production
SQL is authorized. Outstanding release gates: incompatible old-process termination,
deployed application-role metadata visibility, and retained/selectable B recovery
artifact. I05/T13 and U6 remain OPEN. No I06–I10 or S01/S02 work and no panel removal.


## P04 U6 I05-D — final I05/T13 closure record (2026-11-29)

**Closure scope:** I05 and T13 (retired provider cleanup, explicit unconfigured
provider behavior and physical activation) are accepted as completed with the
operational verification limitations below. This documentation-only closure becomes
formally recorded on main only after this closure PR is reviewed and merged.
Earlier I03/I04/B/C entries describe their delivery-time status; this entry supersedes
their pending I05/T13 status only. U6 and P04 are not closed.

### Completed stages and exact implementation/CI identities

- I05-A: impact audit; A2: operational behavior audit; A3: strict/expanded database
  compatibility experiments; A4: approved staged activation design. These completed
  stages are recorded from the owner's accepted closure evidence; no new audit run.
- I05-B application compatibility: implementation
  `1423724e48c8d87650b832cb870ee65b25536313`, [PR #101](https://github.com/onurdpl/1vendor-dashboard/pull/101),
  merged as `d38cac793f430e59ffd19b8abe42d788c134aa16`.
- I05-C physical activation: implementation
  `603505b87bb504250fb7f9d9045ce52aba3f72df`, [PR #102](https://github.com/onurdpl/1vendor-dashboard/pull/102),
  merged at `2026-11-29T21:15:28Z` as verified main
  `010be376beca471e1db5cd029086ba876d34c5b6`.
- [Exact-C PR CI 46305580762](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46305580762)
  and [exact-main push CI 46311126322](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46311126322):
  both build-and-test and postgres-18-finance SUCCESS, independently reverified for
  this documentation task. No completed local suite was rerun.

Accepted C local evidence remains separate by invocation: regression 1,102 PASS;
PG16/PG18 populated migration 3 PASS each; B compatibility 37 PASS each; I04
compatibility 10 PASS each; independent outbound 7 PASS; frozen snapshots 6 PASS;
exact-B return 50 PASS; exact-B API recovery 10 PASS per major; Chromium 15 PASS.
Build/typecheck, bootstrap/native catalogs, manifests/history, backend smoke and
local guarded real-api dry-run passed. Overlapping runs are not summed. Matching
counts/SHA-256 fingerprints for 91 application tables prove synthetic disposable
migration preservation, not a production data checksum comparison.

### Production activation and evidence provenance

Render workspace `1vendor-dashboard` (`tea-d7vi40beo5us73eomqrg`); the exact deployment
identities/status/SHAs below were rechecked directly through Render for this task:

| Service | Service ID | Deployment | Status / finished UTC |
| --- | --- | --- | --- |
| Frontend | srv-d81h233bc2fs7390gvpg | dep-dc69bsmtlv9c73a62920 | live / 2026-11-29T21:16:19.973331Z |
| Backend | srv-d81h5a8sfn5c73a7g2p0 | dep-dc69bsmtlv9c73a627pg | live / 2026-11-29T21:17:01.982915Z |

Both report full deployed SHA `010be376beca471e1db5cd029086ba876d34c5b6`.
The supplied prior authorized Render observations additionally record successful
backend build/pre-deploy/deploy events; pre-deploy completed at
`2026-11-29T21:16:45.273722Z`. Those event observations were not re-audited here.

Prior authorized read-only production metadata, supplied in the owner's I05-D
instructions: `vendor-dashboard-db`, PG18, `dpg-d81holv7f7vs73dkrjsg-a`,
`public."VendorShippingConfig"."preferredProvider"` changed from NOT NULL with
`'HEPSIJET'::"ShippingProvider"` default to nullable with no default. Applied migration
`20261129120000_activate_nullable_shipping_provider` started
`2026-11-29T21:16:38.226085Z`, finished `2026-11-29T21:16:38.236131Z`, has
`rolled_back_at=NULL`, `applied_steps_count=1`. Its checksum
`b27baebaef56ae819336937ca3fea92d768d5299ea43f6a332f5bcaf0a0d094b`
was recomputed from the committed SQL and matches that production record.
No production database query or migration was executed during closure.

The supplied production observation also confirms ShipmentExecution.provider remains
NOT NULL/no-default. Warehouse production metadata is **UNKNOWN**: the earlier
query used `Warehouse`; the actual unmapped Prisma model/table is
`VendorShippingWarehouse`, whose concrete provider is covered by source and
PG16/PG18 catalog/compatibility tests, not a new production observation.

### Accepted limitations, recovery and behavior boundaries

The owner explicitly approved the earlier merge/production activation after disclosure
of three incomplete proofs: exact old-instance termination; exact deployed application
DB-role identity/metadata visibility; Render recovery artifact retention/selectability.
This approval record comes from the owner's I05-D instructions. Prior deactivation,
instance_count=1, connection timing/role observations and local exact-B recovery are
supporting evidence, not conclusive resolution. All three limitations remain recorded.
Successful production migration/deployment does not establish those missing proofs.

The B recovery source is `d38cac793f430e59ffd19b8abe42d788c134aa16`;
frontend `dep-dc67ddlbedkc73fep030` and backend `dep-dc67ddlbedkc73feouqg` were
reverified deactivated. Local exact-B compatibility against expanded PG16/18 is
established; actual Render artifact selectability is UNKNOWN. No production rollback
was exercised. Retain nullable schema; I04/earlier incompatible versions are not safe
recovery targets. No null conversion, deletion or data-driven NOT NULL restoration.

Locally validated behavior: no automatic Hepsijet/Kargonomi/substitute provider;
missing config is unconfigured; valid provider-omitted creation persists null;
omission preserves existing values; explicit null clearing is rejected; deliberate
Kargonomi selection remains; retired new selections are rejected while historical
identities remain. Concrete warehouse/execution provider requirements, labels/tracking,
outbound/return independence, frozen allocations and Finance behavior are preserved.
Production physical activation is verified by the supplied metadata. Production null
creation, shipment, return and financial operations were not exercised for closure.

### Remaining scope

I01/T02, I02/T05, I03 and I04 retain their completed status; I05/T13 closure is limited
to the approved scope above. T01, T03/T04, T06–T12 and T14/T15 remain OPEN.
I06–I10 and S01/S02 remain open; next main implementation package is
**I06 — Shipment Execution Identity**, not authorized by this closure. Orders panel
removal and unrelated U1/U5 acceptance are not declared complete. No new business
rules, application/test/migration/bootstrap/workflow changes or production writes.

## P04 U6 I06-B — initiating Vendor ownership correction

Baseline: `origin/main` `9dc1a4193b0b80f4ca4ffbe20f521b415bee80ed`;
PR #103 was merged and its exact-head post-merge run 46322187240 passed
`build-and-test` and `postgres-18-finance`.

**F1:** shipment preview checked the initiating Vendor, but a later allocation
reload could observe a replacement Vendor. The new-create claim previously passed
that reloaded owner to the locked guard and to the persisted claim/provider call.
Create now rejects a changed owner immediately after reload, retains the initiating
Vendor inside the existing locked claim check, and resolves existing execution
reuse only after that check. The claim and provider call use the same initiating
Vendor. The order lock and provider call boundary remain unchanged.

Validation: `src/shipping-execution-foundation.test.ts` includes both ownership
change windows, no-claim/no-provider/no-cost/no-tracking assertions and same-Vendor
identity/reuse regression coverage. A synthetic allocation ownership change was
barrier-controlled against the actual locked claim on task-owned disposable
PostgreSQL 16 and 18; one test passed on each version. This exercises the lock and
claim path, not the complete economic-transfer workflow. The selected mock-suite
invocation reported 170 passed and 9 skipped (the two database suites had no
`TEST_DATABASE_URL` in that invocation); the final focused foundation run passed
112 tests. Relevant mock suites,
four existing real-PostgreSQL cancellation/shipment-hold tests on PostgreSQL 18,
backend typecheck and build passed after generating a task-owned Prisma client.
The initial typecheck/build failures used a stale Prisma client inherited from the
unrelated original checkout; they cleared without source changes after task-owned
client generation. Fresh-database migration replay failed at
`20260513191500_add_operational_signals` because `PayoutBatch` was absent; the
disposable databases were initialized from the current schema for this race test.

**Remaining I06:** F2/F3 identity and Detail projection were investigated only.
The owner approves preserving previous Vendor executions and allowing an independent
replacement-Vendor execution only after external shipment absence is safely
established. Composite uniqueness and new execution IDs are technical candidates,
not implemented decisions. A local FAILED status or absent top-level tracking/label
does not prove that Kargonomi created no shipment. Provider lookup, idempotency and
interrupted-request recovery remain UNKNOWN pending verified provider guidance.
I06/T06 and the Orders panel removal remain open. No schema, Finance, Returns,
Shopify or provider integration behavior changed.

## P04 U6 I06-C — reassigned shipment execution safety and Detail projection

Baseline: `origin/main` `16df47d6584a9e772565b5ed8895543a470e695e`;
PR #105 is merged and post-merge run 46389953357 passed `build-and-test` and
`postgres-18-finance`.

**F3:** Standard Order Detail now selects the latest execution only within the
currently assigned Vendor, matching the existing Admin Detail scope. The Orders
right panel uses the same Detail response. This removes the previous Vendor's
execution from the replacement Vendor's operational projection without deleting
the historical row or changing explicit-ID historical access.

**Partial F2:** Under the existing allocation/order lock, create rejects an
execution owned by a previous Vendor on the allocation, including a different
provider, with HTTP 409. It cannot return a nullable foreign execution as a
successful result. Same-Vendor
reuse and concurrent same-Vendor duplicate protection remain intact. The existing
`UNIQUE(allocationId, provider)` constraint and persisted execution IDs remain
unchanged. No independent replacement-Vendor execution is enabled by this stage.

The existing response snapshot records a provider-call claim before the external
call. A local FAILED status, absent top-level provider ID, or claim timestamp
cannot prove that no external shipment exists; a Kargonomi `shipmentId` may also
exist only in the response snapshot. Provider business-reference absence lookup,
create idempotency and interrupted-call outcome remain UNKNOWN. Until authoritative
absence evidence and deployment compatibility for a revised uniqueness contract
are established, F2 remains open. No provider, Shopify, Finance, Returns, schema,
migration or Render behavior changes were made.

Validation: test-first mock regressions demonstrated both the foreign null reuse
and unscoped Detail projection. Focused frontend/backend mock suites and builds
passed. A task-owned synthetic PostgreSQL test ran the supported reject plus
economic-transfer path, verified historical ID/owner preservation, current-Vendor
Admin/standard Detail consistency, safe foreign-create rejection and one-claim
same-Vendor concurrency on PostgreSQL 16 and 18. The exact local and CI counts
are recorded in the I06-C delivery report. I06/T06 and panel removal remain open.

## P04 U6 I06-D1 — execution identity compatibility preparation

Baseline: `origin/main` `3a0cb2f53bcba00e529596c4911b0e17d9fefc60`;
PR #106 is merged and post-merge run 46433813756 passed `build-and-test` and
`postgres-18-finance`. The existing `UNIQUE(allocationId, provider)` remains
physical and no production migration is included.

The preview and create paths no longer query through Prisma's
`allocationId_provider` unique selector. They select a current operational
execution by allocation, current Vendor and provider; create still checks for
any previous-Vendor execution under the existing lock and returns HTTP 409
before a new claim or provider call. Same-Vendor reuse continues by the
persisted execution ID. Historical IDs and references, rejection and economic
transfer, current-Vendor Detail projection, and frozen outbound rules remain
unchanged. A UUID-based ID builder is reserved for a later Vendor-scoped
activation; D1 still creates the established deterministic ID. The mock
runtime retains an execution-to-allocation association instead of parsing
every arbitrary execution ID, and does not transfer one mock execution between
Vendors.

Task-owned PostgreSQL 16.15 and 18.3 databases each passed three focused
identity tests on the current strict schema and three on a separate disposable
copy with experimental `UNIQUE(allocationId, vendorId, provider)`. The future
copy contained synthetic previous- and current-Vendor executions for the same
allocation/provider: Detail and same-Vendor reuse selected the current row,
while explicit-ID historical reads stayed scoped. The existing I06-B and I06-C
disposable suites passed on both PostgreSQL majors (one and two tests per
major); cancellation-hold cases passed four per major. Focused mocked tests:
137 shipping/mock runtime plus 173 connected regression tests passed. Backend
typecheck/build and frontend build passed after generating a task-local Prisma
client. No production database, provider or Shopify request was made.

D1 does not enable independent replacement-Vendor creation. D2 still requires
authoritative external-shipment absence policy/evidence, rollout compatibility
verification for old processes, the physical Vendor-scoped uniqueness change,
and explicit activation. A Kargonomi payload-validation failure before the
provider call can carry `providerApiCallAttempted: false`; a generic FAILED
status or missing top-level provider ID cannot prove external absence. I06/T06
and Orders panel removal remain open. No Kargonomi adapter, Shopify, Finance,
Returns, migration, constraint or Render configuration changed.

## P04 U6 I06-D2 — safe Vendor-scoped shipment execution activation

Baseline: `origin/main` `8a4f3c0ae32403d96d863ab03b21ce4f466c1b2d`;
PR #107 merged, and post-merge run 46457575992 passed `build-and-test` and
`postgres-18-finance`. The owner supplied Render observations that the D1
frontend/backend deployments at that SHA are LIVE and their predecessors are
DEACTIVATED. Termination of every pre-D1 backend process remains UNKNOWN and is
a production activation gate; no Render or production database operation was
performed in D2 development.

The targeted migration replaces only the ShipmentExecution unique index:
`(allocationId, provider)` becomes `(allocationId, vendorId, provider)`.
Existing rows, IDs, ownership, labels, tracking, delivered-observation links
and shipping-cost records are preserved. A new execution after a verified
previous-Vendor failure receives the D1-prepared UUID ID; ordinary first
creation keeps the established ID format. No assignment-generation policy is
added.

Under the existing order/allocation lock, independent replacement creation is
allowed only with one previous-Vendor Kargonomi FAILED execution, no persisted
shipment/tracking/label evidence, and the Kargonomi adapter's first-create
`forward`/`destination_resolution` snapshot explicitly recording
`providerApiCallAttempted: false`, `createShipmentDraftCalled: false`, and
`createShipmentCalled: false`. Retry, refresh and provider draft evidence must
be absent. An existing completed economic-transfer history entry must link the
previous Vendor to the currently assigned Vendor. All other historical
executions keep the existing HTTP 409 conflict. Current-Vendor reuse, active
allocation/ownership checks, cancellation holds and frozen Vendor Integration
restrictions remain in place. This proves the application's recorded attempt
did not send a provider request; it is not a general Kargonomi absence lookup.

On disposable PostgreSQL 16.15 and 18.3, the exact migration applied and the
populated migration test passed 1/1 per major. The real reject → economic
transfer → replacement-create scenario and ten other identity/negative cases
passed 11/11 per major using synthetic orders and provider stubs. D1 runtime
compatibility passed 3/3 on both strict and migrated schemas per major;
I06-B 1/1, I06-C 2/2 and cancellation holds 4/4 passed per major on migrated
schemas. Focused shipping tests passed 121/121; connected mocked regressions
passed 193/193. CI now requires the D2 operational and migration suites on
both PostgreSQL majors. Backend typecheck/build, frontend build and CI status
are recorded in the D2 delivery result.

Render's pre-deploy migration can put the new index in place while D1 runs;
D1 has no old unique-selector dependency and retains its 409 protection. D2
cannot create a replacement on the old physical index (unique violation), so
the migration must precede D2 activation. Once D2 has created two same-provider
Vendor rows, rollback to D1 may read/reuse current-Vendor rows but cannot
provide the newly approved replacement creation behavior. Rollback of the
physical index would require resolving duplicate keys without deleting
historical evidence and is not automatic. Production index metadata, old-process
termination and CI acceptance require separate verification before merge or
activation. I06/T06 and panel removal remain open.

## P04 U6 I06-E — formal shipment execution identity closure record (2026-11-30)

**Implementation and production activation:** complete for the approved I06/T06
scope. **Formal documentation closure:** pending this Draft PR's CI and merge.
On merge, classification:
`I06_T06_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS`. U6/P04 remain open.

I06-A audited execution identity and connected flows. I06-B established immutable
initiating-Vendor identity and locked allocation ownership (PR #104); the
connected Shipping Configuration CI correction was PR #105. I06-C preserved
previous-Vendor conflict protection and current-Vendor Detail projection (PR
#106). I06-D1 prepared runtime compatibility with Vendor-scoped physical
identity (PR #107). I06-D2 activated the narrow replacement path and migration
(PR #108). D2A isolated the historical I05-C migration comparison from later
migrations; D2B fetched both immutable historical commits in shallow CI. The
I06-D1 merge SHA is `8a4f3c0ae32403d96d863ab03b21ce4f466c1b2d` and its
[post-merge CI](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46457575992)
passed both mandatory jobs. PR #108 CI runs
[46472484136](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46472484136)
and [46494496617](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46494496617)
failed in the historical boundary and artifact-fetch stages respectively;
the final PR-head run
[46496685674](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46496685674)
and merge-commit run
[46507473094](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46507473094)
both completed with `build-and-test` and `postgres-18-finance` SUCCESS. The
merged main SHA is `d581550a1e2b8bb542cda8f3bf95a8b12ef9ea47`.

The approved workflow remains Vendor rejection followed by Admin economic
transfer; a failed shipment attempt does not itself reassign the allocation.
Under the existing locked creation flow, a new Vendor may create an independent
Kargonomi execution only when exactly one previous-Vendor execution exists, its
status is FAILED, the persisted first-create snapshot identifies the
`forward`/`destination_resolution` payload-validation stage and explicitly has
`providerApiCallAttempted: false`, `providerCallClaimKind: create`,
`createShipmentDraftCalled: false` and `createShipmentCalled: false`. There must
be no persisted shipment, provider ID, draft, tracking, label, retry or refresh
evidence. Completed economic-transfer history must link that previous Vendor
to the currently assigned Vendor. Current ownership, actionability, cancellation
holds and frozen Vendor Integration guards still apply. The previous Vendor's
row is retained; the new row receives an independent UUID-based execution ID.
All uncertain external outcomes retain HTTP 409. Missing fields or FAILED
alone do not prove external absence. No Admin attestation or override was added.

Migration `20261130180000_vendor_scoped_shipment_execution_identity` changed
`UNIQUE(allocationId, provider)` to
`UNIQUE(allocationId, vendorId, provider)`. Existing IDs, ownership and
allocation/financial references are not rewritten; same-Vendor duplicates
remain prohibited and explicit-ID operations remain scoped. Disposable PG16.15
and PG18.3 tests verified safe activation 11/11 and populated migration 1/1
per major. D2A's targeted run passed 75/75 per major, including D1 strict/new
schema compatibility 3/3 plus 3/3, I06-B 1/1, I06-C 2/2 and cancellation
holds 4/4. D2B's I05-C regression passed 3/3 per major. These are overlapping
local synthetic/provider-stub runs, not a unique combined test count or live
Kargonomi end-to-end execution.

Owner-supplied direct Render evidence for workspace `1vendor-dashboard`
(`tea-d7vi40beo5us73eomqrg`) records backend
`dep-dc6trde8bjmc739ci2f0` and frontend `dep-dc6trdm8bjmc739ci3m0`
LIVE at the exact merge SHA, with prior D1 deployments DEACTIVATED. Backend
pre-deploy completed successfully at `2026-11-30T20:34:56.456809Z`; deploy
event `evt-dc6ts09hjioc73asgdlg` succeeded. Owner-supplied authorized
read-only production PG18 metadata records the new unique index and absence
of the old index, with migration-ledger checksum
`3a0d05e17dbbeb118d88799837b10bfd3ae207b436b93470955ec42d17396925`,
finished at `2026-11-30T20:34:52.328341Z`, no rollback. The committed SQL's
SHA-256 was independently checked and matches. No row-by-row production
preservation check or live Yalıspor-to-Sporjinal provider operation was made
for this closure. See [production migration evidence and recovery boundary](RENDER_PRODUCTION_MIGRATIONS.md#i06-e--production-identity-activation-evidence-and-recovery-boundary-2026-11-30).

The owner accepted activation with independent termination of every pre-D1
backend process still UNKNOWN. Supporting observations were prior deployment
DEACTIVATED, D1 LIVE, one instance across 13 measurements and six observed DB
connections established after D1 deployment; these do not prove process
termination. External shipments remain uncertain after an interrupted request,
so HTTP 409 stays. Once two Vendors have rows for one allocation/provider, the
old unique index cannot be restored directly. D1 application recovery can
read the expanded schema but loses independent replacement creation; actual
Render recovery-artifact selectability is UNKNOWN. No rollback or historical
record rewrite was performed. No new development package is created for these
accepted limitations.

I06/T06 closure does not close U6, P04, I07–I10, S01/S02, remaining U1/U5
acceptance, U7–U10, Orders panel removal or FIN-BUG-003. This documentation
change performs no production operation.

## P04-U6-I07B — Centralized new outbound eligibility (local implementation)

The approved A/B/C tracking rule is implemented as a pure shipping-domain
assessment for frozen KARGONOMI allocations with confirmed absence of every
local execution. The Detail API carries that assessment to the Orders side
panel and Order Detail. Orders waits for selected Detail evidence; Detail
allows approved carrier-only creation and blocks an approved carrier-plus-number
pair. Both retain existing label, retry, role, Vendor, destination, terminal,
and integration boundaries. Legacy snapshots and unapproved combinations keep
their existing per-screen compatibility behavior. The backend preview and
locked new-create claim independently reject the approved pair before a new
claim or provider call. The claim uses a fresh allocation row read under lock;
tracking arriving after the durable claim is outside that guarantee.

Local validation in the isolated I07B worktree: frontend build, backend
typecheck and backend build passed; 133 focused policy/shipping tests,
647 Order Detail tests, 19 Detail API tests, 21 focused shipping/finance/label
tests, and 2 relevant mocked browser smokes passed. Backend smoke passed in
no-database mode. The existing disposable I06-D2 PostgreSQL suite, expanded to
13 tests, passed on PostgreSQL 16 and 18. An earlier combined Orders/Detail
run passed 836 tests before the final Fulfilled-state Detail guard was added;
its focused Detail suite was rerun afterward. No production query, shipment, Shopify call,
migration, or deployment was performed. GitHub CI and review remain pending;
I07, I08, I09, I10 and panel removal are not declared complete.

## P04-U6-I07C — Formal I07/T01/T07 closure preparation (2026-12-01)

**Status:** `I07_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS` is recorded
for the approved I07 scope after PR #111 passed CI and merged as
`83c30b8ded5cd0fa6b1f3655a6306eb6db42ccd0`. Main
baseline is `6e5dde2b4900927ae9558522feee43b0921a474e`, a normal two-parent
merge of implementation PR [#110](https://github.com/onurdpl/1vendor-dashboard/pull/110)
at head `8014fe843eeb4072473412dbc1fccf3db3285b2b`. PR #110 changed 19 files
and no Prisma schema or migration. Its [exact-head CI](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46612389736)
and the [post-merge CI](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46619973804)
both passed `build-and-test` and `postgres-18-finance`. The preceding I06
formal-closure PR #109 also passed both jobs in its [post-merge CI](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46525057171).

I07-A established the three Smart Label gaps; I07-A1 examined tracking-source
reality; I07-A2 selected the narrow deterministic domain design; I07-B
implemented and validated it. `backend/src/modules/shipping/shipping-action-eligibility.ts`
is a side-effect-free assessment of **new outbound Kargonomi creation**. Its
structured `assessment` (`available`, `unavailable`, `not_evaluated`), reason,
coverage and evidence fields distinguish approved results from outside-policy
and unloaded evidence. It is not a general authorization or shipment-action
engine. Route authorization, Vendor ownership and execution-time safeguards
remain in their existing services.

The rule covers only an allocation frozen to `KARGONOMI` with confirmed absence
of every local `ShipmentExecution` across all Vendors and providers. No carrier,
number or URL (A) and carrier alone (C) are *candidates*, subject to existing
guards. Carrier plus tracking number (B) blocks **new** creation regardless of
URL. All other tracking combinations, legacy null snapshots and allocations
with an execution retain prior compatibility behavior; complete Orders/Detail
parity outside A/B/C is not claimed. A historical owner-supplied authorized
read-only observation counted 177 allocations: 109 with no carrier/number/URL,
1 carrier-only, 0 number-only, 0 URL-only, 5 carrier-plus-number, 0 carrier-plus-URL,
0 number-plus-URL and 62 with all three. Frozen methods were 168 null,
9 `VENDOR_INTEGRATION`, 0 `KARGONOMI`. The carrier-only record had a historical
TRY_OTO `IN_TRANSIT` execution and null method. Four ACTIVE legacy allocations
had a Shopify fulfillment association without allocation tracking or local
execution; their original provenance is **UNKNOWN**. These historical counts
were not re-queried for closure and do not rule out future cases.

The authorized Detail read model checks allocation-wide execution existence
without revealing another Vendor's execution. Its additive
`newOutboundEligibility` field reaches the real mapper, Orders selected-order
side panel and standalone Order Detail. The mock runtime marks unverified
execution absence as not loaded. Orders waits for selected Detail evidence;
Detail no longer blocks approved C solely because a carrier is present. Both
block approved B while preserving current lifecycle, destination, role and
Vendor restrictions. A missing field from an older backend is unevaluated.
The Orders list still requests 101 rows to show 100, adds no per-row Detail
request, and gains no bulk labels or raw provider snapshots. No latency
benchmark was run; read assessment itself calls neither Shopify nor a provider.

Backend preview and the authoritative claim independently apply B. The claim
retains the order advisory lock, reads fresh allocation tracking under an
allocation row lock and rejects B before a new durable claim, Kargonomi call,
shipping cost or Shopify fulfillment sync. Same-Vendor reuse runs first;
I06-D2 previous-Vendor conflict and safe replacement rules remain. Existing
label opening, ordinary failed retry, Admin dry-run retry and provider refresh
retain their action-specific identities and safeguards. The locked-read
guarantee covers B evidence committed **before** that read. Tracking committed
after the claim is not atomically coordinated with the external provider call;
no transaction spans that call. The owner-confirmed intended flow remains
Kargonomi → SPORGYM → Shopify. No independent Shopify tracking-arrival policy,
external absence assumption or post-claim interruption was introduced.

I07-B local evidence: 133 policy/shipping foundation tests; 836 combined
Orders/Detail tests before the final Fulfilled-state Detail guard; 647 Detail
tests after that guard; 19 Detail API tests; 21 focused shipping/Finance/label
tests; disposable PostgreSQL 16 and 18 suites at 13/13 each; and 2 mocked
Chromium browser workflows passed. Frontend build, backend typecheck/build,
backend no-DB smoke and `git diff --check` passed. Runs overlap and are not
summed into a unique total. The no-DB smoke skipped database-backed webhook
processing; browser workflows were mocked, not live-provider tests. The CI
count gate was updated from 11 to 13 for the expanded PostgreSQL suite.

Owner-supplied direct Render evidence from workspace `1vendor-dashboard`
(`tea-d7vi40beo5us73eomqrg`) records backend service
`srv-d81h5a8sfn5c73a7g2p0` deployment
`dep-dc79f68ae00c73athqig` and frontend deployment
for service `srv-d81h233bc2fs7390gvpg`,
`dep-dc79f68ae00c73athqf0` as LIVE at merge SHA
`6e5dde2b4900927ae9558522feee43b0921a474e`, finishing at
2026-12-01T09:48:31.597982Z and 2026-12-01T09:47:44.499293Z respectively.
Previous backend `dep-dc6trde8bjmc739ci2f0` and frontend
`dep-dc6vahijnfac73e89pp0` were DEACTIVATED. This closure did **not**
independently query Render. Deployment proves neither a live A/B/C shipment
operation nor universal external-system atomicity. No migration was required.

**T01 acceptance mapping:** The shared decision is implemented for the
owner-approved *new outbound Kargonomi* A/B/C tracking scope in Detail read,
preview and claim, and both existing Smart Label surfaces consume it. Existing
label/retry/refresh decisions remain deliberately operation-specific. Direct
Orders row actions, batched list evidence and permanent panel-free presentation
remain I08/I09/I10 dependencies; T01 is not claimed as a universal action
engine. **T07 acceptance mapping:** the disposable PostgreSQL 16/18 tests
prove same-allocation/same-provider concurrent requests retain one claim and
one mocked provider invocation, with reuse of that execution; the added tests
also prove fresh B evidence between preview and claim creates no claim and no
provider call. Cancellation/refund/frozen and I06 identity regressions remain
in the existing test/CI gates. This is local database validation, not live
Kargonomi idempotency or production occurrence evidence.

I07 closure does not close U6, P04, I08–I10, S01/S02, remaining U1/U5
acceptance, U7–U10, Orders side-panel removal or FIN-BUG-003. Legacy behavior,
unapproved combinations and post-claim external timing remain documented
limitations. This I07C change is documentation only: no code, tests, schema,
CI, configuration, database, provider, Shopify or production operation.

## P04-U6-I08B — Orders-list shipment evidence foundation (local implementation)

From baseline `6e5dde2b4900927ae9558522feee43b0921a474e`, the Orders API now
enriches only the final returned page with allocation-wide execution presence,
the latest execution belonging to the current Vendor, stored-label presence,
and the existing I07 new-outbound assessment. No new-create permission or
provider policy is inferred from this read-side data. Previous-Vendor IDs and
label bodies are excluded. The real mapper carries the optional evidence;
older backend responses remain unevaluated. Mock fixtures report known
execution presence when a mock operation created it and otherwise report
not-loaded evidence. The reusable label identity check compares fresh authorized
Detail data with the selected allocation, Vendor, execution and session before
the existing opener can be used by I09. No row action was added, and the Orders
right panel remains.

On task-owned disposable PostgreSQL 16 and 18, one and 101 returned rows each
used 7 base list SQL statements plus 1 bounded evidence statement. A filtered
page scanning beyond 250 allocations used 14 base statements plus 1 evidence
statement for the two returned rows. The 101-row fixture serialized to 103,678
bytes versus 77,551 bytes without the new field, an increase of 26,127 bytes.
This is fixture evidence; production occurrence and latency are unknown. The
new list field performs no provider or Shopify call. Existing session logout
cache clearing, Vendor-scoped query keys, and selected-order context generation
remain unchanged. I09 still owns direct list actions, placement, feedback and
missing-field continuation; I10 owns panel removal and full-width layout.
Fresh local runs passed 56 focused list/mapper/mock/label tests, 931 Orders,
Order Detail, route, policy and session regressions, 223 connected shipping,
return and finance tests, and 131 additional Admin, Shopify, finance and
operational tests. The new disposable PostgreSQL suite passed 3/3 tests on
both major versions. Frontend and backend builds, backend typecheck, CI YAML
parse, no-database backend smoke, and `git diff --check` passed. These are separate runs with potentially
overlapping coverage, not one deduplicated test count. No production query,
provider call, migration or deployment was performed.

PR #111's I07C closure and Settlement Cancellation test recovery are merged
into main. I08's reconciled-head CI and merge acceptance are recorded in the
combined formal closure section below.

## P04-U6-I09B — Direct Orders Smart Label actions (local implementation)

At verified main `1e6aef344ddece9c33b9059acee0460f40552765`, the approved
Orders Actions cell now stacks equal-width **Create Label** or **Open Label**
above **Open detail**. A recognized missing-customer-field create error replaces
the direct action with **Complete Details**, which opens the existing Order
Detail correction form. The existing right panel and its actions remain for
I10. The approved `#ef8320` primary color was retained with white text at the
owner's direction; its measured 2.65:1 contrast is below the usual 4.5:1
small-text target and remains an accessibility limitation.

The small shared frontend presentation helper consumes I07's approved,
complete new-outbound assessment and I08's loaded execution evidence. Missing
or older-backend evidence yields no direct create action. Existing-label
opening re-reads Detail and verifies allocation, Vendor, execution and session
identity before using the existing label opener. Row action tokens, session
ownership, Vendor context and visible-row checks suppress stale completion,
duplicate clicks and label opening after context interruption. Creation uses
the existing shipment API and scoped list/detail invalidation. The correction
form requires explicit user submission; navigation alone does not retry or
create. No backend, API contract, provider, Shopify, finance, return, schema or
authorization logic changed.

Changed files: `src/lib/shipmentActionPresentation.ts` and its test,
`src/pages/OrdersPage.tsx` and its test, `src/pages/OrderDetailPage.tsx` and
its test, `src/styles.css`, and two focused Chromium specs under `tests/e2e/`.
Fresh final runs: 861/861 focused frontend tests, 58/58 connected
authorization/session/operational tests, and 9/9 Chromium browser tests passed;
`npm run build` and `git diff --check` passed. Chromium tests use isolated
mocked services, not live Kargonomi or Shopify. They cover direct creation,
async label opening, async create-and-open, technical popup failure feedback,
explicit correction submission, interrupted completion,
the preserved panel and narrow layout. Headless Chromium emitted a PDF popup
for a data label but did not render PDF content in the inspected popup; PDF
content display outside this test environment remains unverified. Screenshots
are written to Playwright's per-test `test-results/` output paths; the existing
CI artifact upload retains its separate sanitized finance-browser evidence,
not these I09 screenshots. The local mock browser inventory is 24/24 passing
with zero failures, retries or skips after I09's nine tests were included.
I09's subsequent exact-head CI and deployment acceptance are recorded in the
combined formal closure section below. I10 still owns
full panel-free parity, remaining U1/U5 acceptance, U7 navigation, U8 Back and
filter/page restoration, U9 unavailable/denied/error/stale-response boundaries,
and the Orders right-panel removal. No deployment or production operation was
performed during this local implementation.

## P04-U6-I08/I09 — Combined Formal Closure (2026-12-01)

**Proposed repository classifications:**
`I08_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS` and
`I09_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS`. These become formal
repository closures only after this documentation PR passes CI, is reviewed
and merges. This section does not close U6, P04 or the Orders right panel.

**I08 acceptance.** [PR #112](https://github.com/onurdpl/1vendor-dashboard/pull/112)
implemented final-returned-page-only shipment evidence with one bounded
parameterized SQL statement, allocation-wide execution presence, the latest
current-Vendor execution projection, stored-label presence and the existing
I07 assessment. The optional `shipmentActionEvidence` reaches the real mapper
and mock runtime; omission by an older backend remains **not loaded**, distinct
from confirmed absence, presence or no visible current-Vendor execution. List
rows include neither previous-Vendor execution identity nor label content.
The exact-label helper requires fresh authorized Detail data and matching
allocation, Vendor, execution and session. Read evidence alone does not grant
create permission. No provider policy or migration was added.

The original I08 head `1073227a1657d9f896031656b62d69121eb75488` passed
both required jobs in [CI 46646565348](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46646565348).
I08-B-R1 merged I07-C main into the branch; only the I07 closure documentation
and Settlement Cancellation test recovery came from that integration, with no
I08 application, contract, database-test or CI logic change. Reconciled head
`81fe894259e95cce36eb26609ea8389af4e27544` passed both jobs in
[CI 46665886493](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46665886493).
The two-parent merge `1e6aef344ddece9c33b9059acee0460f40552765`
has parents `83c30b8ded5cd0fa6b1f3655a6306eb6db42ccd0` and
`81fe894259e95cce36eb26609ea8389af4e27544`; both jobs passed in
[post-merge CI 46676794268](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46676794268).
Disposable PostgreSQL 16/18 fixtures measured 7 base plus 1 evidence SQL
statement for both one and 101 returned allocations, and 14 base plus 1
evidence statement for a filtered scan beyond 250 allocations. The 101-row
JSON grew from 77,551 to 103,678 bytes (+26,127). These are fixture
measurements, not production latency or occurrence evidence. The earlier
I08 section records separate, overlapping local test runs; they are not
summed into a unique total.

**I09 acceptance.** [PR #113](https://github.com/onurdpl/1vendor-dashboard/pull/113)
added vertically stacked equal-width Actions controls: direct **Create Label**,
direct **Open Label**, explicit **Complete Details** after recognized missing
fields, and neutral **Open detail**. The primary uses `#ef8320` with white text;
the outlined shipment action has a `#ef8320` border and `#a64b00` text. The
owner chose the exact primary orange despite its measured 2.65:1 white-text
contrast, below the usual 4.5:1 small-text target. The shared frontend
presentation helper consumes only I07's approved, complete A/B/C assessment
and I08's loaded evidence. Direct create uses the existing API and scoped
cache invalidation. Direct open re-reads authorized Detail and validates exact
allocation, Vendor, execution and session identity. Row-specific pending and
feedback, repeated-click protection and interrupted-context checks prevent an
old operation from automatically opening a label after a switch. Correction
requires explicit Detail navigation and user submission. Older-backend
omission does not manufacture an action. Existing panel and Detail
create/retry/refresh remain; no direct list retry or new backend contract was
introduced.

Original head `7ae9581362c921becaea9879a2f05687f98c34c1` failed
[CI 46696130688](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46696130688)
at an ambiguous B2 test selector: Vendor B appeared in the Orders header and
right-panel heading. R1 head `db1840905749512eba0dc63b178d500dac36d5bb`
scoped the assertion to the header and actual Vendor A/B table rows while
preserving exact create/retry identity, no-stale-label and stale-feedback
checks. The original failure did not reproduce locally; four independent
corrected targeted runs, the 26-case B2 group, six I09 row-action cases and
the 196-case Orders suite passed. [R1 CI 46713212378](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46713212378)
passed its main test step (5,248 passed, zero failed, 804 skipped), then
failed four browser tests at a machine-specific screenshot path. R2 head
`78258b979a9be8fc5725564374d69af068123700` moved all seven screenshots
to Playwright `testInfo.outputPath(...)` and updated the exact mock-browser
inventory gate from 15 to 24 while retaining zero failure, flaky and skip
requirements. Locally the four interrupted tests completed, nine connected
I09/label tests passed, the full mock suite passed 24/24, and a parallel repeat
passed 14/14. Docker was unavailable locally. R1/R2 changed no application
source. Retry artifact isolation was not empirically exercised.

The final I09 head passed both required jobs in
[CI 46719016541](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46719016541).
The two-parent merge `a5a1d8bf8a18d2d578e68ed09f3f8cbd854cb498`
has parents `1e6aef344ddece9c33b9059acee0460f40552765` and
`78258b979a9be8fc5725564374d69af068123700`; both jobs passed in
[post-merge CI 46726304798](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46726304798).
Both final Docker logs report 24 mock browser passes with zero failures,
flaky results or skips, followed by six separate finance browser passes and
six database post-checks with disposable database cleanup. These finance
smokes are not live production shipment or Shopify operations. The I09
screenshots are generated in portable per-test Playwright output folders;
the existing sanitized finance CI artifact upload does not retain them.

**Render and operational boundary.** Render workspace `1vendor-dashboard`
shows backend service `srv-d81h5a8sfn5c73a7g2p0` deployment
`dep-dc7e8scs728c73bnmd1g` LIVE at I08 merge
`1e6aef344ddece9c33b9059acee0460f40552765`, finished
2026-12-01T15:16:24.935676Z. Frontend service
`srv-d81h233bc2fs7390gvpg` deployment `dep-dc7humtg1s2s73b8kpeg`
is LIVE at I09 merge `a5a1d8bf8a18d2d578e68ed09f3f8cbd854cb498`,
finished 2026-12-01T19:27:02.569818Z. Its preceding I08 frontend deploy
`dep-dc7e8scs728c73bnmcu0` finished 2026-12-01T15:15:36.185905Z and is
now deactivated. The backend Render root is `backend`; the I09 merge changed
no backend application file. The deployed backend provides I08 evidence and
the I09 frontend consumes it without a new backend contract. Render deployment
identity does not prove a live provider operation. No production shipment
creation or label opening was performed for this acceptance. Headless Chromium
opened a PDF popup for data-label content, but its viewer content was not
verified. Browser-blocked null-return popup behavior remains unverified.

**I10 handoff and open work.** Panel removal still requires complete
panel-free information/action parity, remaining U1 authorization and U5
reassignment acceptance, U7 legacy order-target navigation, U8 Back and
list-state restoration, U9 loading/denied/unavailable/error/stale-response
boundaries, U10 full-width responsive layout, preservation of direct I09
actions and authorized Detail create/retry/refresh, cleanup of panel-only
state/requests, required click-time authorized Detail retrieval, connected
regressions and final panel-removal acceptance. The I07 narrow A/B/C policy,
I06 previous-Vendor identity rules, legacy null snapshots, unapproved tracking
combinations, historical retired-provider evidence, explicit provider
selection and post-claim external timing limits remain in force. S01/T14
Shopify existing-fulfillment tracking questions, S02/T15 tracking freshness
questions and FIN-BUG-003 remain open. I10-A is a separate read-only audit;
this closure does not begin it or authorize panel deletion.

## P04-U6-I10B — Panel-free full-width Orders implementation (local validation)

Baseline: `a5a1d8bf8a18d2d578e68ed09f3f8cbd854cb498` on `origin/main`.
PR #114 (I08/I09 documentation-only formal closure) was an open Draft at
head `8b280ec26c9c90fde21f37f608ce1a4f381f2fae` with successful exact-head
CI when this implementation began. It subsequently merged as
`8132b2aa0dd13fc28fb6366f0be97869b26280cb`; I10B reconciled that
documentation without changing its application implementation.

Owner decisions D1-B, D2-A and D3-A are implemented. The six-column Orders
list occupies the workspace width; the right panel, its selected-allocation
state, automatic selected Detail request, panel-local shipment create/retry,
feedback and obsolete panel styling are removed. A normal row is inert; only
**Open detail** navigates. Direct **Create Label**, **Open Label** and **Complete
Details** remain in the row with the I09 button styling, per-row pending token,
Vendor/session/allocation checks, scoped invalidation and fresh click-time
Detail read for Open Label. Detail create, retry, refresh, tracking, financial,
Shopify, Activity and read-only shipment presentations were not redesigned.

All eight existing query aliases (`orderId`, `shopifyOrderId`,
`sourceShopifyOrderId`, `shopifyOrderNumber`, `sourceShopifyOrderNumber`,
`orderNumber`, `id`, `order`) resolve through sequential, Vendor-scoped list
search across matching pages. Exact allocation identity is required; multiple
matching allocations do not produce an arbitrary redirect. Resolution replaces
the legacy URL entry, so Browser Back returns to the actual preceding page.
Missing, ambiguous and unauthorized targets share the existing generic
unavailable wording; request failures have a retry control. A stale response
cannot navigate after session or Vendor context changes. Normal Orders loading
no longer makes an automatic selected Detail GET; label opening still makes a
fresh authorized click-time Detail GET. The list continues to use I08's
bounded evidence field and does not add per-row requests.

The Orders list context lives in router history state, with an opaque in-memory
owner identity bound to the current session and Vendor. It includes workflow,
search, allocation/fulfillment/shipping filters, quick filter and page; the
current UI has no independent sort or page-size controls. Browser Back and the
explicit Detail **Back to orders** restore a valid context. Direct Detail
entries without one return to plain `/orders`. Vendor switching or session
change invalidates saved context without switching Vendor automatically. No
search text is placed into a URL or persistent storage.

Changed files: `src/pages/OrdersPage.tsx`, `src/pages/OrdersPage.test.tsx`,
`src/pages/OrderDetailPage.tsx`, `src/pages/OperationalDeepLinks.smoke.test.tsx`,
`src/lib/ordersListContext.ts`, `src/styles.css`,
`tests/e2e/i09-direct-actions.spec.ts`, `tests/e2e/operational-smoke.spec.ts`,
`scripts/ci/p5-06n-browser-shadow.sh`, and this progress file. Obsolete
Orders panel assertions were replaced by direct navigation, list-state,
shipment-action and isolation assertions; the existing Order Detail regression
suite remains the information and operational parity gate.

Fresh local validation: 745/745 connected mocked frontend tests across five
files; 27/27 local Chromium mock tests with zero failure, flaky or skip on the
final run; frontend TypeScript/Vite build and `git diff --check` passed.
Playwright screenshots use portable per-test output paths and are not committed.
The browser fixtures validate popup creation and label actions, not PDF viewer
content or real popup blocking. `docker` was not installed locally, so the
CI-equivalent Docker browser/database proof was not run. The local browser
result is mocked and does not establish production latency, Shopify, Kargonomi
or database behavior. Original I10B head
`0f4a1acd89a691292407af2143205bd896b96ad0` passed both required GitHub
CI jobs; the reconciled head requires its own CI. PR review, merge and deployment
acceptance remain pending; I10 and P04 are not formally closed. The approved
primary button remains `#ef8320` with white text, with the documented 2.65:1
contrast limitation.

### I10B-R1 main reconciliation and final review

PR #114 merged the I08/I09 documentation-only formal closure into main as
`8132b2aa0dd13fc28fb6366f0be97869b26280cb`, with parents
`a5a1d8bf8a18d2d578e68ed09f3f8cbd854cb498` and
`8b280ec26c9c90fde21f37f608ce1a4f381f2fae`. The I10 branch merged that
main normally. The only merge conflict was this progress file: the complete
I08/I09 closure above and the complete I10B record were kept in chronological
order. No I08/I09 application file changed in that merge. Both required jobs
passed in the PR #114 post-merge CI run `46789263096` and for the original
I10B head in CI run `46769012739`. The original I10B CI Docker log reports
27 mock browser passes with zero failures, flaky cases or skips, followed by
six separate Finance browser passes and six database post-checks.
Reconciled-head CI is a separate gate.

Final review reproduced one I10B list-context interruption defect: while
Detail was mounted, Vendor A → B → A could leave the in-memory Orders owner
unchanged and restore A's old search on return. A focused test failed on the
original I10B source and passed after `ordersListContext.ts` began invalidating
its owner on the existing Vendor-change event. This does not change session,
Vendor or shipment authorization. The review also confirmed the existing
Finance order-number fallback when its companion Shopify identifier is
unavailable; conflicting identifiers that resolve to different allocations
remain unavailable. Added cases cover consistent and repeated aliases and
ambiguity found on a later search page. A focused row-action regression also
confirms an interrupted A → B → A create cannot open a delayed label. The
source/API pagination contract uses stable `updatedAt`/ID ordering, finite
pages and sequential Vendor-scoped search; production latency remains UNKNOWN.

R1 changes beyond the reconciliation merge are limited to
`src/lib/ordersListContext.ts`, `src/pages/OrdersPage.test.tsx`, and this
progress entry. The final connected mocked frontend total is 751 tests across
the same five files after adding six Orders cases. The R1 local browser run
passed 26 of 27 cases; an unrelated Shipping configuration test timed out while
waiting for its conditional Integration Provider field, then passed when run
alone (1/1). The three I10 browser cases passed in the full run. TypeScript/Vite
build and diff checks passed. Exact-head GitHub CI remains the full browser
acceptance gate; I10/P04 remain open until later acceptance.

## P04 — I10 Final Acceptance and Combined Formal Closure (2026-12-02)

**Proposed classifications:** `I10_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS`
and `P04_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS`. They become formal
only after this single documentation PR passes CI, is reviewed and merges.
This entry does not authorize P05, another application change or deployment.

**Verified release.** `origin/main` is `085e6e391a975761a61224ba2b30697650d9dbae`,
the two-parent [PR #115](https://github.com/onurdpl/1vendor-dashboard/pull/115)
merge of `8132b2aa0dd13fc28fb6366f0be97869b26280cb` (I08/I09 closure main)
and `c7e65bf7196b46eaabb7b9c963843df2ef73174b` (I10 final head).
[PR #114](https://github.com/onurdpl/1vendor-dashboard/pull/114) merged the
I08/I09 documentation-only closure; both mandatory jobs passed in its
[post-merge CI](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46789263096).
The original I10 implementation `0f4a1acd89a691292407af2143205bd896b96ad0`
passed both jobs in [CI 46769012739](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46769012739).
Normal reconciliation commit `373e6385cc4b9c5ce3083cae0e4d89f1a64318a2`
merged the PR #114 main with no application-source change; the sole conflict
was this progress document, and both records were retained.

R1 reproduced an A → B → A Vendor interruption while Detail remained mounted:
the prior Orders search could be restored after returning to A. The focused
test failed on the original source and passed after the in-memory list owner
was invalidated on the existing Vendor-change event in
`src/lib/ordersListContext.ts`. This was a demonstrated context-restoration
defect, **not** a verified production data disclosure. A delayed label-opening
regression also protects the interrupted operation. The final head passed
`build-and-test` and `postgres-18-finance` in [CI 46830019982](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46830019982);
the exact merge commit passed both in [post-merge CI 46834713523](https://github.com/onurdpl/1vendor-dashboard/actions/runs/46834713523).
Both build-job logs show 27/27 Docker mock browser cases, zero browser failures,
flaky cases or skips, followed by six separate Finance browser passes and six
database post-checks with disposable database cleanup. The broad Vitest step
reported 5,118 passed and 804 conditionally skipped in each run; overlapping
runs are not summed as unique coverage. R1 local evidence remains 751/751
connected mocked frontend tests and a TypeScript/Vite build. Its full local
browser invocation was 26/27 with an unrelated Shipping configuration timeout;
that unchanged case passed alone (1/1), and all three I10 cases passed in the
full invocation. Docker was unavailable locally. No new application test or
build was run for this documentation closure.

**Deployment identity.** Render workspace `1vendor-dashboard` reports frontend
deployment `dep-dc7sn8kipgvc73dutrpg` LIVE at exact I10 merge
`085e6e391a975761a61224ba2b30697650d9dbae`, completed
2026-12-02T07:41:59.412168Z. Backend deployment
`dep-dc7e8scs728c73bnmd1g` is LIVE at I08 merge
`1e6aef344ddece9c33b9059acee0460f40552765`, completed
2026-12-01T15:16:24.935676Z. I09/I10 changed no backend application or
database contract; the deployed backend supplies the I08 list evidence consumed
by the frontend. Different deployment SHAs do not establish incompatibility.
Deployment identity is not proof of a live shipment or label workflow.

**I10 acceptance.** Owner decisions D1-B, D2-A and D3-A are in the merged
source. Normal Orders rows have no selection/navigation handler; **Open detail**
is the explicit normal Detail link. All eight legacy target aliases
(`orderId`, `shopifyOrderId`, `sourceShopifyOrderId`, `shopifyOrderNumber`,
`sourceShopifyOrderNumber`, `orderNumber`, `id`, `order`) resolve through
sequential Vendor-scoped list pages to one authorized allocation ID; different
or ambiguous allocation matches are unavailable. The existing Finance
order-number fallback remains. Legacy resolution replaces the URL history
entry, guards delayed Vendor/session responses and does not hydrate Detail per
row. Missing/denied/ambiguous targets use generic unavailable wording; request
failure has retry. Orders return context is bounded router history state with
an opaque in-memory session/Vendor owner, not persistent storage or a URL search
value. Workflow, search, filters, quick filter and page restore through Browser
Back/Forward and explicit **Back to orders** when context remains valid;
Vendor/session interruption invalidates it and never switches Vendor
automatically. Direct external Detail entry has the plain `/orders` fallback.

The right panel, selection-only semantics, automatic selected-order Detail GET,
panel-local mutations/feedback and right-column reservation are absent. The
six-column table fills the Orders workspace, with existing desktop/narrow
overflow, long-text containment, workflow tabs, filters and pagination.
Existing I09 **Create Label**, **Open Label**, **Complete Details** and **Open
detail** remain; Open Label still makes a fresh authorized click-time Detail
GET. Per-row pending protection, exact allocation/Vendor/execution/session
checks, interruption protection and scoped invalidation remain. Detail create,
existing-label open, retry, refresh, correction, tracking, diagnostics, Finance,
Shopify, Activity and reassignment surfaces remain under existing authorization.
No per-row Detail fan-out, direct list retry/refresh, bulk action, provider
policy or backend change was added. The primary button retains approved
`#ef8320` and white text, outlined shipment actions `#ef8320` border and
`#a64b00` text, and **Open detail** remains neutral. White-on-orange contrast
is 2.65:1; no WCAG text-contrast compliance is claimed.

### P04 U1–U10 final acceptance matrix

Original P04 evidence is distributed across the sections above, the
[U4 closure record](P04_U4_CLOSURE.md) and I10 tests. Historical delivery-time
“pending” wording is preserved; this matrix records merged-release acceptance.

| Requirement | Approved scope and merged evidence | Acceptance |
| --- | --- | --- |
| U1 | Admin/Vendor shipment mutation authorization and Support/Finance read boundary (B1); interrupted label context (B2); ACTIVE create/retry (B3); I09/I10 row actions retain guards. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |
| U2 | Admin historical Vendor Integration snapshot remains readable in Detail under terminal stories; U2 tests cover role isolation and no mutation. | ACCEPTED |
| U3 | Canonical refund-completion Activity uses only supplied event time; absent time remains undated. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |
| U4 | Native Activity identity, audience, cancellation, return, tracking and delivery corrections A1/B1/C1/D1/E1/F1–F4; formal U4 record and F5 no-change audit preserve provenance limits. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |
| U5 | Pending-reassignment Admin **Review allocation** guidance and existing ACTIVE mutation restrictions remain in Detail and surviving row actions. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |
| U6 | Frozen Vendor Integration protection and I01–I10 preserve panel-free shipment evidence, operations, ownership, authorization and Detail parity. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |
| U7 | Eight legacy aliases navigate directly to one authorized Detail allocation; pagination, conflict/unavailable handling and Finance fallback are tested. | ACCEPTED |
| U8 | Browser Back/Forward and explicit return restore valid workflow/search/filter/quick-filter/page state; R1 invalidates interrupted Vendor owner. | ACCEPTED |
| U9 | Loading, unavailable, denied, request-error/retry and delayed-context boundaries survive panel removal; denied/missing targets share generic wording. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |
| U10 | Panel-free six-column full-width Orders layout and desktop/narrow mock-browser coverage; approved styling retains known contrast limit. | ACCEPTED_WITH_DOCUMENTED_LIMITATIONS |

### P04-U6 I01–I10 consolidated status

| Stage | Accepted merged outcome | Status |
| --- | --- | --- |
| I01 | Vendor-scoped Orders cache invalidation and initiating context. | Accepted; existing scope limits retained. |
| I02 | Shipment result separated from label-opening outcome; shared safe opener. | Accepted; PDF viewer/blocking limits retained. |
| I03 | Retired-provider frontend operations removed, historical display preserved. | Accepted as part of I05/T13 closure. |
| I04 | Retired backend execution/configuration writes guarded; historical evidence retained. | Accepted as part of I05/T13 closure. |
| I05 | Explicit nullable/unconfigured provider and physical activation; no automatic replacement. | I05/T13 formally closed with documented limitations. |
| I06 | Vendor-scoped execution identity, reassignment safety and migration. | I06/T06 formally closed with documented limitations. |
| I07 | Narrow A/B/C new-outbound eligibility assessment and locked safeguards. | I07/T01/T07 formally closed with documented limitations. |
| I08 | Bounded final-page Orders evidence and older-backend compatibility. | `I08_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS` on main. |
| I09 | Direct row Create/Open/Complete Details and exact action context. | `I09_CLOSED_WITH_DOCUMENTED_OPERATIONAL_LIMITATIONS` on main. |
| I10 | Authorized direct navigation, safe list restoration and panel-free full-width Orders; PR #115 and exact-head/post-merge CI accepted. | Proposed formal closure in this PR. |

**Limits and handoff.** No live production shipment creation or label opening
was performed for this acceptance. Browser fixtures established PDF popup
creation, but PDF viewer content and actual browser-blocked null-return
behavior remain unverified; a null `window.open` result alone is not proof of
blocking. Production latency and occurrence of unusual shipment-evidence
combinations remain UNKNOWN. The 2.65:1 primary contrast remains an accepted
visual limitation. U4's `Shipment created` title/time does not prove physical
carrier handover. I07's A/B/C assessment is deliberately narrow; it does not
decide every legacy/tracking combination. These are documented operational or
verification limits, not evidence of an unimplemented approved P04 panel-removal
requirement. [Shopify discoveries](SHOPIFY_DISCOVERIES.md) leaves S01/T14
existing-fulfillment tracking and S02/T15 external tracking freshness open;
FIN-BUG-003 and other deferred operational work remain separate. The repository
progress record does not establish detailed requirements for the owner-supplied
future titles P05 Returns Full-width, P06 Cancelled Orders Screen, P07
Cancellation Operations Stage 2, P08 Trendyol-style Navigation and P09 General
UI Cleanup/Final Acceptance. No P05 work begins here.

## P05-I01 — Return scope consolidation and preservation baseline (2026-12-03)

This documentation-only planning record follows the completed P05 discovery
requests. It authorizes no implementation, migration, backfill, external
operation or historical interpretation. P04 Orders and Order Detail remain the
accepted baseline. Standalone P05-A01–A13 result artifacts (including A11B,
A11C and A12B) were not found in this repository; their detailed conclusions
are UNKNOWN here. The owner-supplied requirements and the P05-A14 result in
the task conversation are distinguished from committed source below.

### Existing system to preserve

Shopify Return request/lifecycle ingestion maps original order lines to Vendor
allocations; Return reads and actions retain allocation and actor checks.
Existing Kargonomi Return creation, receipt confirmation, local approval or
rejection, Support tickets, Returns and Return Detail, Orders/cancellation,
canonical Shopify refund ingestion, Finance ledger, commission, settlement
adjustments, Vendor debt, Product Panel inventory authority and Logo commission
invoices remain in place. These components are improvement boundaries, not
replacement candidates. The current Return review fields are shared by Admin
and Vendor; current refund ingestion remains monetary authority.

### Owner-approved P05 requirements

**Historical decision record, superseded in part by P05-I03C below (2026-12-04).**
The mandatory manual Admin approval and Admin-triggered refund in this paragraph
and sequence row 3 are no longer the approved future workflow. The shipping,
isolation, Finance-authority and panel-removal requirements remain in force.

Vendor and Admin need independent Return decisions, including separate
evaluation of different products in one Return. Vendor approval alone must not
start a refund. Admin controls final Shopify refund execution, limited to
eligible accepted products, and subsequent Return closure must follow verified
Shopify behavior. Both roles must see decisions and outcomes. One Return request
for products from one Vendor within an order receives SPORGYM-funded Return
shipping; subsequent separate Returns for that Vendor are customer-funded but
remain recordable, receivable, reviewable and refundable where eligible.
Vendors never pay Return shipping or have it deducted from balances or
settlements. Existing Finance/Settlement authority remains. The Returns right
panel is to be removed in favor of the existing full-page Return Detail flow.

### Verified technical and historical boundary

Committed `ReturnRecord` has one `vendorDecision`, reason and review time, with
no decision actor/role history. Shopify ReturnLineItem identity and requested
quantity are not persisted. Refund ingestion can select the latest matching
request by allocation/order/original line without an exact Shopify Return
identity. A delayed distinct Return request upsert can reset lifecycle/status
to requested and clear the local refund association: a source-confirmed safety
defect, with production occurrence UNKNOWN. Existing automatic and manual
Kargonomi Return creation do not assess the approved one-free-request
entitlement. Return payer and Return-linked actual expense are not established.
Overwritten historical decisions and exact historical item/entitlement facts
cannot be reconstructed from current records.

P05-A14 independently verified a read-only PostgreSQL 18.4 database connection
(`transaction_read_only=on`) at remote main
`e18cebc2bad06b6761f8bb5c1668b06339811cbd`: 55 Return records, 30 with
Shopify Return IDs representing 25 distinct Returns, 25 refund-only legacy
records, 30 records with refund links, seven with some shipment/label/tracking
evidence, eight receipt confirmations, five stored local approvals, three
Return records with active linked Support tickets, 29 RefundRecords and eight
SettlementRefundAdjustments. These are aggregate observations, not proof of
historical actor identity, label usage, shipping payer, free entitlement use,
or exact Return-to-refund attribution. No historical Vendor/Admin approval,
item quantity, payer, entitlement or association may be fabricated or
backfilled without a separate approved policy. Existing Return, refund,
shipment, Support, Finance, settlement and Logo records must remain readable.

### Bounded implementation sequence for owner review

| Unit | Preserve and exact improvement | Expected components and evidence | Gate and acceptance; exclusions |
| --- | --- | --- | --- |
| 1. Lifecycle preservation | Preserve webhook ingestion/refund authority; prevent a delayed request from clearing an existing refund link or reopening later canonical lifecycle state. | Return lifecycle ingestion and focused replay/order tests; source-confirmed upsert defect above. | Prove delayed/duplicate/out-of-order cases preserve stored later evidence without changing unrelated Shopify semantics. No replay or migration in this unit. |
| 2. Item evidence and independent decisions | Preserve allocation/Vendor checks, receipt, rejection reason and Support block; represent each verified product and separate Vendor/Admin decisions without promoting legacy shared decisions. | Existing Return models, Return service/API, Detail and safe disposable-database tests; current missing item identity/quantity and shared fields. | Owner must decide mixed decisions within one product's units, disagreement, amendments and legacy display. Verify deployed Shopify API/scopes and quantity evidence before external action. No historical backfill by inference. |
| 3. Admin refund and close | Preserve canonical refund ingestion, Finance and existing external-attempt protections; allow Admin-only execution for accepted eligible products, then close using verified Shopify contract. | Existing Shopify client/Return and refund services, API/Detail, canonical finance regressions. | Verify actual store API version, scopes, `returnProcess`, Return/refund relationships, restocking and idempotent retry behavior first. No second Finance writer, Vendor-triggered refund or unverified Shopify mutation. |
| 4. Return shipping entitlement | Preserve Kargonomi Return operations and outbound/return independence; add payer/entitlement assessment for approved free versus later customer-funded requests. | Existing Return shipping paths, historical evidence reads and Finance isolation tests. | Owner decisions required on consumption point, unused/failed/cancelled labels, customer-paid arrangement, physical grouping and historical handling. No automatic charge or Vendor deduction. |
| 5. Returns workspace | Preserve Return Detail and role-specific information/actions; remove the Returns right panel after direct navigation and full-page parity are verified. | Existing Returns/Return Detail screens, navigation and browser regressions. | Owner decision required on final tabs, columns, counters and actions. No Orders redesign or speculative UI behavior. |

The recommended first implementation unit is the narrow lifecycle preservation
guard in row 1 because its current overwrite behavior is source-confirmed and
can undermine later decision/refund history. Its acceptance requires a
test-first delayed-event reproduction, source-scoped correction and replay
regressions; it does not decide the future two-stage schema. Units 2–5 remain
proposals, not approved implementation packages.

### Open decisions and separate work

Mixed decisions across units of one product, Admin/Vendor disagreement,
decision amendments, rejected-item return shipping, attachments, new
notifications, Support review-block changes, entitlement consumption,
unused/failed/cancelled labels, customer-paid logistics, physical grouping,
historical entitlement, Shopify restocking, final Returns layout and new
accounting correction documents remain unresolved. FIN-BUG-007/008 remain
separate; FIN-BUG-003 is not reopened. No P05 implementation or formal closure
is claimed by this record.

## P05-I02A — delayed Return request evidence preservation (local validation, 2026-12-03)

The original `returns/request` upsert updated existing records with
`sourceShopifyRefundId: null`, `status: requested`,
`returnLifecycleStatus: requested`, fresh request timestamps and nullable
tracking fields. A distinct delayed request could therefore erase a later
refund association, regress local lifecycle state and replace stored tracking.
Production occurrence remains UNKNOWN. Three focused mocked cases for existing
approved, closed and refund-processed records failed against the original
implementation with those exact overwrites.

The existing-record update now leaves refund association, lifecycle/status and
request timestamps untouched. It retains existing tracking when the canonical
Return detail provides no replacement value. New-record creation still writes
its initial requested state, null refund link and request timestamps. Allocation
mapping, canonical closure persistence, receipt/review evidence and existing
Kargonomi auto-create assessment remain in their current paths. No Shopify
mutation, schema, Finance, Settlement or entitlement behavior was added.

Local validation: the six focused/connected mocked test files passed 83/83,
including the new three-case reproduction, initial-request creation,
reconciliation, return review, refund reconciliation, auto-cancel protection and
webhook persistence checks. Backend typecheck, backend build, frontend build and
`git diff --check` passed. This is a local commit on the existing P05 Draft PR
branch; combined-package push, GitHub CI, merge and deployment remain pending
owner authorization. The broader P05 decisions recorded above remain open.

## P05-I02C — source-verified lifecycle topic and tracking safety (local validation, 2026-12-03)

Official Shopify references and limitations are recorded in
[Shopify discoveries](SHOPIFY_DISCOVERIES.md#p05-i02c-official-lifecycle-evidence-and-application-boundary-2026-12-03).
Three focused mocked tests failed against the original lifecycle handler:
an obsolete approve topic overwrote a freshly observed CLOSED Return, an
obsolete close topic overwrote a freshly observed OPEN Return, and a matching
topic with absent Shopify tracking wrote nulls over stored provider tracking.

The lifecycle handler now recognizes only known, successful Shopify Admin
Return statuses that contradict the delivered topic. It marks that obsolete
delivery processed without changing Return operational status or invoking the
approved-return shipment assessment. This is an application-level inference
from a fresh canonical observation, not a Shopify-required general ordering
rule. Missing/failed/unknown-status reads continue through the existing topic
path. For a matching topic, absent Shopify tracking fields no longer clear
stored provider tracking; non-null tracking updates retain their existing
behavior. I02A request preservation and closure-observation version fencing
remain unchanged. No new refund, provider call, subscription or reconciliation
rank change was introduced.

Unresolved: local `processed` refund status versus a matching later Shopify
lifecycle status; legitimate reopening after a refund; whether the existing
reconciliation rank guard should admit reopening; conflicting non-null tracking;
and deployed API/scopes/subscriptions. No owner decision was made here.

Local validation: the six connected mocked suites passed 88/88 (including the
three original-source failing cases, unavailable-read preservation, I02A and
refund/review regressions). Backend typecheck, backend build, frontend build and
`git diff --check` passed. No live Shopify, provider or database operation was
run. The accumulated I01/I02 commits remain local pending combined-package
owner review and exact-head GitHub CI after an authorized push.

## P05-I03A — exact Return line identity and requested quantity (local validation, 2026-12-03)

Starting from merged P05-I01/I02 main `b30e90230e5f55afde932a69aad12c3a691d552b`, the existing Return detail query already read ReturnLineItem IDs but discarded requested quantity; `ReturnRecord` stored neither exact item ID nor requested Return quantity. Two nullable fields and one additive migration now retain those values only for a complete, unambiguous canonical 2026-01 item read. Repeated ingestion preserves evidence when the read is incomplete or ambiguous and rejects a conflicting persisted item identity. The existing original-order-line allocation mapping, lifecycle/refund protection, tracking, review, shipping and Finance paths remain unchanged.

Official 2026-01 field semantics and remaining API-version limits are recorded in `docs/SHOPIFY_DISCOVERIES.md`. Historical records are left null with no inferred quantity or backfill. Multiple ReturnLineItem IDs mapping to one existing local Return record still require a separately approved representation if per-item evidence is needed. Production occurrence and deployed API version are **UNKNOWN**. Local focused tests passed 27/27 and connected Return/reconciliation/refund tests passed 76/76; backend typecheck/build and frontend build passed. On disposable PostgreSQL 18, a baseline-schema push followed by the additive SQL succeeded and both new columns were nullable. PostgreSQL 16 and 18 bootstrap snapshots/manifests were refreshed through the additive migration using the repository's isolated catalog validation. The historical migration chain cannot replay from zero; no production migration was run. GitHub CI, push and merge remain outside this local unit.

## P05-I03C — approved Return automation and compatibility review (2026-12-04)

**Status:** owner-approved policy and architecture review only; automation is not implemented. Baseline: local I03A `eb250364fc3db7aababc3d016eccfb27a480563f`, main `b30e90230e5f55afde932a69aad12c3a691d552b`. The earlier I01 mandatory manual Admin approval/refund proposal and sequence row 3 above are **superseded** for new decisions. I02 protections and unreleased I03A evidence remain separate.

### Owner-approved rules K01–K07

| Rule | Approved boundary |
| --- | --- |
| K01 Receipt | Authorized Admin or Vendor may confirm receipt; receipt alone is neither acceptance nor refund. Existing permissions remain. |
| K02 Quantity | Products and units of one ReturnLineItem may differ in decision. Requested 3, accepted 2, rejected 1 permits refund only for eligible accepted 2. Never infer missing or historical quantities. |
| K03 Automation | Newly confirmed Vendor-accepted quantities are automatically approved and submitted for eligible Shopify refund, without manual Admin approval or refund button. Vendor-rejected quantities retain the mandatory reason and go to Admin; Admin acceptance initiates eligible refund, rejection does not. Only canonically verified successful Shopify monetary evidence drives existing Refund/Finance/Settlement/Vendor-debt processing, including commission/VAT reversals and Logo references. Local approval is not payment proof; system decisions must not be attributed to a human Admin. |
| K04 Immutability | Before confirmation, Vendor receives an irreversible-decision warning: acceptance names automatic refund processing, rejection names Admin review. Backend prevents amendment/overwrite after confirmation. Original Vendor decision/reason survive Admin review. Exact UI, Admin amendment policy and duplicate-response semantics are undecided. |
| K05 Support | Existing active Return-linked OPEN, IN_REVIEW and WAITING_FOR_VENDOR tickets block both roles' accept/reject actions; resolved/closed tickets release the block. No mandatory ticket, new status/type or notification policy. |
| K06 Reassignment | Owner excludes Vendor reassignment after shipment during Return operation as an intended business scenario; technical enforcement is assessed separately. No allocation-policy change; preserve Vendor isolation. |
| K07 History | Preserve historical decisions, reasons and timestamps without inferring Admin/Vendor actor, replaying decisions or triggering automatic refunds. Automation applies only to newly submitted decisions. Historical presentation remains undecided. |

The approved one-free-Return-shipment entitlement per original order/Vendor, SPORGYM funding for the first eligible shipment, customer funding for later separate Returns, no Vendor shipping charge, full-page Return Detail direction and Returns right-panel removal remain. Entitlement timing, payment implementation and final layout are undecided here.

### Source compatibility and required boundaries

`backend/prisma/schema.prisma:1357` has one `ReturnRecord` decision, reason and review time. I03A added nullable scalar `sourceShopifyReturnLineItemGid` and `requestedReturnQuantity`; `backend/src/modules/shopify/return-lifecycle-ingestion.service.ts:240-323` stores them only for a complete, unambiguous single-item mapping. Several ReturnLineItem IDs can map to one original-order-line record. One scalar decision cannot express accepted 2/rejected 1, distinct items or separate Vendor/Admin evidence. **MISSING_REQUIRED_CAPABILITY:** durable item-and-quantity identity, immutable Vendor decision, separate Admin review and exact accepted/refunded quantity tracking. Adding only another scalar decision is insufficient. A child item/decision relation supports relational constraints and audit but needs migration and reader/writer changes; structured per-item fields on ReturnRecord could reduce relations but need explicit uniqueness, query, concurrency and replay guarantees. No model is selected.

`backend/src/modules/returns/returns.service.ts:1292-1435` shares receipt/review endpoints and decision fields across Admin/Vendor. It checks receipt, terminal refund, rejection reason and active Support tickets before an unconditional record update. Routes and current-Vendor scope exist; immutable per-quantity confirmation, actor lineage and write-time concurrency/Support revalidation do not. This is a source-confirmed **gap for the newly approved policy**, not a production incident. K06 is owner policy; current-allocation checks exist, but a universal post-shipment reassignment prohibition across all paths was not established here.

`OperationalJob`/lease fields (`backend/prisma/schema.prisma:2618`) and `OutboundShopifyRefundAttempt` are reusable *patterns*. Existing Admin order-refund execution (`backend/src/modules/orders/orders.routes.ts:478-560`, `orders.service.ts:3087-3130`) is cancellation-oriented, rejects Return evidence or uses full allocation quantities, and cannot directly execute a Return refund. Return-specific durable accepted-quantity work identity, claim, canonical re-read, uncertain-outcome recovery and external-attempt linkage are needed before activation. Exact scheduling, retry and Shopify mutation sequence remain undecided. Existing canonical `backend/src/modules/shopify/refund-ingestion.service.ts:790-1425` verifies monetary transactions and writes RefundRecord, ledger, adjustments/debt; it must remain the sole Finance writer. Its latest matching Return request association at lines 1146-1177 can be ambiguous for repeated Returns on an original order line. Exact Return/item attribution and quantity/amount reconciliation require further design. `backend/src/modules/finance/settlement-return-hold.service.ts:29-55` allocation-wide refund-impact behavior remains FIN-RISK-001, a **potential** partial-Return hold issue, not a confirmed production defect. Product Panel inventory remains external authority; disposition/restocking needs clarification before Shopify mutation. Return Detail, list filters, guidance and real/mock API DTOs still consume a single shared decision and need scoped adaptation after the identity model is approved.

### Sixteen safety scenarios (source review, no execution)

`R` = current receipt/review, current-Vendor and Support checks in returns.service; `F` = canonical monetary ingestion and refund uniqueness; `J` = existing cancellation-job/attempt patterns, not a Return executor. Production occurrence is **UNKNOWN** for all scenarios.

| # / scenario | Verified reuse | Missing boundary; consequence | Classification / clarification |
| --- | --- | --- | --- |
| 1 Entire Return accepted | R; F | No immutable quantity decision or Return-specific refund executor; acceptance cannot safely pay | Missing capability; mutation/amount required |
| 2 Some products rejected | R reason/Support | Shared decision loses item separation; wrong units could be refunded | Missing capability; item representation |
| 3 Same item 2 accepted, 1 rejected | I03A quantity when unambiguous | Scalar decision cannot express split/residual; overrefund risk | Missing capability; quantity ledger |
| 4 Admin accepts rejected units | R Admin access | Original Vendor evidence and Admin review need separate lineage; duplicate refund risk | Missing capability; Admin amendment rule undecided |
| 5 Duplicate confirmation | R record ID; F refund uniqueness | No immutable decision claim/response contract; duplicate external submission possible | Potential risk; duplicate response undecided |
| 6 Backend restart | J lease/retry pattern | No Return refund job/attempt; accepted work may be lost | Missing capability; durable execution |
| 7 Shopify receives request, local timeout | J pattern; F canonical read | No Return uncertain-outcome reconciliation; blind retry could double refund | Potential risk; store retry behavior UNKNOWN |
| 8 Shopify rejects request | R record; F rejects noncanonical money | No Return attempt error state/recovery; accepted units may remain unpaid | Missing capability; error handling UNKNOWN |
| 9 Shopify completes before response | F transaction gate | Correlation to exact decision required before retry | Potential risk; attribution UNKNOWN |
| 10 External Admin refund first | F canonical ingestion | Must reread refundable quantity/ownership; duplicate payment risk | Potential risk; external ordering UNKNOWN |
| 11 Late/out-of-order refund webhook | I02A/I02C; F idempotency | Decision-to-refund attribution and monotonic quantity absent | Potential risk; association design |
| 12 Concurrent quantities | R prechecks; F refund identity | No per-item claim/quantity lock; total may exceed refundable | Potential risk; PostgreSQL/Shopify proof |
| 13 Support-ticket race | R active-ticket check | Precheck and decision update not one guarded atomic boundary | Potential risk; write-time lock/recheck |
| 14 Settlement pending/approved/paid | F adjustments and paid-Vendor debt | FIN-RISK-001 partial hold interaction needs proof; no second Finance writer | Potential risk; Finance regressions |
| 15 Historical shared decision | K07; stored fields | Actor/quantity unknown; replay fabricates authority/payment | Owner forbids replay; presentation undecided |
| 16 Missing item ID/quantity | I03A complete-only read | No safe selected-quantity mutation; preserve evidence and fail closed | Missing capability; canonical recovery |

### Minimum safe implementation sequence (proposal, not authorization)

1. Decide and prove durable per-ReturnLineItem/quantity representation, actor lineage, old-record compatibility and immutable Vendor write boundary. Current scalar fields cannot satisfy K02/K04.
2. Add scoped API/Detail confirmation and Admin rejected-quantity review with K01/K05/current-Vendor checks; test double-submit, Support and reassignment races on disposable PostgreSQL before external execution.
3. Design Return-specific durable execution/attempt reconciliation, canonical pre-submit quantity/money checks and uncertain-outcome handling. Keep canonical refund ingestion the only Finance writer; prove partial settlement/debt behavior.
4. After store-specific Shopify scopes, partial processing, disposition, closure, association and retry questions are resolved, activate automatic accepted-quantity submission with controlled verification and connected Finance/Support/UI regressions. Shipping entitlement and panel removal stay separate.

**Open owner/technical decisions:** item/decision representation; Admin amendment and duplicate-confirmation semantics; historical presentation; rejected-product physical handling and Product Panel restocking; Shopify processing/removal/closure sequence and uncertain outcomes; exact Return-specific Finance association in repeated Returns. This review chooses no mutation, retry schedule, notification or inventory rule. No tests, CI, provider calls or production queries were run.

## P05-I04B — item and decision persistence foundation (local, 2026-12-04)

I04A Option B is approved for the **persistence foundation only**. Existing `ReturnRecord` IDs, I03A scalar evidence, receipt/review routes, lifecycle ingestion, canonical refund ingestion, Finance and screens remain unchanged. The additive models are `ReturnItemEvidence` (one exact Shopify ReturnLineItem GID, original order-line ID and requested quantity under a ReturnRecord), `ReturnDecisionSubmission` (confirmed actor/role, optional Vendor context, timestamp and scoped submission key), and `ReturnDecisionLine` (item, accepted/rejected positive quantity, optional reason and same-item/Return reference to an original Vendor rejection). Current order identity is single-store: `ShopifyOrder.sourceShopifyOrderId` is globally unique and ReturnRecord has no shop-domain column, so the exact ReturnLineItem GID is globally unique in the current database scope. Future multi-store support would require a separately designed shop key.

The database enforces positive requested/decision quantities, item GID uniqueness, submission-key uniqueness per Return, role/Vendor-context shape, an original-order-line match to the parent ReturnRecord, parent/item/submission composite foreign keys, same-item Admin review reference, immutable item identity, frozen requested quantity after a decision, and append-only confirmed submissions/decision lines via UPDATE/DELETE rejection. The reference does **not** by itself prove the referenced line was a Vendor rejection; that, mandatory Vendor rejection reason, exact actor authorization, canonical item ownership, aggregate quantity caps, Support status revalidation, concurrency locking and duplicate-response semantics remain future service obligations. The new tables are empty on migration; historical shared decisions are never promoted to new submissions or refund work. They do not authorize any automatic refund.

Compatibility: the migration adds only tables, an enum, indexes, constraints and triggers, with no ReturnRecord rewrite/backfill. Older readers can ignore the tables, but an older review writer can bypass their future protections; do not activate the new workflow during mixed-version overlap or roll back to an old writer after new decisions exist without a compatibility plan. The existing PostgreSQL 16/18 bootstrap snapshots/manifests must reflect the additive schema. I04B validation and local commit are recorded in its final report; no production migration or Shopify mutation is part of this unit. Shopify operational UNKNOWNs in `docs/SHOPIFY_DISCOVERIES.md` remain open. Next stage: guarded decision service/API and UI with transactional quantity and Support checks, separately authorized.

Local validation of the final migration: Prisma schema validation/client generation, backend typecheck/build and frontend build passed. Existing connected mocked Return/reconciliation/refund suites passed 147/147 before the final constraint-name-only migration correction; no production service code changed. On fresh disposable PostgreSQL 16.15 and 18.3, the repository bootstrap refresh and fresh bootstrap passed, and the focused direct database suite passed 16/16 on each. A disposable PostgreSQL 18 historical-snapshot upgrade retained a populated ReturnRecord decision/reason and left both new evidence tables empty. Prisma's schema diff on the final PostgreSQL 18 database showed no new Return-model drift; unrelated existing diff entries remain outside I04B. The focused PostgreSQL test currently requires an explicitly marked disposable local database and is not yet wired into GitHub CI; combined-package CI has not run. No production data was queried or changed.

## P05-I04C — authoritative item evidence and guarded internal decisions (local, 2026-12-04)

The existing `returns/request` canonical Shopify detail mapping now writes `ReturnItemEvidence` only from a complete `2026-01` direct ReturnLineItem page with exact GIDs, original order-line identities and positive requested quantities. Multiple ReturnLineItem IDs can belong to the same existing ReturnRecord. Incomplete pages, missing values and fallback identities do not create decision evidence. A previously stored item with conflicting ownership or a complete later page missing a stored identity needs attention; an authoritative quantity change is permitted only before a decision, as enforced by I04B's trigger. The I03A scalar path remains unchanged for existing callers. The deployed Shopify API version is UNKNOWN, so live availability of this evidence is unverified.

`confirmReturnDecisionEvidence` is an internal service with no production route. It validates the persisted actor role, current Vendor membership and restriction, current allocation owner and order-line mapping, receipt, existing terminal refunded state, active Return-linked Support tickets, exact item identity, positive quantity, rejection reason and aggregate Vendor/Admin quantity caps. It rejects historical shared decisions and records append-only Vendor and Admin submissions separately, requiring Admin references to an original same-item Vendor rejection. It does not create refund work, Finance records or Shopify mutations. A Return row lock serializes submissions for the same Return; Vendor, actor and membership rows are locked during authorization; PostgreSQL `SupportTicket` and `RefundRecord` SHARE locks make concurrent ticket and refund writes complete before the decision checks or wait until the decision commits. These global write locks may cause contention or deadlock aborts and must be reviewed before activation. Existing auto-cancel candidate and related-Return checks recognize new Vendor submissions; canonical reconciliation recognizes them as protected local state. The auto-cancel external Shopify call still has a cross-module race after its local check, so activation requires a separately designed final cancellation/decision coordination gate. No new workflow is active.

The owner confirmed the P05 UI direction: redesign Returns and full-page Return Detail toward Trendyol marketplace operational workflows and remove the Returns right-side panel. Existing navigation, Vendor context and cross-screen links must be preserved. Final tabs, columns, actions and visual layout require actual UI comparison and owner approval. No UI change is part of I04C; P05 cannot close before that approved scope is completed. Submission completeness, Admin amendment and duplicate-response semantics remain open. No automatic refund executor, historical backfill, provider operation or deployment is included.

Local validation: the committed I04B baseline rerun passed 147/147 connected mocked tests; a populated PostgreSQL 18 pre-I04B snapshot retained its historical Return decision/reason after the final migration, with all three new tables empty and all three immutability triggers present. I04C's connected mocked suites passed 154/154. The new guarded-service PostgreSQL suite passed 19/19 on each disposable PostgreSQL 16.15 and 18.3 database after the repository's fresh bootstrap. Backend typecheck/build, frontend build and diff checks passed. The PostgreSQL suite is local-only until a separately approved CI gate; no live Shopify, refund or Finance operation was exercised.

## P05-I04F — Return cancellation coordination persistence (local, 2026-12-04)

I04D-A01 found that a broad Return table lock unnecessarily serializes independent Vendor/Return work; no numerical Vendor capacity limit is approved. I04D-A02 found a reachable conflict between abandoned-Return automatic cancellation and receipt/decision work for the same canonical Shopify Return. I04E approved independent-operation concurrency with coordination at the canonical Shopify Return identity. The existing abandoned-Return cancellation and its Finance purpose remain active, with existing timing, locks and guards unchanged in I04F. The Returns UI remains scoped to the separately approved Trendyol-oriented redesign; this unit makes no UI change.

I04F adds `ShopifyReturnOperationControl` keyed by normalized `(shopDomain, sourceShopifyReturnGid)`, `ShopifyReturnCancellationAttempt` with generation, preparation/submission/resolution times and separate request outcome versus observed Shopify state, and append-only `ReturnPhysicalArrivalEvidence` linked to the local Return, canonical Return control, optional attempt and actor. A partial unique index prevents more than one PREPARED, SUBMITTING or RECONCILIATION_REQUIRED attempt per control. Composite foreign keys reject mismatched local Return/GID/control/attempt associations. Multiple local ReturnRecords may share the same control. Existing ReturnRecord receipt/review fields, ReturnItemEvidence, ReturnDecisionSubmission, ReturnDecisionLine, refund records and Finance evidence are neither rewritten nor backfilled. Physical arrival option A records a physical fact without operational receipt, decision, refund authorization, reopening or replacement Return creation.

This is persistence only: no service creates a claim or arrival record, coordinates existing writers, executes `returnCancel`, schedules recovery or automatically retries. Future services must enforce actor authority, canonical ownership, legal state transitions and reconciliation before any external submission. Older writers can ignore these new tables, but are not safe to run alongside **activated** durable claims; activation and rollback require a later compatibility gate. The current database has single-shop historical ReturnRecord identity without a shop-domain column, so the control is shop-scoped while a historical ReturnRecord cannot independently prove a cross-shop association. No new multi-shop behavior is claimed.

Shopify's 2026-01 contract documents Return lookup, `CANCELED`, eligible `returnCancel`, `returns/cancel`, and new Return creation only from currently eligible fulfillment items. Webhook delivery is not guaranteed. Cancellation request idempotency, exact repeated-cancel response, lost-response outcome, in-flight timeout, strict read-after-write behavior, whether OPEN proves non-execution, a safe automatic retry and a maximum proof wait remain UNKNOWN. A canonical CANCELED observation establishes Return state, not request attribution. A prior Render check observed configured, requested and effective Shopify API version `2026-01`; this was **not reverified live in I04F**. See `docs/SHOPIFY_DISCOVERIES.md` for source links and version distinction.

I04F local validation: Prisma schema validation and client generation passed. PostgreSQL 16.15 and 18.3 bootstrap refresh and fresh bootstrap passed with the additive migration; focused I04F direct-database tests passed 4/4 on each version. The I04B direct-database suite passed 16/16 and I04C guarded-service direct-database suite passed 19/19 on PostgreSQL 16. A populated PostgreSQL 18 pre-I04F snapshot retained its Return ID, receipt/review timestamps, decision and reason byte-for-byte after applying the new SQL. Connected mocked Return, auto-cancel, refund and reconciliation tests passed 152/152; two database suites in that mocked run were intentionally skipped and then separately executed. Backend typecheck/build and frontend build passed. No live Shopify request, production database query, cancellation execution or CI run was performed. The new direct-database suite is local-only until a separately approved CI gate. I04F is awaiting owner review; I04G and workflow activation remain separate.

## P05-I04G — narrow Return decision coordination (local, 2026-12-05)

The internal, still unexposed I04C decision service now coordinates without its `SupportTicket`/`RefundRecord` table SHARE locks or its exclusive Vendor-row lock. Independent Vendor work and independent local Returns must remain concurrent; there is no numerical Vendor capacity limit. The current single-shop `SHOPIFY_SHOP_DOMAIN` is normalized using the existing webhook normalization. A decision requires the verified `shopify_return_request` source and canonical Return GID, then creates the I04F `(shopDomain, Return GID)` control on first use and holds its row `FOR SHARE`. This is a shared boundary for later exclusive cancellation coordination, not an active cancellation claim. Two local records with the same canonical Return GID share the control. Initial concurrent creation of a missing control can briefly wait on its unique key; steady-state shared reads are compatible.

Lock order for a decision is: shared Vendor-authorization transaction advisory gate; shared Shopify Return control; allocation `FOR SHARE`; local ReturnRecord `FOR UPDATE`; then exact allocation-line, actor and membership checks. The Vendor gate uses a namespaced 64-bit PostgreSQL hash of the Vendor ID; decision readers share it, and the Vendor status writer takes its exclusive counterpart before updating status. Actor `User` and `UserVendorAccess` row `FOR SHARE` checks still protect against concurrent updates/deletion; allocation `FOR SHARE` conflicts with ownership changes. The same Return row serializes competing quantity decisions. Existing immutable item/decision constraints, aggregate quantity caps, Admin review lineage and duplicate submission key remain unchanged. Advisory hash collision is a theoretical source of unrelated contention, not a configured capacity limit.

Participating writers: Return-linked Support creation takes allocation `FOR SHARE`, ReturnRecord `FOR UPDATE`, then rechecks ownership before inserting; Return-linked status/reopening and Admin reply paths take the same Return boundary before ticket changes. Non-Return tickets do not take these locks. Canonical refund ingestion retains its original economic Vendor `FOR UPDATE` and takes each affected allocation `FOR NO KEY UPDATE`, in stable allocation-ID order, before creating Return/refund evidence. The decision's allocation `FOR SHARE` conflicts with that insertion boundary, but independent allocations do not. Existing lifecycle/reconciliation ReturnRecord updates already conflict with the same local Return row; the status-only update of an existing RefundRecord does not require a new insertion gate. Existing Finance Vendor locks, refund ledger authority and Settlement behavior remain unchanged. The old abandoned-Return auto-cancel executor and its Finance purpose remain unchanged; its external Shopify race is still an I04H activation blocker.

This is not a production decision endpoint. A mixed deployment with a new decision writer and an older Support/refund/status writer could bypass the narrow protocol; do not activate decision confirmation until participating writers are deployed together and verified. No transaction is held across a Shopify call. Physical arrival option A remains separate evidence with no operational receipt, decision, refund or replacement Return effect. The Trendyol-oriented Returns UI redesign is separate. Shopify 2026-01 observations and the cancellation retry UNKNOWNs in `docs/SHOPIFY_DISCOVERIES.md` remain unchanged.

I04G local verification: focused guarded-decision service tests passed 28/28 on each disposable PostgreSQL 16.15 and 18.3 database. The tests showed independent same-Vendor and cross-Vendor decisions, independent local Returns sharing an allocation and canonical Return, participating Support creation/status, refund insertion coordination, authorization changes, and no global Support/Refund table lock wait. `pg_locks`, `pg_stat_activity` and `pg_blocking_pids` were used for lock observations. The existing I04B persistence suite passed 16/16 and I04F control suite passed 4/4 on each PostgreSQL version before the final test adjustment; connected mocked Return, Support, Vendor, refund, cancellation and Settlement suites passed 380/380. Prisma validation, backend typecheck/build, frontend build and `git diff --check` passed. Full A01 before/after latency distributions were unavailable because its standalone measurement artifact is not in this checkout; these local probes do not establish production throughput. The Support-reply atomicity PostgreSQL suite requires a separate dedicated test port and was not rerun here. No production query, live provider call, CI run or push occurred.

I04G-V02 validation recovery: the Support reply atomicity suite was run on new dedicated disposable PostgreSQL 16 and 18 clusters. Its old test barrier intercepted the root client's direct ticket update, but I04G moved the status write inside a transaction. The barrier now intercepts that transaction's actual ticket update after the write and before commit, retaining the blocked-writer and persisted-state assertions. Each database passed 9/9 tests, including the two previously failing cases. The existing actual canonical refund-ingestion and Settlement PostgreSQL suite passed 79/79 on each version; connected mocked Support/refund/Vendor suites passed 99/99. Actual decision-versus-refund service overlap tests and the required mixed-service workload have not yet been completed. The combined package has not been pushed or accepted for release; I04H and the documented Shopify cancellation uncertainty remain open.

I04G-V03A-01 combined fixture: the existing actual refund-ingestion/Finance PostgreSQL fixture now also creates synthetic, exact-item, received Return evidence and an authorized Vendor decision actor; it can create independent Vendors and allocations in the same disposable database. Four focused tests invoke the real Return decision and canonical refund services and verify persisted decision quantity, canonical refund record and Finance ledger evidence. Test-only PostgreSQL triggers pause each service after its relevant write and before transaction commit on an advisory lock held by a separate connection; `pg_blocking_pids` confirms the barrier was reached. The trigger and lock are released and cleaned up in test cleanup. PostgreSQL 16 and 18 each passed 4/4 focused tests; the filter left 79 existing tests unrun in each focused invocation. A subsequent complete run passed 83/83 on each version with zero skips. This validates fixture infrastructure only. The V03A concurrency matrix, mixed-service workload, release gate and I04H remain open; no production provider operation or push occurred.

I04G-V03A-02 independent-service validation found a same-Vendor lock dependency on both disposable PostgreSQL 16 and 18. Different-Vendor decision/refund overlap and two decisions during an unrelated held refund passed. Same-Vendor separate-allocation tests failed in both directions: with a held decision, canonical refund ingestion waited at economic Vendor `FOR UPDATE`; with a held refund, a decision waited while inserting `ReturnDecisionSubmission` with its Vendor foreign key. `pg_stat_activity` and `pg_blocking_pids` showed transaction-ID waits against the held service transaction, not the removed table SHARE locks. The held service was paused by a test-only advisory trigger; the test gate was released in cleanup. This is a confirmed concurrency limitation for independent allocations. The economic Vendor lock remains necessary for existing Finance consistency; no production lock change is authorized by V03A-02. The complete affected PostgreSQL suite ran on each version with 86 pass, 2 fail and 0 skip. The two failures are the same-Vendor independence assertions; a financial lock correction requires separate authorization and validation. V03A-03, V03A acceptance and release remain open.
