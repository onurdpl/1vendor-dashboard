# Browser Smoke Tests

This suite adds a small Playwright browser layer for runtime regressions that unit tests can miss: login bootstrapping, deep-link selection, support replies, vendor switching, and expired-session redirects.

## Run

```bash
npm run smoke:browser
```

The Playwright config owns two Vite servers with separate mock and real HTTP
transport modes. See the portable population contract below; no manual server
startup or evidence-folder preparation is required.

If Chromium is not installed locally yet, run:

```bash
npx playwright install chromium
```

## Scope

The 27 mock-mode cases use stable mock data. The 39 guarded HTTP-fixture cases
exercise real frontend transport with intercepted synthetic responses. They do not use a real backend or PostgreSQL, call Shopify, mutate payout/refund/shipment behavior, or depend on production identifiers.

Covered flows:

- Login and dashboard bootstrap without an Unauthorized flash.
- Finance linked order navigation into the selected Orders workspace row.
- Return detail linked order navigation.
- Vendor support ticket reply thread.
- Vendor communication inbox and linked support context.
- Admin vendor switching without stale cross-vendor selection.
- Expired-session redirect with destination restoration.

## Real-backend Financial Correction smokes

The REVIEW vendor-credit, DRAFT vendor-deduction, PAID vendor-deduction, zero-net
acknowledgement, approved-settlement/no-payout vendor-deduction, and controlled Settlement Replacement smokes use
normal Admin login, a built Vite frontend, a real local backend, and separate disposable
PostgreSQL 16 databases.
They are separate from the
frontend-only `npm run smoke:browser` command.

Ensure PostgreSQL 16 is running locally, ports 4000 and 5173 are free, and Chromium is
installed. Then run:

```bash
BROWSER_SMOKE_ALLOW_LOCAL_DB=1 npm run smoke:browser:real
```

The runner connects to the local `postgres` maintenance database (override only with
`BROWSER_SMOKE_ADMIN_DATABASE_URL=postgresql://<local-user>@localhost/postgres` using local
credentials if needed; the hostname must be `localhost`), creates a uniquely named
`vendor_dashboard_browser_smoke_*` database for each scenario, runs the canonical fresh
bootstrap, seeds a real Argon2id Admin and the scenario's persisted finance fixture,
and verifies canonical eligibility before opening Chromium. REVIEW, DRAFT, PAID, zero-net,
and approved-settlement/no-payout run
sequentially, never sharing a database. For each scenario the runner starts backend and
frontend with explicit local-only integration settings, verifies the applied result,
and drops only the database it created even if the test fails.
The Admin logs in through `/login`; no cookie or auth bypass is injected. The runner
does not inherit Shopify, Sopyo, bank/provider, or production database settings or
require production provider credentials.

The REVIEW browser test covers an eligible `VENDOR_CREDIT`: it requires an Admin
reason and an initially unchecked EFT-not-sent attestation before the dedicated REVIEW
correction POST. It confirms the unavailable-credit message is absent, the correction
is applied, the original REVIEW payout is cancelled, and no replacement payout is
created automatically. The attestation is a UI control, not verification of external
bank/EFT state.

The DRAFT browser test covers an eligible `VENDOR_DEDUCTION`: it requires an Admin reason
but explicitly verifies that no EFT-not-sent attestation appears. It observes the real
DRAFT correction POST and verifies that the original unpaid DRAFT payout is cancelled,
one deduction with approved coverage is created, no correction-linked vendor debt is
created, and no replacement payout is created automatically.

The PAID browser test covers an eligible `VENDOR_DEDUCTION`: it requires an Admin reason
but no EFT-not-sent attestation. It observes the real PAID correction POST and verifies
that the historical PAID payout and approved settlement remain unchanged, a separate
correction-linked vendor debt is created, the payout is not cancelled, and no replacement
payout is created automatically.

The zero-net browser test covers a real Admin acknowledgement of an eligible TRY
preview with no vendor monetary effect. It requires no Admin reason or EFT attestation.
The DB post-check verifies one acknowledgement and one baseline claim, with no monetary
correction authority, credit, deduction, vendor debt, correction settlement or payout
effect, new payout, or new settlement. The original SALE/REFUND ledgers and accepted/
incoming evidence remain unchanged. PAID credit, DRAFT credit,
and REVIEW deduction routes are not covered here.

