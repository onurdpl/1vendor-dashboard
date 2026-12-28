/** Disposable, identity-guarded WP5/WP6 and focused WP7 reader acceptance. Never uses production URLs. */
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..');
const admin=new URL(process.env.WP56_ADMIN_DATABASE_URL??'');
const major=Number(process.env.WP56_POSTGRES_MAJOR);
if(!['127.0.0.1','localhost'].includes(admin.hostname)||admin.pathname!=='/postgres'||![16,18].includes(major))throw Error('Explicit loopback disposable maintenance database and supported major required');
const out=resolve(process.env.WP56_ARTIFACT_DIR??'test-results/wp56-read-model');mkdirSync(out,{recursive:true});
const name='wp56_read_model_'+randomBytes(8).toString('hex'),proof=randomBytes(32).toString('hex');
const target=new URL(admin);target.hostname='127.0.0.1';target.pathname='/'+name;target.searchParams.set('schema','public');
function sql(url,query){const wire=new URL(url);wire.searchParams.delete('schema');const p=spawnSync('psql',[wire.toString(),'-XAt','-v','ON_ERROR_STOP=1','-c',query],{encoding:'utf8'});if(p.status!==0)throw Error('Disposable SQL failed: '+p.stderr);return p.stdout.trim();}
const identityQuery="SELECT json_build_object('name',current_database(),'port',inet_server_port(),'directory',current_setting('data_directory'),'systemid',system_identifier::text,'major',current_setting('server_version_num')::int/10000,'owner',current_user) FROM pg_control_system()";
const initial=JSON.parse(sql(admin,identityQuery));if(initial.major!==major)throw Error('Unexpected PostgreSQL major');
let created=false,exitCode=1;
function verify(){const i=JSON.parse(sql(target,identityQuery));if(i.systemid!==initial.systemid||i.directory!==initial.directory||i.port!==initial.port||i.owner!==initial.owner||i.name!==name||i.major!==major)throw Error('Database identity changed');if(sql(target,"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()")!=='wp56-read-model:'+proof)throw Error('Disposable ownership marker mismatch');return i;}
try{
 sql(admin,`CREATE DATABASE "${name}"`);created=true;sql(admin,`COMMENT ON DATABASE "${name}" IS 'wp56-read-model:${proof}'`);const identity=verify();
 writeFileSync(resolve(out,'database-identity.json'),JSON.stringify(identity,null,2));
 const core=JSON.stringify({name,port:identity.port,directory:identity.directory,systemid:identity.systemid});
 const wp1Identity=JSON.stringify({name,owner:identity.owner,port:identity.port,directory:identity.directory,systemid:identity.systemid});
 const env={...process.env,DATABASE_URL:target.toString(),TEST_DATABASE_URL:target.toString(),WP5_ISOLATED:'1',WP6_ISOLATED:'1',WP5_DATABASE_IDENTITY:core,WP6_DATABASE_IDENTITY:core,WP56_DB_PROOF:proof,WP5_EVIDENCE:resolve(out,'wp5.jsonl'),WP6_EVIDENCE:resolve(out,'wp6.jsonl'),READ_MODEL_ISOLATED:'1',READ_MODEL_DATABASE_IDENTITY:wp1Identity,READ_MODEL_EVIDENCE:resolve(out,'wp7.jsonl'),NODE_ENV:'test'};
 function run(args,file){const p=spawnSync(process.execPath,args,{cwd:root,env,encoding:'utf8',maxBuffer:32*1024*1024});writeFileSync(resolve(out,file),(p.stdout??'')+(p.stderr??''));if(p.status!==0)throw Error(file+' failed; see retained output');}
 run(['backend/scripts/bootstrap-fresh-database.mjs'],'bootstrap.log');verify();
 const wp7='WP1 financial position actual PostgreSQL WP7 prospective estimates survive paid history without false issue search or historical gross scope';
 run(['node_modules/vitest/vitest.mjs','run','src/finance-read-model.postgres.test.ts','-t','WP5 payment history actual PostgreSQL|WP6 search and date readers actual PostgreSQL|^'+wp7+'$','--reporter=json','--outputFile='+resolve(out,'results.json')],'tests.log');
 const r=JSON.parse(readFileSync(resolve(out,'results.json'),'utf8'));const prefixes=['WP5 payment history actual PostgreSQL','WP6 search and date readers actual PostgreSQL'];const all=r.testResults.flatMap(t=>t.assertionResults);const cases=all.filter(a=>prefixes.some(p=>a.fullName.startsWith(p))||a.fullName===wp7);if(!r.success||prefixes.some(p=>!cases.some(a=>a.fullName.startsWith(p)))||cases.filter(a=>a.fullName===wp7).length!==1||cases.some(a=>a.status!=='passed'))throw Error('Incomplete selected acceptance');writeFileSync(resolve(out,'accepted-cases.json'),JSON.stringify(cases.map(a=>({name:a.fullName,status:a.status})),null,2));exitCode=0;
}finally{
 if(created){verify();sql(admin,`DROP DATABASE "${name}" WITH (FORCE)`);const remaining=sql(admin,`SELECT count(*) FROM pg_database WHERE datname='${name}'`);writeFileSync(resolve(out,'cleanup.json'),JSON.stringify({name,remaining:Number(remaining),identityVerified:true}));if(remaining!=='0')throw Error('Disposable database cleanup incomplete');}
}
process.exitCode=exitCode;
