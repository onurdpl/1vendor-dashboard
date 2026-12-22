import { appendFileSync } from 'node:fs';
import { vi } from 'vitest';
import { PrismaClient } from '../../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';

export function evidence(label: string, value: unknown) {
  const path = process.env.CORRECTION_LIFECYCLE_EVIDENCE;
  if (!path) throw new Error('Task evidence path is required');
  appendFileSync(path, JSON.stringify({ label, value }, (_k,v) => typeof v === 'bigint' ? String(v) : v)+'\n');
}
export function outcome(r: PromiseSettledResult<unknown>) {
  if (r.status === 'fulfilled') return r;
  const e = r.reason; return { status:r.status, error:{name:e?.constructor?.name,code:e?.code,meta:e?.meta,message:e?.message} };
}
export async function fresh(label: string, vendorId: string) {
  const reader = new PrismaClient({adapter:new PrismaPg({connectionString:process.env.TEST_DATABASE_URL!})});
  try {const data = await reader.$transaction(async(tx:any)=>{
    const result:any={identity:await tx.$queryRaw`SELECT current_database(),current_user,inet_server_port(),current_setting('data_directory'),system_identifier FROM pg_control_system()`};
    const models=['financialCorrectionAuthority','financialCorrectionBaselineClaim','financialCorrectionCredit','financialCorrectionDeduction','financialCorrectionApprovedDeductionCoverage','financialCorrectionApprovedDeductionPayoutLine','financialCorrectionCreditSettlementLine','financialCorrectionCreditPayoutLine','financialCorrectionDeductionSettlementLine','financialCorrectionDeductionPayoutLine','settlementApproval','settlementApprovalLine','vendorBalanceEvent','payoutBatch','payoutBatchLine','payoutOffsetClaim','payoutOffsetClaimEvent','settlementRefundAdjustment','settlementRefundAdjustmentApplication','refundEvidenceSnapshot','refundTerminalEvidenceReview','refundTerminalEvidenceReviewEvent','financeLedgerEntry'];
    for (const model of models) result[model]=await tx[model].findMany();
    return result;
  },{isolationLevel:'RepeatableRead'});evidence(label,{vendorId,...data});return data;}finally{await reader.$disconnect();}
}
export function holdBeforeCommit(client:any) {
  let signal!:()=>void,release!:()=>void;let pid=0,used=false;
  const ready=new Promise<void>(r=>signal=r),gate=new Promise<void>(r=>release=r);
  const original=client.$transaction.bind(client);
  const spy=vi.spyOn(client,'$transaction').mockImplementation((callback:any,options:any)=>{
    if(used||typeof callback!=='function')return original(callback,options);used=true;
    return original(async(tx:any)=>{const value=await callback(tx);const [row]=await tx.$queryRaw`SELECT pg_backend_pid() AS pid,txid_current()::text AS xid,txid_current_snapshot()::text AS snapshot`;pid=row.pid;evidence('holder-precommit',row);signal();await gate;return value;},options);
  });
  return {ready,release:()=>release(),pid:()=>pid,restore:()=>spy.mockRestore()};
}
export function traceApply(client:any) {
  const original=client.$transaction.bind(client);
  return new Proxy(client,{get(target,key){if(key!=='$transaction')return Reflect.get(target,key);return (callback:any,options:any)=>original(async(tx:any)=>callback(new Proxy(tx,{get(t,k){if(k!=='$queryRaw')return Reflect.get(t,k);return async(...args:any[])=>{const value=await t.$queryRaw(...args);const sql=String(args[0]?.sql??args[0]?.strings?.join('')??args[0]);if(sql.includes('Vendor')&&sql.includes('FOR UPDATE')) evidence('apply-after-Vendor-lock',await t.$queryRaw`SELECT pg_backend_pid() AS pid,txid_current()::text AS xid,txid_current_snapshot()::text AS snapshot`);return value;};}})),options);}});
}
export async function actualWait(db:any, blocker:number) {
 const deadline=Date.now()+2000;let rows:any[]=[];
 do {rows=await db.$queryRaw`SELECT pid,query,wait_event_type,wait_event,pg_blocking_pids(pid) AS blockers,backend_xid::text FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND ${blocker}=ANY(pg_blocking_pids(pid))`;if(rows.length){evidence('observed-lock-wait',rows);return rows;} await new Promise(r=>setTimeout(r,5));}while(Date.now()<deadline);
 throw new Error('Required actual transaction lock wait was not observed');
}
