import {expect} from 'vitest';
import {PrismaClient} from './c5c13213-client';
const seen=new Set<string>();
export async function fresh(prefix:string,test:string){
 const url=process.env.TEST_DATABASE_URL!; const read=new PrismaClient({datasources:{db:{url}}});
 try{
 const vendors=await read.vendor.findMany({where:{id:{startsWith:prefix}},select:{id:true}});
 for(const v of vendors.filter(x=>!seen.has(x.id))){
 const state=await read.$transaction(async tx=>({
 vendor:await tx.vendor.findUniqueOrThrow({where:{id:v.id}}),
 payouts:await tx.payoutBatch.findMany({where:{vendorId:v.id},include:{lines:true,payoutOffsetClaims:true,vendorBalanceEvents:true},orderBy:{id:'asc'}}),
 approvals:await tx.settlementApproval.findMany({where:{vendorId:v.id},include:{lines:true},orderBy:{id:'asc'}}),
 sources:await tx.settlementRefundAdjustment.findMany({where:{vendorId:v.id},include:{applications:true,events:true},orderBy:{id:'asc'}}),
 claims:await tx.payoutOffsetClaim.findMany({where:{vendorId:v.id},include:{events:true},orderBy:{id:'asc'}}),
 debt:await tx.vendorBalanceEvent.findMany({where:{vendorId:v.id},orderBy:{id:'asc'}}),
 ledgers:await tx.financeLedgerEntry.findMany({where:{vendorId:v.id},orderBy:{id:'asc'}}),
 evidence:await tx.refundEvidenceSnapshot.findMany({where:{historicalEconomicVendorId:v.id},orderBy:{id:'asc'}}),
 attempts:await tx.settlementAutoApprovalAttempt.findMany({where:{vendorId:v.id},orderBy:{id:'asc'}}),
 }),{isolationLevel:'RepeatableRead'});
 expect(state.vendor.id).toBe(v.id);
 console.info('C5B_PERSISTED',JSON.stringify({test,database:new URL(url).pathname,source:process.env.C5B_SOURCE_KIND,state}));seen.add(v.id);
 }
 }finally{await read.$disconnect();}
}
export function guard(){const u=new URL(process.env.TEST_DATABASE_URL!);expect(u.hostname).toBe('127.0.0.1');expect(u.protocol).toBe('postgresql:');const expected=JSON.parse(process.env.C5C1332_DATABASE_IDENTITY!);expect(Number(u.port)).toBe(expected.port);expect(u.pathname.slice(1)).toMatch(/^fin_checkpoint_[a-z0-9_]+$/);expect(u.pathname.slice(1)).toBe(expected.name);expect(process.env.FIN_BUG_002_TEST_DATABASE_ISOLATED).toBe('1');expect(['exact-main','c2','c3']).toContain(process.env.C5B_SOURCE_KIND);if(process.env.C5B_SOURCE_KIND!=='exact-main')expect(process.env.FIN_HOTFIX_CANDIDATE_C2).toBe('1');}
