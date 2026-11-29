# Render Production Migration Strategy

## Purpose

Define the safest production migration strategy for the backend Render web service when Render shell access is unavailable.

The backend uses Prisma and stores migrations under:

```text
backend/prisma/migrations/
```

The current schema changes that need production migration include:

- `20260516123000_add_return_reason_note`
- `20260516133000_add_return_tracking_fields`

## Repo Findings

- This is a monorepo:
  - root package: frontend/Vite commands and wrapper backend scripts
  - `backend/`: Fastify backend, Prisma schema, migrations, backend package lock
- There is no `render.yaml`, Dockerfile, or Procfile in the repo.
- Render service commands are therefore configured in the Render dashboard, not version-controlled here.
- The backend compiles TypeScript from `backend/src` to `backend/dist`.
- The production server entrypoint is:

```bash
node backend/dist/server.js
```

- Before this change, the backend package did not expose a production `start` script or a production migration script.
- The repo already had:
  - root `backend:db:migrate` -> backend `db:migrate`
  - backend `db:migrate` -> `prisma migrate dev`
- `prisma migrate dev` is not production-safe.
- Production must use:

```bash
prisma migrate deploy
```

## Added Stable Scripts

Root scripts:

```bash
npm run backend:start
npm run backend:db:deploy
```

Backend scripts:

```bash
npm --prefix backend run start
npm --prefix backend run db:deploy
```

These resolve to:

```bash
node dist/server.js
prisma migrate deploy
```

## Established Databases And Fresh Database Bootstrap

Production and every other established database must continue to use the normal migration deployment command:

```bash
npm run backend:db:deploy
```

Do not replace this command with the fresh database bootstrap.

For a genuinely new, empty PostgreSQL database only, run:

```bash
npm run backend:db:bootstrap:fresh
```

The fresh bootstrap validates that the target database is empty, validates the maintained schema snapshot, baseline manifest, and checksums, applies the snapshot, records the manifest's historical baseline migrations as applied, and then runs normal forward migration deployment. The command fails closed when these checks fail.

**Do not run fresh bootstrap against an existing or non-empty database.** The script rejects detected application objects and Prisma migration history before applying the snapshot, but operators must still treat it as a fresh-environment-only command.

This separate path is required because the historical migration chain cannot be replayed cleanly from zero: `20260513191500_add_operational_signals` references `PayoutBatch` before `20260513230000_add_payout_batch_preparation` creates it. Do not edit, reorder, squash, delete, or otherwise rewrite historical migration files to repair fresh-environment creation.

The maintained baseline files are:

- `backend/prisma/bootstrap/current-schema.sql`
- `backend/prisma/bootstrap/baseline-manifest.json`

Whenever `backend/prisma/schema.prisma` or its migrations change, refresh the baseline with PostgreSQL **16 server and client** tooling on an isolated local database server:

```bash
BOOTSTRAP_REFRESH_DATABASE_URL='postgresql://USER:PASSWORD@127.0.0.1:PORT/postgres?schema=public' \
  npm run backend:db:bootstrap:refresh
```

The refresh command creates disposable databases, reconstructs the previous baseline, restores the one proven pre-cutoff partial index from its immutable historical migration, applies remaining migrations, verifies the PostgreSQL catalog, and generates a normalized native `pg_dump --schema-only` snapshot. It independently regenerates the result and verifies a fresh restore before writing tracked artifacts. The manifest records the latest represented migration, migration-file checksum, target Prisma schema checksum, snapshot checksum, and semantic catalog fingerprint. The separate `backend:db:bootstrap:check` command regenerates and compares without changing tracked files; CI runs it against PostgreSQL 16.

`prisma migrate diff --from-empty --to-schema-datamodel` alone is **not** a supported baseline generator: it omits migration-only partial indexes, CHECK constraints, functions, and triggers. Historical migrations remain immutable. Raw migration replay from migration one is not the supported fresh path. Existing databases continue to use `backend:db:deploy`, not fresh bootstrap.

Restoring an existing production backup is not fresh bootstrap: restore the backup and continue with normal migration deployment. Fresh bootstrap is appropriate in disaster recovery only when the recovery plan intentionally creates a truly empty replacement database and restores or reconstructs application data separately.

## Recommended Render Commands

Use these on the backend web service, not the frontend static service.

### Build Command

If the Render backend service root directory is the repository root:

```bash
npm ci && npm --prefix backend ci && npm run backend:db:generate && npm run backend:build
```

If the Render backend service root directory is `backend`:

```bash
npm ci && npm run db:generate && npm run build
```

Do not run production database migrations during the build command. Build commands should compile artifacts and generate Prisma Client, not mutate the production database.

### Pre-Deploy Command: Preferred

