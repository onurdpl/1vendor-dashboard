import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Prisma, PrismaClient } from '../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
import { catalogFingerprint } from '../backend/scripts/bootstrap-catalog.mjs';

const url = process.env.TEST_DATABASE_URL?.trim();
const baseline = 'd38cac793f430e59ffd19b8abe42d788c134aa16';
const activation = '603505b87bb504250fb7f9d9045ce52aba3f72df';
const migration = '20261129120000_activate_nullable_shipping_provider';
const laterMigration = '20261130180000_vendor_scoped_shipment_execution_identity';
const financeMigrations = [
  '20261209180000_settlement_owned_monetary_applications',
  '20261209181000_target_correction_carry_forward_route',
  '20261209182000_target_correction_direction_guard',
  '20261209200000_settlement_payment_allocations',
  '20261210120000_direct_refund_monetary_application',
];
const root = process.cwd();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

describe.skipIf(!url).sequential('I05-C populated B migration on disposable PostgreSQL', () => {
  let db: PrismaClient;
  let archivedB: string;
  let archivedC: string;
  let major: number;
  let manifest: { catalog: { sha256: string }; baselineMigrations: string[] };
  let original: Record<string, { count: number; sha256: string }>;
  let oldLedger: unknown[];
  let originalCatalog: Awaited<ReturnType<typeof catalogFingerprint>>;
  const prefix = `i05c-${process.pid}-`;

  function run(script: string, args: string[] = [], cwd = root) {
    return execFileSync(process.execPath, [script, ...args], {
      cwd, env: { ...process.env, DATABASE_URL: url, CHECKPOINT_DISABLE: '1' },
      encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024,
    });
  }
  // Adapt only executable tooling in task-owned archives. Frozen schemas,
  // snapshots, migrations and manifests remain byte-identical historical evidence.
  function configureArchivedPrisma7(directory: string, bootstrap = false) {
    const backend = path.join(directory, 'backend');
    const schema = readFileSync(path.join(backend, 'prisma/schema.prisma'), 'utf8');
    expect(schema).toContain('url      = env("DATABASE_URL")');
    writeFileSync(path.join(backend, 'prisma/ci-runtime-schema.prisma'),
      schema.replace('  url      = env("DATABASE_URL")\n', ''));
    writeFileSync(path.join(backend, 'prisma.ci.config.ts'), [
      "import { defineConfig } from 'prisma/config';",
      "export default defineConfig({schema:'prisma/ci-runtime-schema.prisma',",
      "migrations:{path:'prisma/migrations'},datasource:{url:process.env.DATABASE_URL}});",
    ].join('\n'));
    if (!bootstrap) return;
    const script = path.join(backend, 'scripts/bootstrap-fresh-database.mjs');
    let source = readFileSync(script, 'utf8');
    const constructor = /new PrismaClient\(\{\s*datasources: \{\s*db: \{\s*url: databaseUrl,?\s*\},?\s*\},?\s*\}\)/;
    expect(source.match(constructor)).not.toBeNull();
    source = source.replace("import { PrismaClient } from '@prisma/client';",
      "import { PrismaClient } from '@prisma/client';\nimport { PrismaPg } from '@prisma/adapter-pg';")
      .replace(constructor, 'new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl, max: 1 }) })');
    const versionGuard = 'prismaPackage.version !== manifest.generatedBy?.prismaVersion';
    expect(source).toContain(versionGuard);
    source = source.replace(versionGuard,
      `(${versionGuard} && !(prismaPackage.version === '7.10.1' && manifest.generatedBy?.prismaVersion === '6.19.3'))`);
    const cliBoundary = 'function runPrisma(arguments_, label) {';
    expect(source).toContain(cliBoundary);
    source = source.replace(cliBoundary, cliBoundary + `
      const schemaOption = arguments_.indexOf('--schema');
      if (schemaOption >= 0) arguments_.splice(schemaOption, 2);
      arguments_.push('--config', path.join(backendDirectory, 'prisma.ci.config.ts'));
    `);
    writeFileSync(script, source);
  }

  async function physical() {
    const [column] = await db.$queryRaw<Array<{ is_nullable: string; column_default: string | null }>>`
      SELECT is_nullable, column_default FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'VendorShippingConfig' AND column_name = 'preferredProvider'`;
    return column;
  }
  async function records() {
    const tables = await db.$queryRaw<Array<{ name: string }>>`
      SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`;
    const result: typeof original = {};
    for (const { name } of tables) {
      const rows = await db.$queryRawUnsafe<Array<{ row: string }>>(`SELECT to_jsonb(t)::text AS row FROM public."${name.replaceAll('"', '""')}" t ORDER BY to_jsonb(t)::text`);
      result[name] = { count: rows.length, sha256: hash(JSON.stringify(rows)) };
    }
    return result;
  }

  beforeAll(async () => {
    const target = new URL(url!);
    if (process.env.I05C_TEST_DATABASE_ISOLATED !== '1' || target.protocol !== 'postgresql:' ||
        target.hostname !== '127.0.0.1' || !target.port || !target.username ||
        !/^vendor_dashboard_i05c_[a-z0-9_]+$/.test(target.pathname.slice(1)) ||
        target.searchParams.size !== 1 || target.searchParams.get('schema') !== 'public') {
      throw new Error('I05-C requires a dedicated empty loopback vendor_dashboard_i05c_* database.');
    }
    expect(Prisma.prismaVersion.client).toBe('7.10.1');
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
    const [identity] = await db.$queryRaw<Array<{ name: string; user: string; owner: string; version: number;
      schema: string; cluster: string; comment: string | null }>>`
      SELECT current_database() AS name, current_user AS "user", pg_get_userbyid(datdba) AS owner,
        current_setting('server_version_num')::integer AS version, current_schema() AS schema,
        (pg_control_system()).system_identifier::text AS cluster, shobj_description(oid, 'pg_database') AS comment
      FROM pg_database WHERE datname = current_database()`;
    expect(identity).toMatchObject({ name: target.pathname.slice(1), user: decodeURIComponent(target.username),
      owner: decodeURIComponent(target.username), schema: 'public' });
    major = Math.floor(identity.version / 10000);
    expect([16, 18]).toContain(major);
    expect(major).toBe(Number(process.env.FIN_AUTO_CI_PG_MAJOR));
    expect(identity.cluster).toBe(process.env.FIN_AUTO_CI_CLUSTER_ID);
    expect(process.env.FIN_AUTO_CI_DB_PROOF).toMatch(/^[a-f0-9]{64}$/);
    expect(identity.comment).toBe(`fin-auto-ci:${process.env.FIN_AUTO_CI_DB_PROOF}`);
    expect(await db.$queryRaw`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`).toEqual([]);

    // Restore the exact merged B artifacts through B's own verified bootstrap.
    // No migration ledger is deleted, edited or manually reversed for this fixture.
    expect(execFileSync('git', ['rev-parse', `${baseline}^{commit}`], { cwd: root, encoding: 'utf8' }).trim()).toBe(baseline);
    archivedB = mkdtempSync(path.join(tmpdir(), 'sporgym-i05c-baseline-'));
    const archive = execFileSync('git', ['archive', baseline, 'backend/prisma', 'backend/scripts'], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', archivedB], { input: archive });
    symlinkSync(path.join(root, 'backend/node_modules'), path.join(archivedB, 'backend/node_modules'), 'dir');
    // Freeze the migration tree at the merged C boundary. Later migrations
    // are verified separately against the current bootstrap manifest.
    expect(execFileSync('git', ['rev-parse', `${activation}^{commit}`], { cwd: root, encoding: 'utf8' }).trim()).toBe(activation);
    archivedC = mkdtempSync(path.join(tmpdir(), 'sporgym-i05c-activation-'));
    const activationArchive = execFileSync('git', ['archive', activation, 'backend/prisma'], { cwd: root, maxBuffer: 16 * 1024 * 1024 });
    execFileSync('tar', ['-xf', '-', '-C', archivedC], { input: activationArchive });
    symlinkSync(path.join(root, 'backend/node_modules'), path.join(archivedC, 'backend/node_modules'), 'dir');
    const suffix = major === 16 ? '' : '.pg18';
    manifest = JSON.parse(readFileSync(path.join(archivedB, `backend/prisma/bootstrap/baseline-manifest${suffix}.json`), 'utf8'));
    configureArchivedPrisma7(archivedB, true);
    configureArchivedPrisma7(archivedC);
    run(path.join(archivedB, 'backend/scripts/bootstrap-fresh-database.mjs'));
    originalCatalog = await catalogFingerprint(db);
    expect(originalCatalog.sha256).toBe(manifest.catalog.sha256);
    expect(await physical()).toMatchObject({ is_nullable: 'NO' });
    expect((await physical()).column_default).toContain('HEPSIJET');
    oldLedger = await db.$queryRaw`SELECT * FROM "_prisma_migrations" ORDER BY migration_name`;
    expect(oldLedger.map((row: any) => row.migration_name)).toEqual(manifest.baselineMigrations);

    for (const provider of ['KARGONOMI', 'HEPSIJET', 'TRY_OTO', 'NAVLUNGO'] as const) {
      const vendorId = prefix + provider;
      await db.vendor.create({ data: { id: vendorId, name: 'Synthetic migration vendor' } });
      const config = await db.vendorShippingConfig.create({ data: { vendorId, preferredProvider: provider,
        outboundMethod: 'VENDOR_INTEGRATION', selectedIntegrationProvider: 'SOPYO',
        shopifyLocationGid: 'gid://shopify/Location/101', defaultWarehouseId: '112668', providerMetadata: { historical: true } } });
      await db.vendorShippingWarehouse.create({ data: { configId: config.id, vendorId, provider, warehouseId: '112668', isDefault: true, metadata: { historical: true } } });
      const order = await db.shopifyOrder.create({ data: { sourceShopifyOrderId: vendorId, sourceShopifyOrderNumber: vendorId } });
      const allocation = await db.vendorAllocation.create({ data: { originalVendorId: vendorId, assignedVendorId: vendorId,
        sourceShopifyOrderId: order.id, sourceShopifyOrderNumber: vendorId,
        outboundMethodSnapshot: 'VENDOR_INTEGRATION', outboundIntegrationProviderSnapshot: 'SOPYO' } });
      const shipment = await db.shipmentExecution.create({ data: { id: vendorId + '-shipment', allocationId: allocation.id,
        vendorId, provider, requestSnapshot: { historical: true }, shipmentStatus: 'CREATED',
        trackingNumber: 'SYNTHETIC', labelUrl: 'https://example.test/historical.pdf', shippingCost: 12, shippingVat: 2, currency: 'TRY' } });
      await db.returnRecord.create({ data: { vendorAllocationId: allocation.id, ownerVendorId: vendorId,
        sourceShopifyOrderId: order.id, sourceShopifyOrderNumber: vendorId, status: 'CLOSED',
        returnProvider: provider.toLowerCase(), returnProviderShipmentId: shipment.id, returnProviderSnapshot: { historical: true },
        returnTrackingNumber: 'SYNTHETIC-RETURN', returnLabel: 'https://example.test/return.pdf' } });
      await db.refundRecord.create({ data: { vendorAllocationId: allocation.id, sourceShopifyOrderId: order.id,
        sourceShopifyOrderNumber: vendorId, sourceShopifyRefundId: vendorId + '-refund', status: 'COMPLETED', amount: 20 } });
      const cost = await db.shipmentShippingCost.create({ data: { id: vendorId + '-cost', vendorId, allocationId: allocation.id,
        sourceShopifyOrderId: order.id, providerName: provider.toLowerCase(), providerReference: shipment.id, shippingCost: 12, shippingVatAmount: 2, currency: 'TRY' } });
      await db.financeLedgerEntry.create({ data: { vendorId, vendorAllocationId: allocation.id, entryType: 'SALE', amount: 100,
        shippingCostSnapshot: 12, shippingVatAmountSnapshot: 2, shippingCostIdSnapshot: cost.id, shippingCostProviderSnapshot: provider } });
    }
    original = await records();
  }, 180_000);

  afterAll(async () => {
    await db?.$disconnect();
    if (archivedB) rmSync(archivedB, { recursive: true, force: true });
    if (archivedC) rmSync(archivedC, { recursive: true, force: true });
  });

  it('migrates populated exact B artifacts while preserving all records and non-target catalog objects', async () => {
    const sql = readFileSync(path.join(root, `backend/prisma/migrations/${migration}/migration.sql`), 'utf8');
    expect(sql.trim()).toBe('ALTER TABLE "VendorShippingConfig"\n  ALTER COLUMN "preferredProvider" DROP DEFAULT,\n  ALTER COLUMN "preferredProvider" DROP NOT NULL;');
    run(path.join(root, 'backend/node_modules/prisma/build/index.js'),
      ['migrate', 'deploy', '--config', path.join(archivedC, 'backend/prisma.ci.config.ts')], archivedC);
    expect(await records()).toEqual(original);
    expect(await physical()).toEqual({ is_nullable: 'YES', column_default: null });
    const after = await catalogFingerprint(db);
    const expected = originalCatalog.inventory.flatMap((item: any) => {
      if (item.kind === 'column' && item.name === 'VendorShippingConfig.preferredProvider') {
        return [{ ...item, definition: JSON.stringify({ ...JSON.parse(item.definition), notNull: false, default: null }) }];
      }
      // PG18 represents NOT NULL as a named constraint as well as attnotnull.
      if (major === 18 && item.kind === 'constraint' && item.name === '"VendorShippingConfig".VendorShippingConfig_preferredProvider_not_null') {
        expect(JSON.parse(item.definition)).toEqual({ type: 'n', definition: 'NOT NULL "preferredProvider"', validated: true });
        return [];
      }
      return [item];
    });
    // Compare parsed definitions to avoid jsonb's key-order formatting, never objects/fields.
    const semantic = (items: any[]) => items.map(item => ({ ...item, definition: JSON.parse(item.definition) }));
    expect(semantic(after.inventory)).toEqual(semantic(expected));
    const activationManifest = JSON.parse(readFileSync(path.join(archivedC, `backend/prisma/bootstrap/baseline-manifest${major === 16 ? '' : '.pg18'}.json`), 'utf8'));
    expect(activationManifest.migrationCutoff).toBe(migration);
    expect(activationManifest.baselineMigrations).toEqual([...manifest.baselineMigrations, migration]);
    expect(after.sha256).toBe(activationManifest.catalog.sha256);
    expect(await db.$queryRaw`SELECT * FROM "_prisma_migrations" WHERE migration_name <> ${migration} ORDER BY migration_name`).toEqual(oldLedger);
    const [applied] = await db.$queryRaw<Array<{ checksum: string; finished_at: Date; rolled_back_at: Date | null }>>`
      SELECT checksum, finished_at, rolled_back_at FROM "_prisma_migrations" WHERE migration_name = ${migration}`;
    expect(applied.checksum).toBe(hash(sql)); expect(applied.finished_at).toBeInstanceOf(Date); expect(applied.rolled_back_at).toBeNull();
    console.log(`I05-C PG${major}: all ${Object.keys(original).length} table checksums/counts preserved; exact native catalog and migration ledger verified.`);
  }, 30_000);

  it('allows omitted-column null insertion without an implicit provider and retains concrete enum values', async () => {
    const vendorId = prefix + 'unconfigured';
    await db.vendor.create({ data: { id: vendorId, name: 'Synthetic omitted-column vendor' } });
    await db.$executeRaw`INSERT INTO "VendorShippingConfig" (id, "vendorId", "updatedAt") VALUES (${vendorId}, ${vendorId}, NOW())`;
    expect((await db.vendorShippingConfig.findUniqueOrThrow({ where: { vendorId } })).preferredProvider).toBeNull();
    for (const provider of ['KARGONOMI', 'HEPSIJET', 'TRY_OTO', 'NAVLUNGO'] as const) {
      expect((await db.vendorShippingConfig.findUniqueOrThrow({ where: { vendorId: prefix + provider } })).preferredProvider).toBe(provider);
    }
  });

  it('deploys the exact B migration tree after C without changing null rows, history or expanded schema', async () => {
    const before = await records(); const catalog = await catalogFingerprint(db);
    const ledger = await db.$queryRaw<Array<{ migration_name: string }>>`SELECT * FROM "_prisma_migrations" ORDER BY migration_name`;
    const output = run(path.join(archivedB, 'backend/node_modules/prisma/build/index.js'), ['migrate', 'deploy', '--config', path.join(archivedB, 'backend/prisma.ci.config.ts')], archivedB);
    expect(output).toContain('No pending migrations to apply');
    expect(await records()).toEqual(before); expect(await catalogFingerprint(db)).toEqual(catalog);
    expect(await db.$queryRaw`SELECT * FROM "_prisma_migrations" ORDER BY migration_name`).toEqual(ledger);
    expect(await physical()).toEqual({ is_nullable: 'YES', column_default: null });

    // Apply subsequent migrations only after the C-only catalog has been
    // checked. The complete current chain must match its own pinned manifest.
    run(path.join(root, 'backend/node_modules/prisma/build/index.js'),
      ['migrate', 'deploy', '--config', 'backend/prisma.config.ts']);
    // The current Finance chain adds exactly these empty tables. Preserve every
    // historical row digest, and reject unexpected tables or newly created data.
    const expectedRecords = { ...before };
    for (const table of ['SettlementMonetaryApplication', 'SettlementMonetaryCalculation', 'SettlementPaymentAllocation']) {
      expect(before).not.toHaveProperty(table);
      expectedRecords[table] = { count: 0, sha256: hash(JSON.stringify([])) };
    }
    expect(await records()).toEqual(expectedRecords);
    expect(await physical()).toEqual({ is_nullable: 'YES', column_default: null });
    const currentManifest = JSON.parse(readFileSync(path.join(root, `backend/prisma/bootstrap/baseline-manifest${major === 16 ? '' : '.pg18'}.json`), 'utf8'));
    expect(currentManifest.baselineMigrations).toEqual([...manifest.baselineMigrations, migration, laterMigration, ...financeMigrations]);
    expect((await catalogFingerprint(db)).sha256).toBe(currentManifest.catalog.sha256);
    const currentLedger = await db.$queryRaw<Array<{ migration_name: string; checksum: string }>>`
      SELECT migration_name, checksum FROM "_prisma_migrations" ORDER BY migration_name`;
    expect(currentLedger.map(row => row.migration_name)).toEqual(currentManifest.baselineMigrations);
    const laterSql = readFileSync(path.join(root, `backend/prisma/migrations/${laterMigration}/migration.sql`), 'utf8');
    expect(currentLedger.find(row => row.migration_name === laterMigration)?.checksum).toBe(hash(laterSql));
    for (const row of currentLedger) {
      const sql = readFileSync(path.join(root, `backend/prisma/migrations/${row.migration_name}/migration.sql`), 'utf8');
      expect(row.checksum).toBe(hash(sql));
    }
    const completeLedger = await db.$queryRaw<Array<{ migration_name: string }>>`SELECT * FROM "_prisma_migrations" ORDER BY migration_name`;
    for (const historical of ledger) {
      expect(completeLedger.find(row => row.migration_name === historical.migration_name)).toEqual(historical);
    }
  }, 30_000);
});
