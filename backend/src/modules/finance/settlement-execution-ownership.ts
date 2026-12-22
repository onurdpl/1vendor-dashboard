import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { prisma } from '../../db/prisma.js';
type Owner = {id:string;vendorId:string;valid:boolean;pid:number;key:string};
const scope=new AsyncLocalStorage<Owner>();
let connections=0;
export function requireExecutionOwner(vendorId:string):Owner {
 const owner=scope.getStore();if(!owner||!owner.valid||owner.vendorId!==vendorId)throw new Error('MANAGED_EXECUTION_OWNER_UNAVAILABLE');return owner;
}
export async function withExecutionOwner<T>(vendorId:string,run:()=>Promise<T>):Promise<T>{
 const inherited=scope.getStore();if(inherited){requireExecutionOwner(vendorId);return run();}
 if(connections>=2)throw new Error('MANAGED_EXECUTION_CAPACITY_BUSY');connections++;
 const owner:Owner={id:randomUUID(),vendorId,valid:true,pid:0,key:createHash('sha256').update('c5c1331:vendor:'+vendorId).digest().readBigInt64BE(0).toString()};
 const client=new pg.Client({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:2000,application_name:'c5c1331-ownership:'+owner.id});
 client.on('error',()=>{owner.valid=false;});client.on('end',()=>{owner.valid=false;});
 const key=owner.key;
 try{await client.connect();const result=await client.query('SELECT pg_try_advisory_lock($1::bigint) AS locked,pg_backend_pid() AS pid',[key]);
 if(!result.rows[0].locked)throw new Error('MANAGED_EXECUTION_OWNER_ACTIVE');owner.pid=result.rows[0].pid;
 return await scope.run(owner,run);
 }finally{owner.valid=false;await client.end().catch(()=>{});connections--;}
}
export function managedOwnerEvent(attemptId:string,vendorId:string){const o=requireExecutionOwner(vendorId);return {id:'c5c1331:managed:'+attemptId,attemptId,outcome:'STARTED' as const,reasonCode:'MANAGED_EXECUTION_V1',reasonDetail:JSON.stringify({kind:'MANAGED_EXECUTION_V1',protocol:'C5C1332_MANAGED_V2',attemptId,vendorId,ownerId:o.id,backendPid:o.pid,runtime:'7.10.1/8.16.3'})};}
/** Row lock plus state validation makes the permission and mutation one transaction. */
export async function appendManagedEvent(identity:{attemptId:string;expectedVendorId:string;settlementApprovalId:string},data:any){
 requireExecutionOwner(identity.expectedVendorId);
 return prisma.$transaction(async tx=>{
 await tx.$queryRaw`SELECT "id" FROM "SettlementAutoApprovalAttempt" WHERE "id"=${identity.attemptId} FOR UPDATE`;
 const row=await tx.settlementAutoApprovalAttempt.findUnique({where:{id:identity.attemptId}});
 const owner=requireExecutionOwner(identity.expectedVendorId);
 await assertPresentServerOwner(tx);
 const managed=await tx.settlementAutoApprovalAttemptEvent.findUnique({where:{id:'c5c1331:managed:'+identity.attemptId}});
 if(!managed||JSON.parse(managed.reasonDetail??'null')?.ownerId!==owner.id)throw new Error('MANAGED_ATTEMPT_OWNER_MISMATCH');
 if(!row||row.outcome!=='STARTED'||row.vendorId!==identity.expectedVendorId||row.settlementApprovalId!==identity.settlementApprovalId)throw new Error('MANAGED_ATTEMPT_FENCED');
 const result=await tx.settlementAutoApprovalAttemptEvent.create({data});requireExecutionOwner(identity.expectedVendorId);await assertPresentServerOwner(tx);return result;
 },{isolationLevel:'Serializable'});
}

export function rejectStaleExecutionOwner(){const o=scope.getStore();if(o&&!o.valid)throw new Error('MANAGED_EXECUTION_OWNER_UNAVAILABLE');}

export async function assertCanonicalManagedOwner(tx:any,attemptId:string,vendorId:string){
 const managed=await tx.settlementAutoApprovalAttemptEvent.findUnique({where:{id:'c5c1331:managed:'+attemptId}});
 if(!managed)return;const owner=requireExecutionOwner(vendorId);await assertPresentServerOwner(tx);
 const m=JSON.parse(managed.reasonDetail??'null');if(m?.ownerId!==owner.id||m.attemptId!==attemptId||m.vendorId!==vendorId)throw new Error('MANAGED_ATTEMPT_OWNER_MISMATCH');
}

/** Catalog state is current, not the financial transaction's MVCC snapshot. Row fencing still resolves the handoff. */
export async function assertPresentServerOwner(tx:any){
 const owner=scope.getStore();if(!owner)return;requireExecutionOwner(owner.vendorId);
 const key=BigInt(owner.key),hi=((key>>32n)&0xffffffffn).toString(),lo=(key&0xffffffffn).toString();
 const rows=await tx.$queryRaw`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid WHERE l.locktype='advisory' AND l.granted AND l.mode='ExclusiveLock' AND l.objsubid=1 AND l.classid::text=${hi} AND l.objid::text=${lo} AND l.pid=${owner.pid} AND a.datname=current_database() AND a.application_name=${'c5c1331-ownership:'+owner.id}) AS owned`;
 if(rows[0]?.owned!==true){owner.valid=false;throw new Error('MANAGED_EXECUTION_SERVER_OWNER_LOST');}
}
