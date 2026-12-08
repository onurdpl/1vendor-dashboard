import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { assertRequiredSafeguards, catalogFingerprint } from './bootstrap-catalog.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const backendDirectory = path.resolve(scriptDirectory, '..');
const prismaDirectory = path.join(backendDirectory, 'prisma');
const migrationsDirectory = path.join(prismaDirectory, 'migrations');
const bootstrapDirectory = path.join(prismaDirectory, 'bootstrap');
const supportedPostgresMajors = new Set([16, 18]);
const prismaCliPath = path.join(backendDirectory, 'node_modules', 'prisma', 'build', 'index.js');
const prismaPackagePath = path.join(backendDirectory, 'node_modules', 'prisma', 'package.json');
const bootstrapLockKeys = [1397117523, 1178878287];

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('Fresh database bootstrap refused: DATABASE_URL is required.');
  process.exit(1);
}
const targetUrl = new URL(databaseUrl);
const targetDatabase = decodeURIComponent(targetUrl.pathname.slice(1));
if (targetUrl.protocol !== 'postgresql:' || !['127.0.0.1', 'localhost'].includes(targetUrl.hostname) ||
    !targetUrl.port || !targetUrl.username || !targetDatabase ||
    ['postgres', 'template0', 'template1'].includes(targetDatabase) ||
    targetUrl.searchParams.get('schema') !== 'public') {
  console.error('Fresh database bootstrap refused: use an explicit local, dedicated PostgreSQL database URL with schema=public.');
  process.exit(1);
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex');
}

