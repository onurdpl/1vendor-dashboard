import { resolveSettlementFinancialContract } from './settlement-financial-contract.service.js';
import { createHash, randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { reconcilePayoutOffsetAuthorityInTransaction } from './payout-offset-authority-diagnostics.service.js';
import { calculateRefundOffsetAmounts } from './refund-offset.service.js';
import { getAvailableFinancialCorrectionDeductions } from './financial-correction-deduction-consumption.service.js';

export const SETTLEMENT_MONETARY_CONTRACT = 'SETTLEMENT_SOURCES_V1';
type Tx = Prisma.TransactionClient;
type SourceType = 'DIRECT_REFUND'|'REFUND_ADJUSTMENT'|'VENDOR_DEBT'|'CORRECTION_CREDIT'|'CORRECTION_DEDUCTION';
type Source = {type:SourceType;id:string;original:number;available:number;at:Date;key:string;snapshot:Prisma.InputJsonObject};
export type MonetaryCalculation = {settlementApprovalId:string;contractVersion:string;effectiveCutoff:Date;cutoffOrigin:string;status:string;baseNetMinor:number;negativeAppliedMinor:number};
type Application = {id:string;sourceType:SourceType;sourceKey:string;vendorId:string;currency:string;originalAmountMinor:number;amountMinor:number;signedEffectMinor:number;establishedAt:Date;orderingKey:string;status:string;directRefundLedgerId:string|null;refundAdjustmentId:string|null;debtEventId:string|null;correctionCreditId:string|null;correctionDeductionId:string|null;sourceSnapshotJson:Prisma.JsonValue};
const fail=(code:string):never=>{throw new Error(`SETTLEMENT_MONETARY_${code}`);};
function minor(n:number){if(!Number.isSafeInteger(n)||n<0)fail('AMOUNT_INVALID');return n;}
export function monetarySourceIdentity(type:SourceType,id:string){
 // The digest is a stable pseudorandom order of exact identities, NOT category
 // lexical order or creation/query order. It is persisted with every slice and
 // recomputed for validation; no new random key on selection/release/restart.
 const key=JSON.stringify([type,id]);return {key,order:createHash('sha256').update('settlement-source-order-v1\0'+key).digest('hex')};
}
export async function readMonetaryCalculation(tx:Tx,id:string){
 await resolveSettlementFinancialContract(tx,id);
 const rows=await tx.$queryRaw<MonetaryCalculation[]>(Prisma.sql`SELECT * FROM "SettlementMonetaryCalculation" WHERE "settlementApprovalId"=${id}`);return rows[0]??null;
}
export async function readMonetaryApplications(tx:Tx,id:string){return tx.$queryRaw<Application[]>(Prisma.sql`SELECT * FROM "SettlementMonetaryApplication" WHERE "settlementApprovalId"=${id} ORDER BY "establishedAt","orderingKey"`);}
/** Compatibility activation fence. Historical preparation cannot execute target
 * approved money or silently reuse target-owned sources. It remains unchanged
 * for all Vendors without live target calculations. This is NOT a cutover:
 *01B3.4/5 must supply the compatible payment consumer before operational use. */
export async function assertHistoricalMonetaryPreparation(tx:Tx,vendorId:string){
 const rows=await tx.$queryRaw<Array<{id:string}>>(Prisma.sql`SELECT s."id" FROM "SettlementMonetaryCalculation" c JOIN "SettlementApproval" s ON s."id"=c."settlementApprovalId" WHERE s."vendorId"=${vendorId} AND (c."status"<>'RELEASED' OR s."status"<>'CANCELLED' OR EXISTS (SELECT 1 FROM "SettlementMonetaryApplication" a WHERE a."settlementApprovalId"=s."id" AND (a."status"<>'RELEASED' OR a."vendorId"<>s."vendorId" OR a."currency"<>s."currency"))) LIMIT 1`);
 if(rows.length)fail('TARGET_REQUIRES_COMPATIBLE_CONSUMER');
}
async function lockMonetarySources(tx:Tx,vendorId:string){
 // The caller already owns Vendor. Preserve existing RA before debt ordering;
 // lock exact source parents before conditional slice ownership writes.
 await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "FinanceLedgerEntry" WHERE "vendorId"=${vendorId} AND "entryType"='refund' ORDER BY "id" FOR UPDATE`);
 await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SettlementRefundAdjustment" WHERE "vendorId"=${vendorId} ORDER BY "id" FOR UPDATE`);
 await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "VendorBalanceEvent" WHERE "vendorId"=${vendorId} AND "type"='VENDOR_DEBT_CREATED' ORDER BY "id" FOR UPDATE`);
 await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "FinancialCorrectionCredit" WHERE "vendorId"=${vendorId} ORDER BY "id" FOR UPDATE`);
 await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "FinancialCorrectionDeduction" WHERE "vendorId"=${vendorId} ORDER BY "id" FOR UPDATE`);
}
export async function readSettlementMonetarySourceAuthorityInTransaction(tx:Tx,vendorId:string,currentDraftId?:string):Promise<Source[]>{
 const d=await reconcilePayoutOffsetAuthorityInTransaction(tx,{vendorId,currency:'TRY',settlementAuthority:true});
 if(d.status!=='VERIFIED')fail('HISTORICAL_AUTHORITY_UNRESOLVED');
 const sources:Source[]=[];
 for(const row of d.sources){
  if(row.status!=='VERIFIED'||row.unreservedAmountMinor===null)fail('SOURCE_UNVERIFIED');
  // A fully owned legacy amount has no available slice or ordering instant.
  if(!row.verifiedAt && row.historicalOwnership && row.unreservedAmountMinor===0)continue;
  if(!row.verifiedAt)fail('SOURCE_UNVERIFIED');
  const at=new Date(row.verifiedAt!);if(!Number.isFinite(at.getTime()))fail('SOURCE_DATE_UNVERIFIED');
  if(row.refundFinanceLedgerEntryId && !row.historicalEvidence){
    const ledger=await tx.financeLedgerEntry.findUnique({where:{id:row.refundFinanceLedgerEntryId},include:{refundEvidenceSnapshot:{include:{historicalSaleFinanceLedgerEntry:true}}}});
    const evidence=ledger?.refundEvidenceSnapshot;
    if(!ledger||!evidence||evidence.monetaryClassification!=='MONETARY_REFUND'||!evidence.evidenceHash||evidence.refundTotalAmount.lessThan(ledger.amount))fail('REFUND_EVIDENCE_INVALID');
    if(row.sourceType==='VENDOR_DEBT'&&evidence!.historicalSaleFinanceLedgerEntry.payoutStatus!=='PAID')fail('DEBT_PAID_ORIGIN_REQUIRED');
    const frozen=calculateRefundOffsetAmounts({refundAmount:ledger!.amount,commissionPercentSnapshot:ledger!.commissionPercentSnapshot??evidence!.historicalSaleFinanceLedgerEntry.commissionPercentSnapshot,commissionVatPercentSnapshot:ledger!.commissionVatPercentSnapshot??evidence!.historicalSaleFinanceLedgerEntry.commissionVatPercentSnapshot});
    if(frozen.vendorPayableReversalMinor!==row.originalAmountMinor)fail('FROZEN_SOURCE_AMOUNT_CONFLICT');
    if(row.sourceType==='REFUND_ADJUSTMENT'){
      const a=await tx.settlementRefundAdjustment.findUnique({where:{id:row.sourceId},include:{originalSettlementApproval:true,originalSettlementApprovalLine:true}});
      if(!a?.originalSettlementApproval||!a.originalSettlementApprovalLine||a.originalSettlementApproval.status!=='APPROVED'||a.originalSettlementApproval.vendorId!==vendorId||a.originalSettlementApproval.currency!=='TRY'||a.originalSettlementApprovalLine.settlementApprovalId!==a.originalSettlementApprovalId||a.originalSettlementApprovalLine.financeLedgerEntryId!==evidence!.historicalSaleFinanceLedgerEntryId)fail('ADJUSTMENT_ORIGIN_INVALID');
    }
  }

  sources.push({type:row.sourceType,id:row.sourceId,original:minor(row.originalAmountMinor),available:minor(row.unreservedAmountMinor!),at,key:monetarySourceIdentity(row.sourceType,row.sourceId).key,snapshot:{...row}});
 }
 const deductions=await getAvailableFinancialCorrectionDeductions(tx,vendorId);
 for(const row of deductions){sources.push({type:'CORRECTION_DEDUCTION',id:row.id,original:minor(row.amountMinor),available:minor(row.amountMinor),at:row.authority.appliedAt,key:monetarySourceIdentity('CORRECTION_DEDUCTION',row.id).key,snapshot:{authorityId:row.authorityId,applicationRoute:row.authority.applicationRoute,vendorPayableDifferenceMinor:row.authority.vendorPayableDifferenceMinor}});}
 const carried=await tx.financialCorrectionDeduction.findMany({where:{vendorId,currency:'TRY',authority:{applicationRoute:'SETTLEMENT_CARRY_FORWARD_VENDOR_DEDUCTION_V1'}},include:{authority:true,approvedCoverage:true,settlementLines:true}});
 for(const c of carried){
  const a=c.authority;const origin=a.historicalApprovedSettlementId?await readMonetaryCalculation(tx,a.historicalApprovedSettlementId):null;
  if(!origin||origin.status!=='FINALIZED'||c.approvedCoverage||c.settlementLines.some(l=>l.status==='ACTIVE')||a.vendorId!==vendorId||a.currency!=='TRY'||a.economicDirection!=='VENDOR_DEDUCTION'||a.vendorPayableDifferenceMinor!==c.amountMinor||!a.appliedAt)fail('CORRECTION_CARRY_FORWARD_CONFLICT');
  sources.push({type:'CORRECTION_DEDUCTION',id:c.id,original:c.amountMinor,available:c.amountMinor,at:a.appliedAt,key:monetarySourceIdentity('CORRECTION_DEDUCTION',c.id).key,snapshot:{authorityId:a.id,authorityRoute:a.applicationRoute,originalSettlementApprovalId:a.historicalApprovedSettlementId,commissionDifferenceMinor:a.commissionDifferenceMinor,commissionVatDifferenceMinor:a.commissionVatDifferenceMinor}});
 }
 const {readDirectRefundAuthority}=await import('./settlement-approval.service.js');
 for(const refund of await readDirectRefundAuthority(tx,vendorId,currentDraftId)){
   if(!refund.eligible) continue;
   sources.push({...refund,type:'DIRECT_REFUND',key:monetarySourceIdentity('DIRECT_REFUND',refund.id).key});
 }
 return sources;
}
/** Caller owns Vendor fence before all reads/writes. No nested transaction or
 * retry. RC post-fence reads or S physical-version abort; exact historical source
 * reconciliation precedes availability. New provisional+finalized slices reduce
 * authority; RELEASED never consumes. Unknown history fails closed. */
export async function availableSettlementMonetarySources(tx:Tx,vendorId:string,cutoff:Date,excludeSettlementId=''){
 await lockMonetarySources(tx,vendorId);
 return readAvailableMonetarySources(tx,vendorId,cutoff,excludeSettlementId);
}
export async function readAvailableMonetarySources(tx:Tx,vendorId:string,cutoff:Date,excludeSettlementId=''){
 const sources=await readSettlementMonetarySourceAuthorityInTransaction(tx,vendorId,excludeSettlementId);
 const used=await tx.$queryRaw<Array<{sourceKey:string;used:bigint}>>(Prisma.sql`SELECT "sourceKey",sum("amountMinor") AS used FROM "SettlementMonetaryApplication" WHERE "vendorId"=${vendorId} AND "currency"='TRY' AND "status" IN ('PROVISIONAL','FINALIZED') AND "sourceType"<>'CORRECTION_CREDIT' AND "settlementApprovalId"<>${excludeSettlementId} GROUP BY "sourceKey"`);
 const orders=new Map<string,string>();for(const source of sources){const identity=monetarySourceIdentity(source.type,source.id);if(orders.has(identity.order)&&orders.get(identity.order)!==identity.key)fail('ORDER_IDENTITY_CONFLICT');orders.set(identity.order,identity.key);}
 const byKey=new Map(used.map(r=>[r.sourceKey,Number(r.used)]));
 return sources.map(s=>({...s,available:minor(s.available-(byKey.get(s.key)??0))})).filter(s=>s.at<=cutoff&&s.available>0).sort((a,b)=>a.at.getTime()-b.at.getTime()||(monetarySourceIdentity(a.type,a.id).order < monetarySourceIdentity(b.type,b.id).order ? -1 : monetarySourceIdentity(a.type,a.id).order > monetarySourceIdentity(b.type,b.id).order ? 1 : 0));
}
async function insertApplication(tx:Tx,id:string,vendorId:string,s:Source,amount:number){
 const {key,order}=monetarySourceIdentity(s.type,s.id);const fields={direct:s.type==='DIRECT_REFUND'?s.id:null,ra:s.type==='REFUND_ADJUSTMENT'?s.id:null,debt:s.type==='VENDOR_DEBT'?s.id:null,credit:s.type==='CORRECTION_CREDIT'?s.id:null,deduction:s.type==='CORRECTION_DEDUCTION'?s.id:null};
 await tx.$executeRaw(Prisma.sql`INSERT INTO "SettlementMonetaryApplication" ("id","settlementApprovalId","sourceType","sourceKey","vendorId","currency","originalAmountMinor","amountMinor","signedEffectMinor","establishedAt","orderingKey","status","sourceSnapshotJson","directRefundLedgerId","refundAdjustmentId","debtEventId","correctionCreditId","correctionDeductionId") VALUES (${randomUUID()},${id},${s.type},${key},${vendorId},'TRY',${s.original},${amount},${s.type==='CORRECTION_CREDIT'?amount:-amount},${s.at},${order},'PROVISIONAL',${JSON.stringify(s.snapshot)}::jsonb,${fields.direct},${fields.ra},${fields.debt},${fields.credit},${fields.deduction})`);
}
export function planMonetaryApplications(sources:Source[],baseNetMinor:number){
 let remaining=minor(baseNetMinor);
 const plans:{s:Source;amount:number}[]=[];
 for(const s of sources){
   const amount=Math.min(remaining,s.available);
   if(amount) plans.push({s,amount});
   remaining-=amount;
   if(!remaining) break;
 }
 return {plans,remaining};
}

export async function reserveSettlementMonetaryApplications(tx:Tx,input:{id:string;vendorId:string;cutoff:Date;cutoffOrigin:string;baseNetMinor:number;frozenFromSettlementId?:string}){
 const sources=await availableSettlementMonetarySources(tx,input.vendorId,input.cutoff);let {plans,remaining}=planMonetaryApplications(sources,input.baseNetMinor);
 if(input.frozenFromSettlementId){
  const old=await readMonetaryCalculation(tx,input.frozenFromSettlementId);const frozen=await readMonetaryApplications(tx,input.frozenFromSettlementId);
  if(!old||old.status!=='RELEASED'||old.effectiveCutoff.getTime()!==input.cutoff.getTime()||old.baseNetMinor!==input.baseNetMinor)fail('REPLACEMENT_FROZEN_CALCULATION_CHANGED');
  plans.length=0;remaining=input.baseNetMinor;
  for(const a of frozen.filter(a=>a.sourceType!=='CORRECTION_CREDIT')){const source=sources.find(s=>s.key===a.sourceKey);if(!source)throw new Error('SETTLEMENT_MONETARY_REPLACEMENT_SOURCE_UNAVAILABLE');if(a.status!=='RELEASED'||source.available<a.amountMinor||source.at.getTime()!==a.establishedAt.getTime())fail('REPLACEMENT_SOURCE_UNAVAILABLE');plans.push({s:source,amount:a.amountMinor});remaining-=a.amountMinor;}
  if(remaining<0)fail('REPLACEMENT_CAPACITY_INVALID');
 }
 const negative=input.baseNetMinor-remaining;
 await tx.$executeRaw(Prisma.sql`INSERT INTO "SettlementMonetaryCalculation" ("settlementApprovalId","contractVersion","effectiveCutoff","cutoffOrigin","status","baseNetMinor","negativeAppliedMinor") VALUES (${input.id},${SETTLEMENT_MONETARY_CONTRACT},${input.cutoff},${input.cutoffOrigin},'PROVISIONAL',${input.baseNetMinor},${negative})`);
 for(const {s,amount} of plans)await insertApplication(tx,input.id,input.vendorId,s,amount);
 const credits=await tx.financialCorrectionCreditSettlementLine.findMany({where:{settlementApprovalId:input.id,status:'ACTIVE'},include:{credit:{include:{authority:true}}}});
 if(input.frozenFromSettlementId){const oldCredits=(await readMonetaryApplications(tx,input.frozenFromSettlementId)).filter(a=>a.sourceType==='CORRECTION_CREDIT').map(a=>[a.correctionCreditId,a.amountMinor]).sort();if(JSON.stringify(oldCredits)!==JSON.stringify(credits.map(l=>[l.creditId,l.amountMinor]).sort()))fail('REPLACEMENT_CREDIT_IDENTITY_CHANGED');}
 for(const line of credits){const c=line.credit;if(c.authority.appliedAt>input.cutoff)fail('CREDIT_AFTER_CUTOFF');await insertApplication(tx,input.id,input.vendorId,{type:'CORRECTION_CREDIT',id:c.id,original:c.amountMinor,available:c.amountMinor,at:c.authority.appliedAt,key:monetarySourceIdentity('CORRECTION_CREDIT',c.id).key,snapshot:{authorityId:c.authorityId,settlementCreditLineId:line.id,commissionDifferenceMinor:c.authority.commissionDifferenceMinor,commissionVatDifferenceMinor:c.authority.commissionVatDifferenceMinor,vendorPayableDifferenceMinor:c.authority.vendorPayableDifferenceMinor}},c.amountMinor);}
 await tx.settlementApproval.update({where:{id:input.id},data:{netPayableMinor:remaining}});
 return remaining;
}
export async function validateSettlementMonetaryApplications(tx:Tx,header:{id:string;vendorId:string;currency:string;netPayableMinor:number}){
 const c=await readMonetaryCalculation(tx,header.id);if(!c)return null;
 if(c.contractVersion!==SETTLEMENT_MONETARY_CONTRACT||c.status!=='PROVISIONAL'||header.currency!=='TRY')fail('CONTRACT_STATE_INVALID');
 const apps=await readMonetaryApplications(tx,header.id);
 const credits=await tx.financialCorrectionCreditSettlementLine.findMany({where:{settlementApprovalId:header.id,status:'ACTIVE'}});
 const creditApps=apps.filter(a=>a.sourceType==='CORRECTION_CREDIT');
 if(credits.length!==creditApps.length||credits.some(l=>!creditApps.some(a=>a.correctionCreditId===l.creditId&&a.amountMinor===l.amountMinor)))fail('CREDIT_APPLICATION_MISSING');
 const available=await availableSettlementMonetarySources(tx,header.vendorId,c.effectiveCutoff,header.id);
 const draft=await tx.settlementApproval.findUniqueOrThrow({where:{id:header.id},select:{replacesSettlementApprovalId:true,sourceSnapshotJson:true}});
 if(!draft.replacesSettlementApprovalId && (draft.sourceSnapshotJson as {directRefundPolicy?:string})?.directRefundPolicy==='DIRECT_REFUND_V1'){
   const expected=planMonetaryApplications(available,c.baseNetMinor).plans.filter(p=>p.s.type==='DIRECT_REFUND');
   const actual=apps.filter(a=>a.sourceType==='DIRECT_REFUND');
   if(expected.length!==actual.length || expected.some(p=>!actual.some(a=>a.sourceKey===p.s.key && a.amountMinor===p.amount)))
     fail('DIRECT_REFUND_PLAN_CHANGED');
 }
 let negative=0;
 for(const app of apps){const sourceId=app.directRefundLedgerId??app.refundAdjustmentId??app.debtEventId??app.correctionCreditId??app.correctionDeductionId??'';const identity=monetarySourceIdentity(app.sourceType,sourceId);
  if(app.status!=='PROVISIONAL'||app.vendorId!==header.vendorId||app.currency!==header.currency||app.sourceKey!==identity.key||app.orderingKey!==identity.order||app.establishedAt>c.effectiveCutoff)fail('APPLICATION_IDENTITY_INVALID');
  if(app.sourceType==='CORRECTION_CREDIT'){
    const line=await tx.financialCorrectionCreditSettlementLine.findUnique({where:{creditId_settlementApprovalId:{creditId:sourceId,settlementApprovalId:header.id}},include:{credit:{include:{authority:true}}}});
    if(!line||line.status!=='ACTIVE'||line.cancelledAt||line.amountMinor!==app.amountMinor||line.credit.amountMinor!==app.originalAmountMinor||line.credit.vendorId!==header.vendorId||line.credit.currency!==header.currency||line.credit.authority.appliedAt.getTime()!==app.establishedAt.getTime()||app.signedEffectMinor!==app.amountMinor)fail('CREDIT_APPLICATION_CHANGED');
    continue;
  }
  const source=available.find(s=>s.key===app.sourceKey);
  if(!source||source.original!==app.originalAmountMinor||source.at.getTime()!==app.establishedAt.getTime()||source.available<app.amountMinor)fail('SOURCE_CHANGED');
  if(source!.snapshot.historicalEvidence){
    const recorded=(app.sourceSnapshotJson as Prisma.JsonObject).historicalEvidence as Prisma.JsonObject|undefined;
    const proof=source!.snapshot.historicalEvidence as Prisma.JsonObject;
    if(!recorded||Object.entries(proof).some(([field,value])=>recorded[field]!==value))fail('SOURCE_CHANGED');
  }
  negative+=app.amountMinor;
 }
 if(negative!==c.negativeAppliedMinor||c.baseNetMinor-negative!==header.netPayableMinor)fail('TOTALS_CHANGED');
 return c;
}
export async function finalizeSettlementMonetaryApplications(tx:Tx,id:string){
 const c=await readMonetaryCalculation(tx,id);if(!c)return;
 const n=await tx.$executeRaw(Prisma.sql`UPDATE "SettlementMonetaryCalculation" SET "status"='FINALIZED',"finalizedAt"=CURRENT_TIMESTAMP WHERE "settlementApprovalId"=${id} AND "status"='PROVISIONAL'`);if(n!==1)fail('FINALIZATION_CONFLICT');
 await tx.$executeRaw(Prisma.sql`UPDATE "SettlementMonetaryApplication" SET "status"='FINALIZED',"finalizedAt"=CURRENT_TIMESTAMP WHERE "settlementApprovalId"=${id} AND "status"='PROVISIONAL'`);
}
export async function releaseSettlementMonetaryApplications(tx:Tx,id:string){
 const c=await readMonetaryCalculation(tx,id);if(!c)return;if(c.status!=='PROVISIONAL')fail('FINALIZED_REVERSAL_NOT_AUTHORIZED');
 await tx.$executeRaw(Prisma.sql`UPDATE "SettlementMonetaryApplication" SET "status"='RELEASED',"releasedAt"=CURRENT_TIMESTAMP WHERE "settlementApprovalId"=${id} AND "status"='PROVISIONAL'`);
 const n=await tx.$executeRaw(Prisma.sql`UPDATE "SettlementMonetaryCalculation" SET "status"='RELEASED',"releasedAt"=CURRENT_TIMESTAMP WHERE "settlementApprovalId"=${id} AND "status"='PROVISIONAL'`);if(n!==1)fail('RELEASE_CONFLICT');
}
