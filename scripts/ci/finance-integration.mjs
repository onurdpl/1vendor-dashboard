// Run only against an explicitly supplied disposable CI cluster and its verified template.
import {spawnSync} from 'node:child_process';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,readdirSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';

const admin=new URL(process.env.FINANCE_CI_ADMIN_DATABASE_URL??'');
const major=Number(process.env.FINANCE_CI_MAJOR);
assert(admin.protocol==='postgresql:' && admin.hostname==='127.0.0.1' && admin.pathname==='/postgres' && [16,18].includes(major));
const out=resolve(process.env.FINANCE_CI_ARTIFACT_DIR??'test-results/finance-integration');
mkdirSync(out,{recursive:true});
const template=major===16?'vendor_dashboard_fresh_bootstrap':'vendor_dashboard_pg18_bootstrap';
const query="SELECT json_build_object('name',current_database(),'port',inet_server_port(),'directory',current_setting('data_directory'),'systemid',system_identifier::text,'owner',current_user) FROM pg_control_system()";
const dbUrl=name=>{const url=new URL(admin);url.pathname='/'+name;url.search='';return url.toString()};
function sql(name,statement){
  const r=spawnSync('psql',[dbUrl(name),'-XAt','-v','ON_ERROR_STOP=1','-c',statement],{encoding:'utf8',maxBuffer:32*1024*1024});
  if(r.status!==0) throw Error(r.stderr);
  return r.stdout.trim();
}
const cluster=JSON.parse(sql('postgres',query));
assert.equal(Number(sql('postgres',"SELECT current_setting('server_version_num')::int/10000")),major);
assert.equal(cluster.owner,admin.username);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const migrationRoot='backend/prisma/migrations';
const migrations=Object.fromEntries(readdirSync(migrationRoot,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>[x.name,hash(readFileSync(migrationRoot+'/'+x.name+'/migration.sql'))]));
assert.equal(Object.keys(migrations).length,142);
function verifyMigrations(name,expected=migrations){
  const rows=sql(name,'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name');
  assert.deepEqual(Object.fromEntries(rows.split('\n').map(l=>l.split('|'))),expected);
}
verifyMigrations(template);
function upgrade(name){
  const fixture='tests/fixtures/finance/historical-137-';
  const manifest=JSON.parse(readFileSync(fixture+'manifest.json'));
  const schema=readFileSync(fixture+'schema.sql'),seed=readFileSync(fixture+'seed.json');
  assert.equal(hash(schema),manifest.schema);
  assert.equal(hash(seed),manifest.seed);
  const rows=JSON.parse(seed);
  assert.equal(Object.keys(rows).length,91);
  assert.equal(Object.values(rows).flat().length,147);
  assert.equal(Object.keys(manifest.migrations).length,137);
  for(const [key,value] of Object.entries(manifest.migrations))assert.equal(migrations[key],value);
  const runSql=input=>{
    const r=spawnSync('psql',[dbUrl(name),'-Xq','-v','ON_ERROR_STOP=1'],{input,encoding:'utf8'});
    if(r.status!==0)throw Error(r.stderr);
  };
  // Load before the snapshot's FK declarations. PostgreSQL validates every FK when added.
  const snapshot=schema.toString();
  const split=snapshot.indexOf('CREATE TRIGGER ');
  assert(split>0);
  const source=readFileSync('tests/fixtures/finance/historical-verified-source.json');
  assert.equal(hash(source),manifest.verifiedSource);
  const added=JSON.parse(source);
  assert.equal(Object.values(added).flat().length,33);
  const augmented=Object.fromEntries(Object.entries(rows).map(([table,original])=>[table,[...original,...(added[table]??[])]]));
  const insertRows=dataByTable=>Object.entries(dataByTable).filter(([,data])=>data.length).map(([table,data])=>{
    assert(/^[a-zA-Z0-9_]+$/.test(table));
    return `INSERT INTO public."${table}" SELECT * FROM jsonb_populate_recordset(NULL::public."${table}",'${JSON.stringify(data).replaceAll("'","''")}'::jsonb);`;
  });
  runSql([snapshot.slice(0,split),...insertRows(augmented),snapshot.slice(split), 'SET search_path=public;'].join('\n'));
  sql(name,'CREATE TABLE "_prisma_migrations" (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz, migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(), applied_steps_count integer NOT NULL DEFAULT 0)');
  function record(key){
    sql(name,`INSERT INTO "_prisma_migrations" (id,checksum,finished_at,migration_name,applied_steps_count) VALUES ('${randomUUID()}','${migrations[key]}',now(),'${key}',1)`);
  }
  for(const key of Object.keys(manifest.migrations))record(key);
  verifyMigrations(name,manifest.migrations);
  const inspect=()=>Object.fromEntries(Object.keys(rows).map(table=>[table,JSON.parse(sql(name,`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM "${table}" t`))]));
  const before=inspect();
  assert.equal(Object.values(before).flat().length,180);
  for(const [table,original] of Object.entries(rows))for(const item of original)
    assert.deepEqual(before[table].find(x=>x.id===item.id),item);
  const forward=Object.keys(migrations).filter(key=>!manifest.migrations[key]).sort();
  assert.equal(forward.length,5);
  for(const key of forward){runSql(readFileSync(migrationRoot+'/'+key+'/migration.sql'));record(key);}
  verifyMigrations(name);
  assert.deepEqual(inspect(),before);
  writeFileSync(resolve(out,'upgrade.json'),JSON.stringify({forward,rows:180,originalRows:147,tables:91,originalRowsPreserved:true}));
}
const suites=[
 ['fin_payment_validation','settlement-payment','PAYMENT_TEST_ISOLATED'],
 ['fin_compatibility_populated_v2','historical-financial-compatibility','COMPATIBILITY_MIGRATION_ISOLATED'],
 ['fin_checkpoint_01c','fin-c5c1332','FIN_BUG_002_TEST_DATABASE_ISOLATED'],
 ['fin_read_model','finance-read-model','READ_MODEL_ISOLATED'],
];
const requested=process.argv.slice(2);
const expectedCases=JSON.parse(readFileSync('tests/fixtures/finance/01c-test-inventory.json'));
assert(requested.every(x=>suites.some(([,file])=>file===x)));
for(const [name,file,guard] of suites){
 if(requested.length&&!requested.includes(file))continue;
 const proof='finance-integration:'+randomBytes(32).toString('hex');
 const verify=()=>{
   const identity=JSON.parse(sql(name,query));
   assert.deepEqual(identity,{...cluster,name});
   assert.equal(sql(name,"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()"),proof);
   return identity;
 };
 sql('postgres',`CREATE DATABASE "${name}"${file==='historical-financial-compatibility'?'':' TEMPLATE '+template}`);
 sql('postgres',`COMMENT ON DATABASE "${name}" IS '${proof}'`);
 try {
   const identity=verify();
   writeFileSync(resolve(out,file+'-identity.json'),JSON.stringify(identity));
   if(file==='historical-financial-compatibility')upgrade(name);
   verifyMigrations(name);
   const target=dbUrl(name)+'?schema=public';
   const env={...process.env,NODE_ENV:'test',TEST_DATABASE_URL:target,DATABASE_URL:target,[guard]:'1',
     PAYMENT_DATABASE_IDENTITY:JSON.stringify(identity),C5C1332_DATABASE_IDENTITY:JSON.stringify(identity),
     READ_MODEL_DATABASE_IDENTITY:JSON.stringify(identity),READ_MODEL_EVIDENCE:resolve(out,'read-model.jsonl'),
     PAYMENT_EVIDENCE:resolve(out,'payment.jsonl'),COMPATIBILITY_MIGRATION_EVIDENCE:resolve(out,'history.jsonl')};
   const report=resolve(out,file+'.json');
   const args=['node_modules/vitest/vitest.mjs','run','src/'+file+'.postgres.test.ts','--no-file-parallelism','--reporter=json','--outputFile='+report];
   if(file==='finance-read-model')args.push('-t','^WP1 financial position actual PostgreSQL (WP3B |WP4 |01C )');
   if(file==='fin-c5c1332')args.push('-t','C5C1332 |C5C13214 bounded normal');
   const result=spawnSync(process.execPath,args,{env,encoding:'utf8',maxBuffer:64*1024*1024});
   writeFileSync(resolve(out,file+'.log'),result.stdout+result.stderr);
   assert.equal(result.status,0,file+' failed');
   const run=JSON.parse(readFileSync(report));
   const cases=run.testResults.flatMap(t=>t.assertionResults).filter(a=>file==='finance-read-model'?/^WP1 financial position actual PostgreSQL (WP3B |WP4 |01C )/.test(a.fullName):file==='fin-c5c1332'?/C5C1332 |C5C13214 bounded normal/.test(a.fullName):true);
   assert(run.success && cases.length && cases.every(a=>a.status==='passed'));
   assert.deepEqual(cases.map(a=>a.fullName).sort(),expectedCases[file],file+' selected identities changed');
   console.log(file, cases.length,'selected cases passed');
 } finally {
   verify();
   sql('postgres',`DROP DATABASE "${name}" WITH (FORCE)`);
   assert.equal(sql('postgres',`SELECT count(*) FROM pg_database WHERE datname='${name}'`),'0');
   writeFileSync(resolve(out,file+'-cleanup.json'),JSON.stringify({name,remaining:0}));
 }
}