async function readJson(filePath, label) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`${label} is missing or invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function assertHexChecksum(value, label) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new Error(`${label} must be a lowercase SHA-256 checksum.`);
  }
}

function resolveBootstrapPath(relativePath, label) {
  if (typeof relativePath !== 'string' || !relativePath.trim()) {
    throw new Error(`${label} path is required.`);
  }
  const resolvedPath = path.resolve(bootstrapDirectory, relativePath);
  const relativeToPrisma = path.relative(prismaDirectory, resolvedPath);
  if (relativeToPrisma.startsWith('..') || path.isAbsolute(relativeToPrisma)) {
    throw new Error(`${label} path must stay within backend/prisma.`);
  }
  return resolvedPath;
}

async function migrationDirectories() {
  const entries = await readdir(migrationsDirectory, { withFileTypes: true });
  const names = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      await readFile(path.join(migrationsDirectory, entry.name, 'migration.sql'));
      names.push(entry.name);
    } catch {
      // Ignore non-migration directories.
    }
  }
  return names.sort();
}

async function hashMigrationFiles(migrationNames) {
  const hash = createHash('sha256');
  for (const migrationName of migrationNames) {
    hash.update(migrationName);
    hash.update('\0');
    hash.update(await readFile(path.join(migrationsDirectory, migrationName, 'migration.sql')));
    hash.update('\0');
  }
  return hash.digest('hex');
}

async function validateBaseline(postgresMajor) {
  const manifestPath = path.join(
    bootstrapDirectory,
    postgresMajor === 16 ? 'baseline-manifest.json' : 'baseline-manifest.pg18.json',
  );
  const manifest = await readJson(manifestPath, 'Baseline manifest');
  if (manifest.formatVersion !== 2 || manifest.provider !== 'postgresql') {
    throw new Error('Baseline manifest format or provider is unsupported.');
  }
  if (manifest.generatedBy?.postgresMajor !== postgresMajor) {
    throw new Error(`Baseline requires PostgreSQL ${postgresMajor} provenance.`);
  }
  if (manifest.schema?.path !== '../schema.prisma' ||
      manifest.snapshot?.path !== (postgresMajor === 16 ? 'current-schema.sql' : 'current-schema.pg18.sql')) {
    throw new Error(`PostgreSQL ${postgresMajor} baseline points to an unexpected schema or snapshot.`);
  }
  if (!Array.isArray(manifest.baselineMigrations) || manifest.baselineMigrations.length === 0) {
    throw new Error('Baseline manifest must list at least one migration.');
  }
  if (new Set(manifest.baselineMigrations).size !== manifest.baselineMigrations.length) {
    throw new Error('Baseline manifest contains duplicate migrations.');
  }
  const sortedBaselineMigrations = [...manifest.baselineMigrations].sort();
  if (sortedBaselineMigrations.some((name, index) => name !== manifest.baselineMigrations[index])) {
    throw new Error('Baseline migrations must be in lexicographic order.');
  }
  if (manifest.migrationCutoff !== manifest.baselineMigrations.at(-1)) {
    throw new Error('Migration cutoff must equal the final baseline migration.');
  }

  assertHexChecksum(manifest.snapshot?.sha256, 'Snapshot');
  assertHexChecksum(manifest.schema?.sha256, 'Schema');
  assertHexChecksum(manifest.baselineMigrationFilesSha256, 'Baseline migration files');
  assertHexChecksum(manifest.catalog?.sha256, 'Catalog');

  const snapshotPath = resolveBootstrapPath(manifest.snapshot?.path, 'Snapshot');
  const schemaPath = resolveBootstrapPath(manifest.schema?.path, 'Schema');
  const [snapshotSql, schemaContents, prismaPackage, allMigrationNames] = await Promise.all([
    readFile(snapshotPath),
    readFile(schemaPath),
    readJson(prismaPackagePath, 'Installed Prisma package'),
    migrationDirectories(),
  ]);

  if (sha256(snapshotSql) !== manifest.snapshot.sha256) {
    throw new Error('Current schema snapshot checksum does not match the baseline manifest.');
  }
  const compatibilitySchema = schemaContents.toString().replace('  engineType = \"client\"\n', '').replace('  provider = \"postgresql\"\n', '  provider = \"postgresql\"\n  url      = env(\"DATABASE_URL\")\n');
  if (sha256(schemaContents) !== manifest.schema.sha256 && sha256(compatibilitySchema) !== manifest.schema.sha256) {
    throw new Error('Prisma schema checksum does not match the baseline manifest; regenerate the baseline before bootstrapping.');
  }
  if (prismaPackage.version !== manifest.generatedBy?.prismaVersion && !(prismaPackage.version === '7.10.1' && manifest.generatedBy?.prismaVersion === '6.19.3' && sha256(compatibilitySchema) === manifest.schema.sha256)) {
    throw new Error('Installed Prisma version does not match the version recorded in the baseline manifest.');
  }

  const migrationsThroughCutoff = allMigrationNames.filter((name) => name <= manifest.migrationCutoff);
  if (
    migrationsThroughCutoff.length !== manifest.baselineMigrations.length ||
    migrationsThroughCutoff.some((name, index) => name !== manifest.baselineMigrations[index])
  ) {
    throw new Error('Migration directories through the baseline cutoff do not match the baseline manifest.');
  }
  if (await hashMigrationFiles(manifest.baselineMigrations) !== manifest.baselineMigrationFilesSha256) {
    throw new Error('Baseline migration file checksum does not match the manifest.');
  }

  return {
    manifest,
    schemaPath,
    snapshotPath,
  };
}

function runPrisma(arguments_, label) {
  const startedAt = process.hrtime.bigint();
  const result = spawnSync(process.execPath, [prismaCliPath, ...arguments_], {
    cwd: backendDirectory,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
    },
    encoding: 'utf8',
  });
  const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
  const diagnostics = `exitCode=${result.status}, signal=${result.signal}, durationMs=${durationMs.toFixed(1)}`;
  const redact = (value) => {
    let text = String(value).replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, '[REDACTED_DATABASE_URL]');
    for (const secret of [targetUrl.username, targetUrl.password].flatMap((value) => [value, decodeURIComponent(value)])) {
      if (secret) text = text.split(secret).join('[REDACTED_CREDENTIAL]');
    }
    return text;
  };
  if (result.error) {
    throw new Error(`${label} subprocess error (${diagnostics}): ${redact(result.error.message)}`);
  }
  if (result.status !== 0 || result.signal !== null) {
    const details = redact([result.stdout, result.stderr].filter(Boolean).join('\n').trim());
    throw new Error(`${label} failed (${diagnostics})${details ? `:\n${details}` : '.'}`);
  }
}

function isVerifiedLocalPostgresServer(serverAddress, postgresMajor) {
  if (['127.0.0.1', '::1'].includes(serverAddress)) return true;

  // A published localhost port reaches a Docker service at its container address.
  // Match that address to a running, healthy local PostgreSQL container and its
  // exact published port; a private server address alone is never sufficient.
  const containers = spawnSync('docker', ['ps', '--quiet', '--filter', `publish=${targetUrl.port}`], {
    encoding: 'utf8', timeout: 5000,
  });
  if (containers.status !== 0 || !containers.stdout) return false;
  for (const id of containers.stdout.trim().split('\n')) {
    const inspected = spawnSync('docker', ['inspect', '--format', '{{json .}}', id], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024,
    });
    if (inspected.status !== 0) continue;
    try {
      const container = JSON.parse(inspected.stdout);
      const addresses = Object.values(container.NetworkSettings?.Networks ?? {})
        .flatMap((network) => [network.IPAddress, network.GlobalIPv6Address]);
      const bindings = container.NetworkSettings?.Ports?.[`${targetUrl.port}/tcp`] ?? [];
      if (container.Config?.Image === `postgres:${postgresMajor}-alpine` &&
          container.State?.Running === true && container.State?.Health?.Status === 'healthy' &&
          addresses.includes(serverAddress) &&
          bindings.some((binding) => binding.HostPort === targetUrl.port)) return true;
    } catch {
      // An uninspectable container cannot establish local database authority.
    }
  }
  return false;
}

async function inspectUserObjects(prisma) {
  return prisma.$queryRawUnsafe(`
    WITH user_namespaces AS (
      SELECT oid, nspname
      FROM pg_catalog.pg_namespace
      WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public')
        AND nspname NOT LIKE 'pg_toast%'
        AND nspname NOT LIKE 'pg_temp_%'
    ), relation_objects AS (
      SELECT namespace.nspname AS "schemaName", relation.relname AS "objectName", 'relation'::text AS "objectType"
      FROM pg_catalog.pg_class AS relation
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema')
        AND namespace.nspname NOT LIKE 'pg_toast%'
        AND namespace.nspname NOT LIKE 'pg_temp_%'
        AND relation.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
    ), type_objects AS (
      SELECT namespace.nspname AS "schemaName", type.typname AS "objectName", 'type'::text AS "objectType"
      FROM pg_catalog.pg_type AS type
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = type.typnamespace
      WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema')
        AND namespace.nspname NOT LIKE 'pg_toast%'
        AND namespace.nspname NOT LIKE 'pg_temp_%'
        AND type.typtype IN ('d', 'e')
    ), routine_objects AS (
      SELECT namespace.nspname AS "schemaName", routine.proname AS "objectName", 'routine'::text AS "objectType"
      FROM pg_catalog.pg_proc AS routine
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = routine.pronamespace
      WHERE namespace.nspname NOT IN ('pg_catalog', 'information_schema')
        AND namespace.nspname NOT LIKE 'pg_toast%'
        AND namespace.nspname NOT LIKE 'pg_temp_%'
    ), extension_objects AS (
      SELECT 'database'::text AS "schemaName", extension.extname AS "objectName", 'extension'::text AS "objectType"
      FROM pg_catalog.pg_extension AS extension
      WHERE extension.extname <> 'plpgsql'
    ), schema_objects AS (
      SELECT 'database'::text AS "schemaName", nspname AS "objectName", 'schema'::text AS "objectType"
      FROM user_namespaces
    )
    SELECT * FROM relation_objects
    UNION ALL SELECT * FROM type_objects
    UNION ALL SELECT * FROM routine_objects
    UNION ALL SELECT * FROM extension_objects
    UNION ALL SELECT * FROM schema_objects
    ORDER BY "objectType", "schemaName", "objectName"
  `);
}

let prisma;
let lockAcquired = false;
let mutationStarted = false;

try {
  prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 5000, query_timeout: 0 }) });
  await prisma.$connect();
  const [serverVersion] = await prisma.$queryRawUnsafe('SHOW server_version_num');
  const postgresVersion = Number(serverVersion?.server_version_num);
  const postgresMajor = Math.floor(postgresVersion / 10000);
  if (!supportedPostgresMajors.has(postgresMajor)) {
    throw new Error(`Fresh database bootstrap supports only PostgreSQL 16 or 18; found ${postgresVersion}.`);
  }
  const baseline = await validateBaseline(postgresMajor);
  const [identity] = await prisma.$queryRawUnsafe(`
    SELECT current_database() AS "databaseName", current_user AS "connectedUser",
      pg_get_userbyid(datdba) AS "databaseOwner", host(inet_server_addr()) AS "serverAddress",
      inet_server_port() AS "serverPort"
    FROM pg_database WHERE datname = current_database()
  `);
  if (identity?.databaseName !== targetDatabase || identity?.connectedUser !== identity?.databaseOwner ||
      identity?.connectedUser !== decodeURIComponent(targetUrl.username) ||
      !isVerifiedLocalPostgresServer(identity?.serverAddress, postgresMajor) ||
      identity?.serverPort !== Number(targetUrl.port)) {
    throw new Error('Fresh database bootstrap refused: database identity, ownership, or loopback server does not match the target URL.');
  }
  const [lockResult] = await prisma.$queryRawUnsafe(
    `SELECT pg_try_advisory_lock(${bootstrapLockKeys[0]}, ${bootstrapLockKeys[1]}) AS "acquired"`,
  );
  lockAcquired = lockResult?.acquired === true;
  if (!lockAcquired) {
    throw new Error('Fresh database bootstrap refused: another bootstrap process holds the safety lock.');
  }

  const existingObjects = await inspectUserObjects(prisma);
  if (existingObjects.length > 0) {
    const sample = existingObjects
      .slice(0, 5)
      .map((object) => `${object.objectType}:${object.schemaName}.${object.objectName}`)
      .join(', ');
    throw new Error(
      `Fresh database bootstrap refused: target is not empty (${existingObjects.length} user-defined object(s); ${sample}).`,
    );
  }

  mutationStarted = true;
  runPrisma(['db', 'execute', '--file', baseline.snapshotPath], 'Schema snapshot application');
  for (const migrationName of baseline.manifest.baselineMigrations) {
    runPrisma(
      ['migrate', 'resolve', '--applied', migrationName, '--schema', baseline.schemaPath],
      `Baseline migration registration (${migrationName})`,
    );
  }
  runPrisma(['migrate', 'deploy', '--schema', baseline.schemaPath], 'Forward migration deployment');

  const catalog = await catalogFingerprint(prisma);
  assertRequiredSafeguards(catalog.inventory);
  if (catalog.sha256 !== baseline.manifest.catalog.sha256) {
    throw new Error('Bootstrapped PostgreSQL catalog does not match the verified baseline manifest.');
  }

  console.log(
    `Fresh database bootstrap completed: snapshot applied, ${baseline.manifest.baselineMigrations.length} migrations baselined through ${baseline.manifest.migrationCutoff}, and forward migrations deployed.`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  if (mutationStarted) {
    console.error('Bootstrap stopped after mutation began. Discard and recreate this new database before retrying.');
  }
  process.exitCode = 1;
} finally {
  if (prisma) {
    if (lockAcquired) {
      try {
        await prisma.$queryRawUnsafe(`SELECT pg_advisory_unlock(${bootstrapLockKeys[0]}, ${bootstrapLockKeys[1]})`);
      } catch {
        // The connection close below also releases a session-level advisory lock.
      }
    }
    await prisma.$disconnect();
  }
}