Use Render's backend service Pre-Deploy Command when available:

```bash
npm run backend:db:deploy
```

If the Render backend service root directory is `backend`:

```bash
npm run db:deploy
```

This is the safest Render path because the migration runs after build and before the new backend version receives traffic.

Render's deploy flow runs build, then pre-deploy, then start. Render documents pre-deploy commands as the recommended place for database migrations. If the pre-deploy command fails, the deploy fails and the previous successful service version keeps running.

### Start Command

If the Render backend service root directory is the repository root:

```bash
npm run backend:start
```

If the Render backend service root directory is `backend`:

```bash
npm run start
```

## Fallback If Pre-Deploy Command Is Unavailable

If the Render plan/service type does not support Pre-Deploy Command and shell access is unavailable, the safest fallback is to run migrations before backend startup:

Repository root service:

```bash
npm run backend:db:deploy && npm run backend:start
```

Backend-root service:

```bash
npm run db:deploy && npm run start
```

This is acceptable but less clean than a pre-deploy command:

- `prisma migrate deploy` is designed to be idempotent and applies only pending migrations.
- Repeated restarts should not reapply completed migrations.
- Startup depends on database availability.
- If migration fails, the backend instance does not start.

Use this fallback only when pre-deploy is unavailable.

## Why Not Run Migrations Locally

Do not copy Render production `DATABASE_URL` into a local terminal just to run migrations.

Running from Render ensures:

- the command uses the same production environment as the backend
- secrets stay in Render
- deployment logs capture the migration output
- operators do not leak production credentials into local shell history

## Why Not Use `backend:db:migrate`

Do not use:

```bash
npm run backend:db:migrate
```

That runs:

```bash
prisma migrate dev
```

`migrate dev` is intended for local development. It can create migrations and perform development-only checks. Production deploys should use `migrate deploy`.

## Rollback Risks

Current migrations are additive nullable columns:

- `ReturnRecord.returnReasonNote`
- `ReturnRecord.returnCarrierName`
- `ReturnRecord.returnTrackingNumber`
- `ReturnRecord.returnTrackingUrl`

These are backward-compatible with the previous backend because older code ignores extra nullable columns.

Rollback considerations:

- Rolling back code after these migrations is low risk.
- Dropping the columns is not recommended unless an approved database rollback is required because it removes captured return reason/tracking data.
- Prisma migration rollback is not automatic; rollback would require an explicit SQL change.

## Startup Failure Risks

Possible failures:

- `DATABASE_URL` missing or pointed at the wrong database
- Prisma migration drift or failed migration state
- production database unavailable
- migration SQL error

Behavior:

- With Pre-Deploy Command: deploy fails before new code receives traffic; prior successful deploy remains active.
- With startup fallback: backend process fails to start until the migration issue is resolved.

Stop conditions:

- Prisma reports drift
- Prisma reports a failed migration
- `migrate deploy` attempts an unexpected migration
- Render environment variables are missing or unexpectedly changed

## Verification

After deploy:

```bash
export BACKEND_URL="https://vendor-dashboard-backend-398h.onrender.com"

curl -sS "$BACKEND_URL/health"
curl -sS "$BACKEND_URL/version"
curl -sS "$BACKEND_URL/health/db"
```

Expected:

- `/health` returns `{ "ok": true }`
- `/version` returns `service: "vendor-dashboard-backend"` and `nodeEnv: "production"`
- `/health/db` returns connected status

Then verify Returns UI fields:

- existing/new return reasons render when backfilled or ingested
- return shipment card appears only when Shopify provides carrier/tracking
- no refund/order/shipment status behavior changes

## Recommended Final Render Backend Configuration

For backend service rooted at repository root:

```text
Build Command:
npm ci && npm --prefix backend ci && npm run backend:db:generate && npm run backend:build

Pre-Deploy Command:
npm run backend:db:deploy

Start Command:
npm run backend:start
```

For backend service rooted at `backend`:

```text
Build Command:
npm ci && npm run db:generate && npm run build

Pre-Deploy Command:
npm run db:deploy

Start Command:
npm run start
```

Fallback without Pre-Deploy Command:

```text
Start Command:
npm run backend:db:deploy && npm run backend:start
```

or, if rooted at `backend`:

```text
Start Command:
npm run db:deploy && npm run start
```

## I05-B staged provider compatibility — no physical activation

I05-B prepares `VendorShippingConfig.preferredProvider` as nullable/no-default in the
Prisma application model and generated client. Its physical PostgreSQL column remains
`NOT NULL DEFAULT 'HEPSIJET'`. This intentional staged distinction is not a request to
run `db push`, generate/apply a nullability migration, or change production data.
Existing migrations and both physical bootstrap SQL snapshots remain unchanged.
Both manifests are refreshed using the existing PostgreSQL-native refresh command;
only their Prisma source checksum changes. Catalog and snapshot checks remain intact.