The approved-settlement/no-payout browser test covers an eligible
`VENDOR_DEDUCTION`: it requires an Admin reason but no EFT-not-sent attestation.
It observes the real correction POST and verifies that the historical approved
settlement remains unchanged, one deduction with active approved coverage is
created, no vendor debt or payout is created, and no replacement payout is
created automatically.

GitHub CI uses the pinned Playwright Linux image and non-root Chromium sandbox
through `scripts/ci/p5-06n-browser-shadow.sh` in `build-and-test`. Its six default
backend-backed scenarios also include controlled Settlement Replacement. The
runner verifies database cleanup and preserves sanitized login diagnostics and
standalone Chromium evidence, plus verified browser campaign summaries, with
three-day artifact retention. It does not publish raw authentication traces.

## PR119 portable browser CI populations

`npm run smoke:browser` discovers 66 cases (63 inherited, two WP5 and one WP6) in two non-overlapping
Playwright projects: `mock` (27 cases, mock frontend on 127.0.0.1:5173) and
`guarded-http` (39 cases in finance-overview.spec.ts, real frontend transport on
127.0.0.1:5174 with synthetic intercepted HTTP). Both servers use strict ports,
are owned by Playwright, and cannot reuse a manually running server. Browser
contexts and storage remain isolated. The existing egress guard remains active.
Neither population runs financial writers or calls live providers.

Seven retained synthetic inputs live in `tests/e2e/fixtures/finance`; their
original publication names and SHA-256 identities are recorded in
`provenance.json`. Screenshots and request records use each test's Playwright
output directory. No Finance publication folder or evidence environment variable
is required. Historical before-correction reproduction switches are not used by
the acceptance suite.

`node scripts/ci/verify-browser-inventory.mjs --fixtures` verifies input hashes.
Use `npx playwright test --list --reporter=json > discovery.json`, followed by
`node scripts/ci/verify-browser-inventory.mjs --list discovery.json`, to verify
all original file/title/project identities. A JSON execution report is checked
with `--results report.json [verified-summary.json]`; missing, duplicated or
unexpected identities, errors, skipped cases, retries and flaky passes fail the
gate. Retries are disabled. The inventory is an explicit coverage contract,
not a reason to omit a future authorized test.

The pinned Docker runner executes two clean full campaigns. Each executes all
66 frontend cases and then all six existing backend-backed financial smokes,
including their database post-checks and disposable database cleanup. The
backend-backed harness and its financial assertions remain unchanged. Verified
per-campaign summaries and existing sanitized diagnostics are retained by CI.
Local Chromium acceptance does not establish pinned Linux/Docker acceptance;
final acceptance requires both complete campaigns and the existing PG16/PG18
GitHub jobs at the published head. No merge, deployment or financial activation
is authorized by this test-infrastructure change.


## Combined WP5/WP6 reader gate

Both required GitHub jobs run `node scripts/ci/wp5-wp6-read-model.mjs` in addition to their retained financial matrices and two clean Docker browser campaigns. The runner requires `WP56_ADMIN_DATABASE_URL` (explicit loopback `/postgres` maintenance connection), `WP56_POSTGRES_MAJOR` (16 or 18) and optional `WP56_ARTIFACT_DIR` (default Playwright-compatible test-results directory). These are test infrastructure settings, not application runtime controls.

Each invocation creates a uniquely named disposable database, verifies cluster identity, owner and a random database provenance marker, uses the existing snapshot/bootstrap and unchanged migration identities, and runs all WP5 payment-history and WP6 search/date PostgreSQL cases by namespace. Both namespaces must contain only successful selected cases; filtered unrelated suites are not counted as acceptance. Actual identities, case results and independently verified database cleanup are retained as CI artifacts. The initial local runner failures and corrected results belong to the combined publication, not suppressed test outcomes.

The combined browser harness waits for the existing Vendor selector shell before choosing its role-specific control. Exact related-source navigation first opens its existing disclosure and uses matching typed synthetic source identities. No production timing, financial assertion, retry or timeout policy changed.


## 01C compatible payment regression

The existing settlement-payment-compatible real scenario includes a signed historical refund, a partial target application, zero closure and the original TRY 900 payment. Inspect eligibility in both Admin entry points and the source balance with the actual roles. The independent database check covers one finalized 500-minor application against 880, a 380 residual, zero-net closure and the original payment cancellation and recorded EFT evidence. The two clean Docker campaigns retain their existing gates.