The complete B writer avoids automatic providers, rejects explicit null clearing,
preserves omissions and protects legacy automatic Kargonomi transitions with the
scoped explicit-selection contract documented in API_CONTRACTS.md. It uses locked
update/create rather than an upsert whose unused nullable create arm can violate
old NOT NULL constraints. First-time unconfigured creation temporarily returns 409.
The column metadata check uses the active connection schema; repository bootstrap
and acceptance URLs explicitly use `schema=public`, which is verified before test DDL.
Missing/unreadable activation evidence never selects a fallback provider.

A later, separately authorized I05-C removes the physical default/NOT NULL and
updates physical snapshots. Schema expansion itself is the first possible null-write
boundary, including unknown external writers. No C migration is included in B.

Both Render services auto-deploy on main; CI does not gate those deployments by
itself. B must not be merged/deployed without owner release review: I04 processes
still serving requests during overlap lack the new guard. No write freeze or
stale-client risk acceptance has been established. The response capability protects
fresh forms, not arbitrary downgrade after a prepared response is cached.

Before C: exact B CI must pass, both B service SHAs/readiness must be verified,
incompatible instances must be proven retired (live deployment status is insufficient),
relevant runtime readers/writers must be identified, and an available policy-compatible
B recovery artifact must be verified. B was tested against expanded disposable PG16/
PG18 databases, including its unchanged migration tree; actual Render rollback remains
unverified. I04 and reader-only legacy writers are not safe post-activation rollback
targets. Never rewrite nulls into a provider, delete rows, restore NOT NULL by conversion,
or assume forward-only recovery is accepted. No deployment is authorized by B delivery.

## I05-C — prepared physical provider activation (not production authorization)

Baseline: merged I05-B `d38cac793f430e59ffd19b8abe42d788c134aa16`;
post-merge run `46298577319`, both required jobs successful. Migration
`20261129120000_activate_nullable_shipping_provider/migration.sql` contains only:

```sql
ALTER TABLE "VendorShippingConfig"
  ALTER COLUMN "preferredProvider" DROP DEFAULT,
  ALTER COLUMN "preferredProvider" DROP NOT NULL;
```

The Prisma model/client and application runtime were prepared in B and are unchanged.
Native PG16/PG18 refresh regenerated the two SQL snapshots and manifests. Each SQL
snapshot changes one column definition; manifests add C to the 136-migration baseline
and update generated snapshot/catalog/migration hashes. No enum, historical record,
foreign key, index, outbound-pair constraint or other physical object changes.

The focused disposable migration suite restores exact merged B artifacts using B's
own bootstrap, verifies its native catalog/135-entry history, populates synthetic
provider/warehouse/allocation/shipment/return/refund/cost/ledger records, and invokes
actual candidate `prisma migrate deploy`. It compares counts and SHA-256 fingerprints
for all 91 application tables, every non-target native catalog object and B's complete
migration rows. PG18's named preferred-provider NOT NULL constraint is the sole extra
native constraint removed. Fresh C bootstraps match migrated B catalogs and migration
names/checksums/completion on both majors. No migration history is rewritten.

B's 37-case suite retains both strict and expanded behavior: only its verified empty
private clone is temporarily made strict before fixtures are inserted; its shared C
template and populated null rows are never contracted. Both existing CI jobs retain
37 B and 10 I04 exact-inventory checks, proof/cluster/version checks and guarded cleanup.
They additionally require all 3 focused migration assertions on separate empty owned
DBs; an immutable bounded Git fetch supplies exact B bootstrap artifacts. No new CI job.

Local validation: PG16.15 and PG18.3 populated migration 3 PASS each; B 37 and I04 10
PASS each; fresh/native catalog/history comparisons PASS. Exact merged B source with
its freshly generated pinned 6.19.3 client passed 10 real authenticated API recovery
checks on each actually migrated populated DB; B's unchanged migration deploy retained
C and existing null rows. B return regressions: 50 PASS. These checks do not establish
Render rollback artifact retention or selectability.

**Release gate:** this package is preparation only. Both Render services auto-deploy
main and backend pre-deploy runs `npm run db:deploy`; merging C would activate the
production migration. Separate owner activation authorization is required, along
with old incompatible process retirement proof, conclusive deployed application-role
metadata visibility and an available selectable policy-compatible B recovery artifact.
No production access/migration/deployment was performed here. Roll back application
only to a verified null-capable artifact while leaving the DB expanded. Do not delete
or convert nulls, restore NOT NULL, select a replacement provider, or roll back to I04.
I05 production acceptance and T13 remain OPEN; CI/merge/release acceptance is separate.
