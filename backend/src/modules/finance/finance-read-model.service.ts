import { retiredOrder1001Adjustment } from './order-1001-retirement.js';
import {Prisma} from '@prisma/client';
import {prisma} from '../../db/prisma.js';
import {resolveSettlementFinancialContract} from './settlement-financial-contract.service.js';
import {readMonetaryApplications,readMonetaryCalculation,monetarySourceIdentity,readSettlementMonetarySourceAuthorityInTransaction} from './settlement-monetary-application.service.js';
import {readDirectRefundAuthority,readSettlementPipelineInTransaction} from './settlement-approval.service.js';
import {readSettlementPaymentRestrictionInTransaction} from './settlement-payment.service.js';
import {reconcilePayoutOffsetAuthorityInTransaction} from './payout-offset-authority-diagnostics.service.js';
import {assertActiveFinancialCorrectionDeductionSettlement} from './financial-correction-deduction-consumption.service.js';
import {assertApprovedDeductionCoverage} from './financial-correction-approved-deduction-consumption.service.js';
import {assertFinancialCorrectionCreditSource} from './financial-correction-credit-consumption.service.js';
import type {FinancePositionDto,FinancePositionAmount,FinanceSourcePosition,FinanceCursorScope} from './finance.types.js';

type Tx=Prisma.TransactionClient;
export type FinanceReadScope={audience:'ADMIN'|'VENDOR';vendorId:string|null};
const integer=(n:number|bigint)=>{if(typeof n==='number'&&!Number.isSafeInteger(n))throw new Error('FINANCE_READ_UNSAFE_AMOUNT');return BigInt(n);};
const minor=(n:Prisma.Decimal)=>{const x=n.mul(100);if(!x.isInteger())throw new Error('FINANCE_READ_AMOUNT_PRECISION');return x.toFixed(0);};
function reason(error:unknown):string {
  // Data-contract uncertainty is a result; ORM/programming failures are errors.
  // Never disguise a broken query as legitimately unavailable historical data.
  if(error instanceof Error && error.name==='Error'){
    if(/^(SETTLEMENT_FINANCIAL_CONTRACT_|SETTLEMENT_MONETARY_)[A-Z_]+$/.test(error.message))return error.message;
    if(['Financial Correction Credit authority is inconsistent.','Financial Correction Deduction authority is inconsistent.','Financial Correction Deduction settlement source is no longer valid.','APPROVED_DEDUCTION_COVERAGE_CHANGED'].includes(error.message))return 'FINANCIAL_AUTHORITY_UNRESOLVED';
  }
  throw error;
}

/** Finance activity foundation only; current position has no activity filter.
 * Local civil dates are converted with the IANA timezone, including historical
 * Istanbul offsets. End is already exclusive, never silently advanced a day. */
export function financeActivityInterval(start:string,end:string){
  const convert=(date:string)=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('FINANCE_ACTIVITY_DATE_INVALID');
    const wall=Date.parse(date+'T00:00:00.000Z');
    if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,10)!==date)throw new Error('FINANCE_ACTIVITY_DATE_INVALID');
    const format=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    let instant=wall;
    for(let i=0;i<4;i++){
      const p=Object.fromEntries(format.formatToParts(new Date(instant)).map(p=>[p.type,p.value]));
      const observed=Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
      if(observed===wall)return new Date(instant).toISOString();
      instant+=wall-observed;
    }
    throw new Error('FINANCE_ACTIVITY_LOCAL_BOUNDARY_UNRESOLVED');
  };
  const startInclusive=convert(start),endExclusive=convert(end);
  if(startInclusive>=endExclusive)throw new Error('FINANCE_ACTIVITY_INTERVAL_INVALID');
  return {timezone:'Europe/Istanbul' as const,startInclusive,endExclusive};
}
/** Cursor envelope foundation. A later registry must authenticate cursor bytes
 * and validate this exact context; this package issues no pagination tokens. */
export function financeCursorScopeMatches(actual:FinanceCursorScope,expected:FinanceCursorScope){
  const stable=(s:FinanceCursorScope)=>JSON.stringify({...s,filters:Object.entries(s.filters).sort(),reference:s.reference?[s.reference.type,s.reference.id]:null});
  return stable(actual)===stable(expected);
}

async function applicationIdentityError(tx:Tx,settlementId:string,vendorId:string,currency:string){
  const calculation=await readMonetaryCalculation(tx,settlementId);
  if(!calculation)return null;
  for(const a of await readMonetaryApplications(tx,settlementId)){
    const ids={DIRECT_REFUND:a.directRefundLedgerId,REFUND_ADJUSTMENT:a.refundAdjustmentId,VENDOR_DEBT:a.debtEventId,CORRECTION_CREDIT:a.correctionCreditId,CORRECTION_DEDUCTION:a.correctionDeductionId};
    const id=ids[a.sourceType];
    if(!id||Object.values(ids).filter(Boolean).length!==1)return 'APPLICATION_SOURCE_IDENTITY_CONFLICT';
    if(a.sourceType==='DIRECT_REFUND'){
      const parent=await tx.financeLedgerEntry.findUnique({where:{id},select:{vendorId:true,entryType:true,refundEvidenceSnapshot:{select:{currency:true}}}});
      if(!parent||parent.vendorId!==vendorId||parent.refundEvidenceSnapshot?.currency!==currency||parent.entryType!=='refund')
        return 'APPLICATION_RELATED_SOURCE_OWNER_CONFLICT';
      const identity=monetarySourceIdentity(a.sourceType,id);
      if(a.sourceKey!==identity.key||a.orderingKey!==identity.order||a.vendorId!==vendorId||a.currency!==currency||
          a.status!==calculation.status||a.establishedAt>calculation.effectiveCutoff) return 'APPLICATION_SOURCE_IDENTITY_CONFLICT';
      continue;
    }
    const parent=a.sourceType==='REFUND_ADJUSTMENT'
      ?await tx.settlementRefundAdjustment.findUnique({where:{id},select:{vendorId:true,currencyCode:true,originalAmountMinor:true}})
      :a.sourceType==='VENDOR_DEBT'
      ?await tx.vendorBalanceEvent.findUnique({where:{id},select:{vendorId:true,currency:true,amountMinor:true,type:true}})
      :a.sourceType==='CORRECTION_CREDIT'
      ?await tx.financialCorrectionCredit.findUnique({where:{id},select:{vendorId:true,currency:true,amountMinor:true}})
      :await tx.financialCorrectionDeduction.findUnique({where:{id},select:{vendorId:true,currency:true,amountMinor:true}});
    if(!parent||parent.vendorId!==vendorId||('currencyCode' in parent?parent.currencyCode:parent.currency)!==currency)return 'APPLICATION_RELATED_SOURCE_OWNER_CONFLICT';
    const original='originalAmountMinor' in parent?parent.originalAmountMinor:'type' in parent?-parent.amountMinor:parent.amountMinor;
    if(('type' in parent&&parent.type!=='VENDOR_DEBT_CREATED')||original!==a.originalAmountMinor)return 'APPLICATION_RELATED_SOURCE_AMOUNT_CONFLICT';
    const identity=monetarySourceIdentity(a.sourceType,id);
    if(a.sourceKey!==identity.key||a.orderingKey!==identity.order||a.vendorId!==vendorId||a.currency!==currency||a.status!==calculation.status||a.establishedAt>calculation.effectiveCutoff||!Number.isSafeInteger(a.amountMinor)||a.amountMinor<=0||a.originalAmountMinor<a.amountMinor||a.signedEffectMinor!==(a.sourceType==='CORRECTION_CREDIT'?a.amountMinor:-a.amountMinor))return 'APPLICATION_SOURCE_IDENTITY_CONFLICT';
  }
  return null;
}

async function sources(tx:Tx,vendorId:string):Promise<FinanceSourcePosition[]> {
  const diagnostic=await reconcilePayoutOffsetAuthorityInTransaction(tx,{vendorId,currency:'TRY',settlementAuthority:true});
  const applications=await tx.$queryRaw<Array<{sourceKey:string;status:string;amount:bigint}>>(Prisma.sql`
    SELECT "sourceKey","status",sum("amountMinor")::bigint AS amount FROM "SettlementMonetaryApplication"
    WHERE "vendorId"=${vendorId} AND "currency"='TRY' AND "sourceType"<>'CORRECTION_CREDIT' GROUP BY "sourceKey","status"`);
  const used=(key:string,state:string)=>applications.find(a=>a.sourceKey===key&&a.status===state)?.amount??0n;
  // Reuse the same stronger frozen-source provenance checks as canonical source
  // selection. This export performs SELECTs only; its locking wrapper is not used.
  let authority:Awaited<ReturnType<typeof readSettlementMonetarySourceAuthorityInTransaction>>=[];
  let authorityError:string|null=null;
  const targetOwners=await tx.settlementApproval.findMany({where:{vendorId,monetaryCalculation:{isNot:null}},select:{id:true,currency:true}});
  for(const owner of targetOwners){try{const error=await applicationIdentityError(tx,owner.id,vendorId,owner.currency);if(error)authorityError=error;}catch(error){reason(error);authorityError='APPLICATION_CONTRACT_UNRESOLVED';}}
  try {authority=await readSettlementMonetarySourceAuthorityInTransaction(tx,vendorId);}catch(error){authorityError=reason(error);}
  const result:FinanceSourcePosition[]=[];
  for(const s of diagnostic.sources){
    const key=monetarySourceIdentity(s.sourceType,s.sourceId).key;
    const p=used(key,'PROVISIONAL'),f=used(key,'FINALIZED'),r=used(key,'RELEASED');
    const matched=authority.find(a=>a.key===key);
    const fullyOwned=s.historicalOwnership && s.status==='VERIFIED' && s.unreservedAmountMinor===0;
    const remaining=matched?integer(matched.available)-p-f:fullyOwned?-p-f:null;
    const verified=(!authorityError||fullyOwned)&&s.status==='VERIFIED'&&remaining!==null&&remaining>=0n;
    result.push({reference:{type:s.sourceType,id:s.sourceId},vendorId,currency:s.currency,establishedAt:s.verifiedAt,
      legacySettlementProvisionalMinor:String(s.historicalOwnership?.provisional??0),
      legacySettlementFinalizedMinor:String(s.historicalOwnership?.finalized??0),
      legacyReleasedMinor:String(s.historicalOwnership?.released??0),approvedCoverageMinor:'0',
      originalMinor:integer(s.originalAmountMinor).toString(),legacyAppliedMinor:s.appliedAmountMinor===null?null:integer(s.appliedAmountMinor).toString(),
      legacyReservedMinor:integer(s.activeReservationMinor).toString(),targetProvisionalMinor:p.toString(),targetFinalizedMinor:f.toString(),targetReleasedMinor:r.toString(),
      availableMinor:verified?remaining!.toString():null,verification:verified?'VERIFIED':'UNKNOWN',reason:verified?null:authorityError??'SOURCE_AUTHORITY_UNRESOLVED'});
  }
  for(const s of authority.filter(s=>s.type==='CORRECTION_DEDUCTION')){
    const p=used(s.key,'PROVISIONAL'),f=used(s.key,'FINALIZED'),r=used(s.key,'RELEASED');const available=integer(s.available)-p-f;
    result.push({reference:{type:s.type,id:s.id},vendorId,currency:'TRY',establishedAt:s.at.toISOString(),originalMinor:integer(s.original).toString(),legacySettlementProvisionalMinor:'0',legacySettlementFinalizedMinor:'0',legacyReleasedMinor:'0',approvedCoverageMinor:'0',legacyAppliedMinor:'0',legacyReservedMinor:'0',targetProvisionalMinor:p.toString(),targetFinalizedMinor:f.toString(),targetReleasedMinor:r.toString(),availableMinor:!authorityError&&available>=0n?available.toString():null,verification:!authorityError&&available>=0n?'VERIFIED':'UNKNOWN',reason:authorityError??(available>=0n?null:'SOURCE_OVERCONSUMED')});
  }
  for(const s of await readDirectRefundAuthority(tx,vendorId)){
    const key=monetarySourceIdentity('DIRECT_REFUND',s.id).key;
    const p=used(key,'PROVISIONAL'),f=used(key,'FINALIZED'),r=used(key,'RELEASED');
    const available=integer(s.available)-p-f;
    const verified=!authorityError && available>=0n;
    result.push({reference:{type:'DIRECT_REFUND',id:s.id},vendorId,currency:'TRY',establishedAt:s.at.toISOString(),
      originalMinor:String(s.original),legacySettlementProvisionalMinor:'0',legacySettlementFinalizedMinor:'0',
      legacyReleasedMinor:'0',approvedCoverageMinor:'0',legacyAppliedMinor:String(s.historicalApplied),
      legacyReservedMinor:String(s.historicalReserved),targetProvisionalMinor:String(p),targetFinalizedMinor:String(f),
      targetReleasedMinor:String(r),availableMinor:verified?String(available):null,
      verification:verified?'VERIFIED':'UNKNOWN',reason:verified?null:authorityError??'SOURCE_OVERCONSUMED'});
  }
  const credits=await tx.financialCorrectionCredit.findMany({where:{vendorId},include:{authority:true,settlementLines:{include:{settlementApproval:{include:{monetaryCalculation:true}}}}}});
  for(const c of credits){
    let error:string|null=authorityError;try{assertFinancialCorrectionCreditSource(c);}catch(e){error=reason(e);}
    let provisional=0n,finalized=0n,released=0n,legacyProvisional=0n,legacyFinalized=0n,legacyReleased=0n;
    for(const l of c.settlementLines){
      if(l.settlementApproval.vendorId!==vendorId||l.settlementApproval.currency!==c.currency){error='CREDIT_RELATED_OWNER_CONFLICT';continue;}
      if(l.amountMinor!==c.amountMinor)error='CREDIT_WHOLE_SOURCE_AMOUNT_CONFLICT';
      const target=!!l.settlementApproval.monetaryCalculation;
      if(l.status!=='ACTIVE'){if(target)released+=integer(l.amountMinor);else legacyReleased+=integer(l.amountMinor);continue;}
      if(l.settlementApproval.status==='DRAFT'){if(target)provisional+=integer(l.amountMinor);else legacyProvisional+=integer(l.amountMinor);}
      else if(l.settlementApproval.status==='APPROVED'){if(target)finalized+=integer(l.amountMinor);else legacyFinalized+=integer(l.amountMinor);}
      else error='CREDIT_OWNER_STATE_CONFLICT';
    }
    const available=integer(c.amountMinor)-provisional-finalized-legacyProvisional-legacyFinalized;if(available<0n)error='CREDIT_OVERCONSUMED';
    result.push({reference:{type:'CORRECTION_CREDIT',id:c.id},vendorId,currency:c.currency,establishedAt:c.authority.appliedAt.toISOString(),originalMinor:integer(c.amountMinor).toString(),legacyAppliedMinor:null,legacyReservedMinor:null,legacySettlementProvisionalMinor:legacyProvisional.toString(),legacySettlementFinalizedMinor:legacyFinalized.toString(),legacyReleasedMinor:legacyReleased.toString(),approvedCoverageMinor:'0',targetProvisionalMinor:provisional.toString(),targetFinalizedMinor:finalized.toString(),targetReleasedMinor:released.toString(),availableMinor:error?null:available.toString(),verification:error?'UNKNOWN':'VERIFIED',reason:error});
  }
  // Legacy whole-source deductions and approved coverage retain their own
  // contracts. Derivative payout lines do not create another deduction.
  const deductions=await tx.financialCorrectionDeduction.findMany({where:{vendorId},include:{authority:true,settlementLines:{include:{settlementApproval:true}},approvedCoverage:{include:{settlementApproval:true}}}});
  for(const c of deductions)if(!result.some(s=>s.reference.type==='CORRECTION_DEDUCTION'&&s.reference.id===c.id)){
    let error:string|null=null,provisional=0n,finalized=0n,released=0n,coverage=0n;
    for(const l of c.settlementLines){
      if(l.status!=='ACTIVE'){released+=integer(l.amountMinor);continue;}
      try{await assertActiveFinancialCorrectionDeductionSettlement(tx,l.id,l.settlementApprovalId,vendorId);}
      catch(e){reason(e);error='LEGACY_DEDUCTION_AUTHORITY_UNRESOLVED';}
      if(l.settlementApproval.status==='DRAFT')provisional+=integer(l.amountMinor);
      else if(l.settlementApproval.status==='APPROVED')finalized+=integer(l.amountMinor);
      else error='LEGACY_DEDUCTION_OWNER_STATE_CONFLICT';
    }
    if(c.approvedCoverage){
      try{assertApprovedDeductionCoverage({...c.approvedCoverage,deduction:c});coverage=integer(c.approvedCoverage.amountMinor);}
      catch(e){reason(e);error='LEGACY_APPROVED_COVERAGE_UNRESOLVED';}
    }
    const key=monetarySourceIdentity('CORRECTION_DEDUCTION',c.id).key;
    const p=used(key,'PROVISIONAL'),f=used(key,'FINALIZED'),r=used(key,'RELEASED');
    if(!provisional&&!finalized&&!coverage)error=authorityError??'LEGACY_SOURCE_ELIGIBILITY_UNRESOLVED';
    const available=integer(c.amountMinor)-provisional-finalized-coverage-p-f;
    if(available<0n)error='DEDUCTION_OVERCONSUMED';
    result.push({reference:{type:'CORRECTION_DEDUCTION',id:c.id},vendorId,currency:c.currency,establishedAt:c.authority.appliedAt.toISOString(),originalMinor:integer(c.amountMinor).toString(),legacyAppliedMinor:null,legacyReservedMinor:null,legacySettlementProvisionalMinor:provisional.toString(),legacySettlementFinalizedMinor:finalized.toString(),legacyReleasedMinor:released.toString(),approvedCoverageMinor:coverage.toString(),targetProvisionalMinor:p.toString(),targetFinalizedMinor:f.toString(),targetReleasedMinor:r.toString(),availableMinor:error?null:available.toString(),verification:error?'UNKNOWN':'VERIFIED',reason:error});
  }
  return result;
}

/** Internal composition requires the caller's read-only RR snapshot. The public
 * reader below establishes it; no independent transactions in this function. */
export async function readFinancePositionInTransaction(tx:Tx,scope:FinanceReadScope):Promise<FinancePositionDto>{
  if(scope.audience==='VENDOR'&&!scope.vendorId)throw new Error('FINANCE_READ_VENDOR_REQUIRED');
  const [snapshot]=await tx.$queryRaw<Array<{asOf:Date;isolation:string;readOnly:string}>>`SELECT transaction_timestamp() AS "asOf",current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS "readOnly"`;
  if(snapshot.isolation!=='repeatable read'||snapshot.readOnly!=='on')throw new Error('FINANCE_READ_SNAPSHOT_REQUIRED');
  const vendors=await tx.vendor.findMany({where:scope.vendorId?{id:scope.vendorId}:{},select:{id:true,name:true},orderBy:{id:'asc'}});
  if(scope.vendorId&&!vendors.length)throw new Error('FINANCE_READ_VENDOR_NOT_FOUND');
  const dto:FinancePositionDto={version:1,asOf:snapshot.asOf.toISOString(),timezone:'Europe/Istanbul',scope,readOnly:true,executionPermission:false,amounts:[],settlements:[],sources:[],payments:[],pipeline:[],coverage:{vendors:vendors.length,settlements:0,sources:0,unknown:0},subsetsMayOverlap:true};
  const totals=new Map<string,FinancePositionAmount>();
  const vendorTotals=new Map(vendors.map(v=>[v.id,new Map<string,FinancePositionAmount>()]));
  const add=(vendorId:string,currency:string,contract:string,position:string,value:string|null,estimate=false)=>{
    const accumulate=(totals:Map<string,FinancePositionAmount>)=>{
    const key=JSON.stringify([currency,contract,position]);let total=totals.get(key);
    if(!total){total={currency,contract,position,knownSubtotalMinor:'0',totalMinor:'0',verification:estimate?'ESTIMATE':'VERIFIED',records:0,unknownRecords:0};totals.set(key,total);}
    total.records++;if(value===null){total.unknownRecords++;total.verification='UNKNOWN';total.totalMinor=null;}
    else{total.knownSubtotalMinor=(BigInt(total.knownSubtotalMinor)+BigInt(value)).toString();if(!total.unknownRecords)total.totalMinor=total.knownSubtotalMinor;}
    };
    accumulate(totals);
    if(scope.audience==='ADMIN')accumulate(vendorTotals.get(vendorId)!);
  };
  for(const {id:vendorId} of vendors){
    const settlements=await tx.settlementApproval.findMany({where:{vendorId},include:{lines:{include:{financeLedgerEntry:{select:{id:true,vendorId:true,voidedAt:true,supersededByLedgerId:true}}}},correctionCreditLines:true,correctionDeductionLines:true},orderBy:{id:'asc'}});
    const payouts=await tx.payoutBatch.findMany({where:{vendorId},include:{correctionCreditLines:true,correctionDeductionLines:true,lines:{select:{financeLedgerEntryId:true,settlementApprovalLineId:true,financeLedgerEntry:{select:{vendorId:true,voidedAt:true,supersededByLedgerId:true}},settlementApprovalLine:{select:{financeLedgerEntryId:true,settlementApproval:{select:{vendorId:true,currency:true}}}}}}},orderBy:{id:'asc'}});
    const allocations=await tx.settlementPaymentAllocation.findMany({where:{vendorId}});
    for(const h of settlements){
      let contract='UNKNOWN',error:string|null=null;
      try{contract=(await resolveSettlementFinancialContract(tx,h.id,vendorId)).contract;if(contract==='SETTLEMENT_SOURCES_V1')error=await applicationIdentityError(tx,h.id,vendorId,h.currency);}catch(e){error=reason(e);}
      const current=h.lines.every(l=>l.financeLedgerEntry.vendorId===vendorId&&!l.financeLedgerEntry.voidedAt&&!l.financeLedgerEntry.supersededByLedgerId);
      if(h.lines.some(l=>l.financeLedgerEntry.vendorId!==vendorId||(!l.financeLedgerEntry.voidedAt&&l.financeLedgerEntry.supersededByLedgerId)))error='ECONOMIC_AUTHORITY_CONTRADICTORY';
      const payments=allocations.filter(a=>a.settlementApprovalId===h.id);
      const active=payments.filter(a=>a.status==='ACTIVE');const completed=payments.filter(a=>a.status==='COMPLETED');
      let prepared:string|null=null,executable:string|null=null;
      for(const a of payments){const b=payouts.find(b=>b.id===a.payoutBatchId);if(!b||a.currency!==h.currency||a.financialContract!==contract||a.approvedAmountMinor!==h.netPayableMinor||minor(b.netAmount)!==String(a.paymentAmountMinor)||b.lines.some(l=>l.financeLedgerEntry.vendorId!==vendorId||(l.settlementApprovalLine&&(l.settlementApprovalLine.financeLedgerEntryId!==l.financeLedgerEntryId||l.settlementApprovalLine.settlementApproval.vendorId!==vendorId||l.settlementApprovalLine.settlementApproval.currency!==h.currency))))error='PAYMENT_RELATED_AUTHORITY_CONFLICT';}
      if(active.length>1||completed.length>1||(active.length&&completed.length))error='MULTIPLE_PAYMENT_OWNERS';
      const live=active[0]&&payouts.find(b=>b.id===active[0].payoutBatchId&&['DRAFT','REVIEW'].includes(b.status));
      if(live){prepared=String(active[0].paymentAmountMinor);if(contract==='HISTORICAL')executable=prepared;}
      if(active.length&&!live)error='PAYMENT_OWNER_STATE_CONFLICT';
      if(completed.some(a=>!payouts.some(b=>b.id===a.payoutBatchId&&b.status==='PAID'&&b.paidAt)))error='COMPLETED_PAYMENT_STATE_CONFLICT';
      // Pre-allocation historical Payouts remain real frozen evidence. Exact
      // executable attribution requires exclusive complete line membership.
      const historical=payouts.filter(b=>b.lines.some(l=>h.lines.some(s=>s.id===l.settlementApprovalLineId||s.financeLedgerEntryId===l.financeLedgerEntryId))||b.correctionCreditLines.some(l=>h.correctionCreditLines.some(s=>s.id===l.settlementCreditLineId))||b.correctionDeductionLines.some(l=>h.correctionDeductionLines.some(s=>s.id===l.settlementDeductionLineId)));
      const legacyLive=historical.filter(b=>['DRAFT','REVIEW'].includes(b.status));
      if(contract==='HISTORICAL'&&!active.length&&legacyLive.length===1){const b=legacyLive[0];if(b.lines.length===h.lines.length&&b.lines.every(l=>h.lines.some(s=>s.financeLedgerEntryId===l.financeLedgerEntryId))&&h.correctionCreditMinor===0&&h.correctionDeductionMinor===0){executable=minor(b.netAmount);prepared=executable;}}
      const historicalCompleted=historical.filter(b=>['PAID','PAID_PLACEHOLDER','CASHLESS_COMPLETED'].includes(b.status));
      const allLegacyMembershipCompleted=h.lines.every(l=>historicalCompleted.some(b=>b.lines.some(p=>p.settlementApprovalLineId===l.id||p.financeLedgerEntryId===l.financeLedgerEntryId)))&&h.correctionCreditLines.filter(l=>l.status==='ACTIVE').every(l=>historicalCompleted.some(b=>b.correctionCreditLines.some(p=>p.settlementCreditLineId===l.id&&p.status==='ACTIVE')))&&h.correctionDeductionLines.filter(l=>l.status==='ACTIVE').every(l=>historicalCompleted.some(b=>b.correctionDeductionLines.some(p=>p.settlementDeductionLineId===l.id&&p.status==='ACTIVE')));
      if(contract==='HISTORICAL'&&historicalCompleted.length&&!allLegacyMembershipCompleted&&!completed.length)error='HISTORICAL_PARTIAL_PAYMENT_COVERAGE_UNRESOLVED';
      const paid=completed.length>0||(contract==='HISTORICAL'&&historicalCompleted.length>0&&allLegacyMembershipCompleted);
      let held:boolean|null=null;
      let preparation:import('./finance.types.js').SettlementPreparationEligibility={kind:'UNAVAILABLE',reason:'APPROVED_AUTHORITY_REQUIRED'};
      if(current&&!error&&h.status==='APPROVED'&&!paid){
        const restriction=await readSettlementPaymentRestrictionInTransaction(tx,h.id,vendorId,live?.id??legacyLive[0]?.id);held=restriction.restricted;
        const unavailable=restriction.reason??(active.length||legacyLive.length?'ALREADY_ALLOCATED':null);
        preparation=unavailable?{kind:'UNAVAILABLE',reason:unavailable}:
          {kind:h.netPayableMinor===0?'FINANCIAL_CLOSURE_NO_EFT':'PAYOUT',reason:null};
      }
      const unpaid=current&&!error&&h.status==='APPROVED'&&h.netPayableMinor>0&&!paid;
      const row={settlementId:h.id,vendorId,currency:h.currency,contract,status:h.status,preparation,headerNetMinor:String(h.netPayableMinor),grossSalesMinor:String(h.grossSalesMinor),refundTotalMinor:String(h.refundTotalMinor),commissionMinor:String(h.commissionMinor),commissionVatMinor:String(h.commissionVatMinor),correctionCreditMinor:String(h.correctionCreditMinor),correctionDeductionMinor:String(h.correctionDeductionMinor),lineIds:h.lines.map(l=>l.id),ledgerIds:h.lines.map(l=>l.financeLedgerEntryId),verification:error?'UNKNOWN' as const:'VERIFIED' as const,reason:error,currentAuthority:current,approvedUnpaid:unpaid,preparedMinor:prepared,historicalExecutableMinor:executable,held,zeroClosure:current&&!error&&h.status==='APPROVED'&&h.netPayableMinor===0&&contract==='SETTLEMENT_SOURCES_V1'};
      // Former Vendor line/item identities never appear in Vendor responses.
      if(current||scope.audience==='ADMIN')dto.settlements.push(row);
      if(!current)continue;
      if(h.status==='DRAFT')add(vendorId,h.currency,contract,'DRAFT',error?null:String(h.netPayableMinor));
      if(h.status==='APPROVED'&&!paid&&h.netPayableMinor>0){add(vendorId,h.currency,contract,'APPROVED_UNPAID',error?null:String(h.netPayableMinor));if(contract==='HISTORICAL')add(vendorId,h.currency,contract,'HISTORICAL_EXECUTABLE',error?null:executable);}
      if(unpaid&&prepared!==null)add(vendorId,h.currency,contract,'PREPARED_SUBSET',prepared);
      if(unpaid&&held)add(vendorId,h.currency,contract,'HELD_SUBSET',String(h.netPayableMinor));
      if(row.zeroClosure)add(vendorId,h.currency,contract,'ZERO_CLOSURE','0');
      if(contract==='SETTLEMENT_SOURCES_V1')await readMonetaryApplications(tx,h.id); // same snapshot, no independent reader
    }
    for(const b of payouts){
      const a=allocations.find(a=>a.payoutBatchId===b.id);
      const kind=b.status==='CASHLESS_COMPLETED'?'HISTORICAL_CASHLESS':b.status==='PAID'&&b.paidAt?'RECORDED_PAYMENT':['DRAFT','REVIEW'].includes(b.status)?'PREPARED':'HISTORY';
      const relatedConflict=b.lines.some(l=>l.financeLedgerEntry.vendorId!==vendorId||(l.settlementApprovalLine&&(l.settlementApprovalLine.financeLedgerEntryId!==l.financeLedgerEntryId||l.settlementApprovalLine.settlementApproval.vendorId!==vendorId||l.settlementApprovalLine.settlementApproval.currency!==b.currency)));
      const invalidated=b.lines.some(l=>l.financeLedgerEntry.voidedAt||l.financeLedgerEntry.supersededByLedgerId);
      if(kind==='PREPARED'&&invalidated&&scope.audience==='VENDOR')continue;
      dto.payments.push({verification:relatedConflict||invalidated&&kind==='PREPARED'?'UNKNOWN':'VERIFIED',reason:relatedConflict?'PAYMENT_RELATED_OWNER_CONFLICT':invalidated&&kind==='PREPARED'?'PAYMENT_AUTHORITY_INVALIDATED':null,payoutId:b.id,vendorId,currency:b.currency,status:b.status,amountMinor:minor(b.netAmount),paidAt:b.paidAt?.toISOString()??null,kind,contract:a?.financialContract??'HISTORICAL',settlementId:a?.settlementApprovalId??null});
    }
    const financialSources=await sources(tx,vendorId);
    const directIds=new Set(financialSources.filter(s=>s.reference.type==='DIRECT_REFUND').map(s=>s.reference.id));
    dto.pipeline.push(...(await readSettlementPipelineInTransaction(tx,vendorId,snapshot.asOf)).filter(p=>!directIds.has(p.ledgerId)));
    dto.sources.push(...financialSources);
  }
  for(const p of dto.pipeline){
    if(p.position==='UNKNOWN'){add(p.vendorId,p.currency,'UNOWNED_LEDGER_ESTIMATE','PENDING_MATURITY',null,true);add(p.vendorId,p.currency,'UNOWNED_LEDGER_ESTIMATE','ELIGIBLE_UNAPPROVED',null,true);}
    else add(p.vendorId,p.currency,'UNOWNED_LEDGER_ESTIMATE',p.position,p.netMinor===null?null:integer(p.netMinor).toString(),true);
  }
  for(const s of dto.sources)add(s.vendorId,s.currency,s.reference.type,'AVAILABLE_SOURCE',s.availableMinor);
  dto.amounts=[...totals.values()];dto.coverage.settlements=dto.settlements.length;dto.coverage.sources=dto.sources.length;
  dto.coverage.unknown=dto.settlements.filter(s=>s.verification==='UNKNOWN'||(s.contract==='HISTORICAL'&&s.approvedUnpaid&&s.historicalExecutableMinor===null)).length+dto.sources.filter(s=>s.verification==='UNKNOWN').length+dto.pipeline.filter(p=>p.position==='UNKNOWN').length;
  if(scope.audience==='ADMIN')dto.vendorBreakdown=vendors.map(v=>{
    const settlements=dto.settlements.filter(s=>s.vendorId===v.id);
    const sources=dto.sources.filter(s=>s.vendorId===v.id);
    const pipeline=dto.pipeline.filter(s=>s.vendorId===v.id);
    return {vendorId:v.id,vendorName:v.name,amounts:[...vendorTotals.get(v.id)!.values()],coverage:{vendors:1,settlements:settlements.length,sources:sources.length,unknown:settlements.filter(s=>s.verification==='UNKNOWN'||(s.contract==='HISTORICAL'&&s.approvedUnpaid&&s.historicalExecutableMinor===null)).length+sources.filter(s=>s.verification==='UNKNOWN').length+pipeline.filter(p=>p.position==='UNKNOWN').length}};
  });
  return dto;
}

export async function getFinancePosition(scope:FinanceReadScope){
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    return readFinancePositionInTransaction(tx,scope);
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}

/** Caller-owned RR/READ ONLY snapshot; exact membership, never current item quantities. */
export async function readSettlementOrdersInTransaction(tx:Tx,scope:FinanceReadScope,id:string):Promise<import('./finance.types.js').SettlementOrderDetail|null>{
 if(!scope.vendorId)throw new Error('FINANCE_READ_VENDOR_REQUIRED');
 const header=await tx.settlementApproval.findFirst({where:{id,vendorId:scope.vendorId},include:{lines:{include:{financeLedgerEntry:{include:{vendorAllocation:{include:{order:true}}}}}},correctionCreditLines:true,correctionDeductionLines:true,replacementSettlementApproval:{select:{id:true,vendorId:true}}}});
 if(!header)return null;
 const position=await readFinancePositionInTransaction(tx,scope),authority=position.settlements.find(s=>s.settlementId===id);
 if(!authority)return null;
 if(scope.audience==='VENDOR'&&['APPLICATION_RELATED_SOURCE_OWNER_CONFLICT','PAYMENT_RELATED_AUTHORITY_CONFLICT'].includes(authority.reason??''))return null;
 const {quantityFromSnapshot}=await import('./sale-quantity-evidence.service.js');
 type Row=import('./finance.types.js').SettlementOrderRow;type Quantity=import('./finance.types.js').SettlementQuantity;
 const quantity=():Quantity=>({verification:'NOT_APPLICABLE',total:null,knownSubtotal:'0',records:0,unknownRecords:0});
 const addQuantity=(q:Quantity,proof:ReturnType<typeof quantityFromSnapshot>)=>{q.records++;if(proof)q.knownSubtotal=(BigInt(q.knownSubtotal)+proof.items.reduce((s,i)=>s+BigInt(i.quantity),0n)).toString();else q.unknownRecords++;q.verification=q.unknownRecords?'UNKNOWN':'VERIFIED';q.total=q.unknownRecords?null:q.knownSubtotal;};
 const groups=new Map<string,Row>(),seen=new Set<string>(),totalQuantity=quantity();
 const directRefunds:import('./finance.types.js').SettlementOrderDetail['directRefunds']=[],applications:import('./finance.types.js').SettlementOrderDetail['applications']=[];
 for(const line of header.lines){
  const ledger=line.financeLedgerEntry,allocation=ledger.vendorAllocation,snap=line.sourceSnapshotJson&&typeof line.sourceSnapshotJson==='object'&&!Array.isArray(line.sourceSnapshotJson)?line.sourceSnapshotJson:null;
  if(seen.has(ledger.id))throw new Error('SETTLEMENT_ORDER_MEMBERSHIP_DUPLICATE');seen.add(ledger.id);
  const associated=ledger.vendorId===header.vendorId&&allocation&&snap?.financeLedgerEntryId===ledger.id&&snap?.vendorAllocationId===allocation.id&&snap?.sourceShopifyOrderId===allocation.order.id&&allocation.sourceShopifyOrderId===allocation.order.id;
  const localOrderId=associated?allocation.order.id:null;
  if(line.lineType==='SALE'){
   const identity=associated?{financeLedgerEntryId:ledger.id,economicVendorId:header.vendorId,localOrderId:allocation.order.id,sourceShopifyOrderId:allocation.order.sourceShopifyOrderId,vendorAllocationId:allocation.id,currency:header.currency,frozenGrossMinor:String(line.amountMinor)}:null;
   const proof=identity?quantityFromSnapshot(line.sourceSnapshotJson,identity):null;
   // Missing association gets its own exact-member row; never merge unrelated unknown Orders.
   const key=localOrderId?JSON.stringify([localOrderId,header.vendorId,header.currency]):JSON.stringify(['UNKNOWN',line.id]);
   let row=groups.get(key);if(!row){row={localOrderId,orderNumber:associated?(typeof snap?.sourceShopifyOrderNumber==='string'?snap.sourceShopifyOrderNumber:allocation.order.sourceShopifyOrderNumber):null,association:associated?'VERIFIED':'UNKNOWN',lineIds:[],ledgerIds:[],quantity:quantity(),salesMinor:'0',commissionMinor:'0',commissionVatMinor:'0',netSaleEntitlementMinor:'0'};groups.set(key,row);}
   row.lineIds.push(line.id);row.ledgerIds.push(ledger.id);addQuantity(row.quantity,proof);addQuantity(totalQuantity,proof);
   for(const [key,value]of [['salesMinor',line.amountMinor],['commissionMinor',line.commissionMinor],['commissionVatMinor',line.commissionVatMinor],['netSaleEntitlementMinor',line.payableImpactMinor]]as const)row[key]=(BigInt(row[key])+integer(value)).toString();
  }else if(line.lineType==='REFUND')directRefunds.push({lineId:line.id,ledgerId:ledger.id,
    reference:position.sources.find(s=>s.reference.type==='DIRECT_REFUND'&&s.reference.id===ledger.id&&s.verification==='VERIFIED')?.reference as import('./finance.types.js').FinancialSourceReference|undefined,localOrderId,amountMinor:integer(line.amountMinor).toString(),commissionMinor:integer(line.commissionMinor).toString(),commissionVatMinor:integer(line.commissionVatMinor).toString(),payableImpactMinor:integer(line.payableImpactMinor).toString(),quantity:quantity()});
  else if(authority.contract==='HISTORICAL')applications.push({id:line.id,type:'REFUND_ADJUSTMENT',amountMinor:integer(line.amountMinor).toString(),signedEffectMinor:integer(line.payableImpactMinor).toString(),representation:'HISTORICAL_LINE',includedInBase:false,status:header.status});
 }
 const calculation=authority.contract==='UNKNOWN'?null:await readMonetaryCalculation(tx,id);
 if(authority.contract==='SETTLEMENT_SOURCES_V1')for(const a of await readMonetaryApplications(tx,id))applications.push({id:a.id,type:a.sourceType,...(a.directRefundLedgerId&&authority.verification==='VERIFIED'?{reference:{type:'DIRECT_REFUND' as const,id:a.directRefundLedgerId}}:{}),amountMinor:integer(a.amountMinor).toString(),signedEffectMinor:integer(a.signedEffectMinor).toString(),representation:'TARGET_APPLICATION',includedInBase:a.sourceType==='CORRECTION_CREDIT',status:a.status});
 else if(authority.contract==='HISTORICAL')for(const [type,lines]of [['CORRECTION_CREDIT',header.correctionCreditLines],['CORRECTION_DEDUCTION',header.correctionDeductionLines]]as const)for(const l of lines)applications.push({id:l.id,type,amountMinor:integer(l.amountMinor).toString(),signedEffectMinor:(integer(l.amountMinor)*(type==='CORRECTION_CREDIT'?1n:-1n)).toString(),representation:'HISTORICAL_CORRECTION',includedInBase:false,status:l.status});
 const historicalPayments=await tx.payoutBatch.findMany({where:{vendorId:header.vendorId,currency:header.currency,OR:[{lines:{some:{settlementApprovalLineId:{in:header.lines.map(l=>l.id)}}}},{lines:{some:{settlementApprovalLineId:null,financeLedgerEntryId:{in:header.lines.map(l=>l.financeLedgerEntryId)}}}},{correctionCreditLines:{some:{settlementCreditLineId:{in:header.correctionCreditLines.map(l=>l.id)}}}},{correctionDeductionLines:{some:{settlementDeductionLineId:{in:header.correctionDeductionLines.map(l=>l.id)}}}}]},select:{id:true}});
 const paymentIds=new Set(historicalPayments.map(p=>p.id));
 if(scope.audience==='VENDOR'&&position.payments.some(p=>(p.settlementId===id||paymentIds.has(p.payoutId))&&p.reason==='PAYMENT_RELATED_OWNER_CONFLICT'))return null;
 const relationship=header.replacesSettlementApprovalId?await tx.settlementApproval.findFirst({where:{id:header.replacesSettlementApprovalId,vendorId:header.vendorId},select:{id:true}}):null;
 return {version:1,asOf:position.asOf,timezone:'Europe/Istanbul',readOnly:true,settlementId:header.id,vendorId:header.vendorId,currency:header.currency,status:header.status,contract:authority.contract,preparation:authority.preparation,currentAuthority:authority.currentAuthority,verification:authority.verification,reason:authority.reason,createdAt:header.createdAt.toISOString(),approvedAt:header.approvedAt?.toISOString()??null,cancelledAt:header.cancelledAt?.toISOString()??null,totals:{salesMinor:integer(header.grossSalesMinor).toString(),refundMinor:integer(header.refundTotalMinor).toString(),commissionMinor:integer(header.commissionMinor).toString(),commissionVatMinor:integer(header.commissionVatMinor).toString(),netMinor:integer(header.netPayableMinor).toString(),correctionCreditMinor:integer(header.correctionCreditMinor).toString(),correctionDeductionMinor:integer(header.correctionDeductionMinor).toString(),baseNetMinor:calculation?integer(calculation.baseNetMinor).toString():null},quantity:totalQuantity,orders:[...groups.values()],directRefunds,applications,payments:position.payments.filter(p=>p.settlementId===id||paymentIds.has(p.payoutId)),replacesSettlementId:relationship?.id??null,replacementSettlementId:header.replacementSettlementApproval?.vendorId===header.vendorId?header.replacementSettlementApproval.id:null};
}
export async function getSettlementOrderDetail(scope:FinanceReadScope,id:string){return prisma.$transaction(async tx=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;return readSettlementOrdersInTransaction(tx,scope,id);},{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});}

export class FinanceRegistryQueryError extends Error {}
const registryInvalid=():never=>{throw new FinanceRegistryQueryError('Invalid registry query or cursor/context mismatch.');};
const registryStable=(value:unknown):string=>JSON.stringify(value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0)):value);
export function parseRegistryQuery(kind:import('./finance.types.js').RegistryKind,input:unknown={}){
 if(!input||typeof input!=='object'||Array.isArray(input))return registryInvalid();
 const raw=input as Record<string,unknown>, common=['q','currency','verification','from','before','datePresence','cursor'];
 const allowed=[...common,...(kind==='settlements'?['status','contract','dateField']:['type','lifecycle','lifecycleMissing'])];
 if(Object.keys(raw).some(k=>!allowed.includes(k)))return registryInvalid();
 for(const [k,v] of Object.entries(raw))if(k!=='lifecycleMissing'&&(typeof v!=='string'||(k!=='q'&&!v.length)))return registryInvalid();
 const text=(k:string)=>raw[k]===undefined?null:String(raw[k]);
 const pick=(k:string,values:string[],fallback:string|null=null)=>{const v=text(k);if(v!==null&&!values.includes(v))return registryInvalid();return v??fallback;};
 const date=(k:string)=>{const v=text(k);if(v!==null&&(!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v))return registryInvalid();return v;};
 const q=(text('q')??'').trim().toLowerCase();if(q.length>512)return registryInvalid();
 const query:import('./finance.types.js').NormalizedRegistryQuery={q,currency:text('currency'),verification:pick('verification',['VERIFIED','UNKNOWN']),from:date('from'),before:date('before'),datePresence:pick('datePresence',['all','known','unknown'],'all') as 'all'|'known'|'unknown'};
 if(query.from&&query.before&&query.from>=query.before||query.datePresence==='unknown'&&(query.from||query.before))return registryInvalid();
 if(kind==='settlements')Object.assign(query,{status:pick('status',['DRAFT','APPROVED','CANCELLED']),contract:pick('contract',['HISTORICAL','SETTLEMENT_SOURCES_V1','UNKNOWN']),dateField:pick('dateField',['createdAt','approvedAt','cancelledAt'],'createdAt')});
 else {const missing=raw.lifecycleMissing;if(missing!==undefined&&![true,false,'true','false'].includes(missing as never))return registryInvalid();Object.assign(query,{type:pick('type',['REFUND_ADJUSTMENT','VENDOR_DEBT','CORRECTION_CREDIT','CORRECTION_DEDUCTION','DIRECT_REFUND']),lifecycle:text('lifecycle'),lifecycleMissing:missing===undefined?null:missing===true||missing==='true'});if(query.lifecycleMissing===true&&query.lifecycle!==null)return registryInvalid();}
 return {query,cursor:text('cursor')};
}
type RegistryPosition={createdAt?:string;establishedAt?:string|null;type?:string;id:string};
function registryCursor(kind:import('./finance.types.js').RegistryKind,scope:FinanceReadScope,options:import('./finance.types.js').RegistryReadOptions,parsed:ReturnType<typeof parseRegistryQuery>){
 const binding={actorId:options.actorId??'',audience:scope.audience,vendorId:scope.vendorId,pageSize:50,query:parsed.query};
 let position:RegistryPosition|null=null;
 if(parsed.cursor){try{if(parsed.cursor.length>32768||!/^[A-Za-z0-9_-]+$/.test(parsed.cursor))return registryInvalid();const raw=Buffer.from(parsed.cursor,'base64url').toString('utf8');if(Buffer.from(raw).toString('base64url')!==parsed.cursor)return registryInvalid();const v=JSON.parse(raw);if(!v||Object.keys(v).sort().join(',')!=='binding,position,registry,v'||v.v!==1||v.registry!==kind||registryStable(v.binding)!==registryStable(binding))return registryInvalid();const p=v.position;if(!p||typeof p.id!=='string'||!p.id)return registryInvalid();const keys=kind==='settlements'?'createdAt,id':'establishedAt,id,type';if(Object.keys(p).sort().join(',')!==keys)return registryInvalid();const date=kind==='settlements'?p.createdAt:p.establishedAt;if(date!==null&&(typeof date!=='string'||!Number.isFinite(Date.parse(date))||new Date(date).toISOString()!==date))return registryInvalid();if(kind==='settlements'&&!date||kind==='sources'&&!isFinancialSourceType(p.type))return registryInvalid();position=p;}catch{return registryInvalid();}}
 return {position,encode:(position:RegistryPosition)=>Buffer.from(JSON.stringify({v:1,registry:kind,binding,position})).toString('base64url')};
}
function registryMatches(query:import('./finance.types.js').NormalizedRegistryQuery,row:{currency:string;verification:string;date:string|null;status?:string;contract?:string;type?:string;lifecycle?:string|null},refs:string[]){
 if(query.currency!==null&&row.currency!==query.currency||query.verification!==null&&row.verification!==query.verification)return false;
 if(query.status&&row.status!==query.status||query.contract&&row.contract!==query.contract||query.type&&row.type!==query.type||query.lifecycle!==undefined&&query.lifecycle!==null&&row.lifecycle!==query.lifecycle)return false;
 if(query.lifecycleMissing!==undefined&&query.lifecycleMissing!==null&&query.lifecycleMissing!==(row.lifecycle===null))return false;
 if(query.datePresence==='known'&&!row.date||query.datePresence==='unknown'&&row.date!==null)return false;
 if(query.from&&(!row.date||row.date<query.from)||query.before&&(!row.date||row.date>=query.before))return false;
 return !query.q||refs.some(ref=>ref.toLowerCase().includes(query.q));
}
const ordinal=(a:string,b:string)=>a<b?-1:a>b?1:0;
function compareSourcePosition(a:RegistryPosition,b:RegistryPosition){const ad=a.establishedAt??null,bd=b.establishedAt??null;return ad===null&&bd!==null?1:ad!==null&&bd===null?-1:ad!==bd?ordinal(bd!,ad!):ordinal(a.type!,b.type!)||ordinal(a.id,b.id);}
export async function getSettlementRegistry(scope:FinanceReadScope,options:import('./finance.types.js').RegistryReadOptions={}):Promise<import('./finance.types.js').SettlementRegistry>{
 if(!scope.vendorId)throw new Error('FINANCE_READ_VENDOR_REQUIRED');
 const parsed=parseRegistryQuery('settlements',options.query??{}),cursor=registryCursor('settlements',scope,options,parsed);
 return prisma.$transaction(async tx=>{
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;const position=await readFinancePositionInTransaction(tx,scope);const allowed=new Map(position.settlements.map(s=>[s.settlementId,s]));
  const headers=await tx.settlementApproval.findMany({where:{vendorId:scope.vendorId!,id:{in:[...allowed.keys()]}},include:{lines:{include:{financeLedgerEntry:{include:{vendorAllocation:{include:{order:true}},refundEvidenceSnapshot:true}}}},correctionCreditLines:{include:{credit:{include:{authority:true}}}},correctionDeductionLines:{include:{deduction:{include:{authority:true}}}}}});
  const ownHeaderRows=await tx.settlementApproval.findMany({where:{vendorId:scope.vendorId!},select:{id:true,replacesSettlementApprovalId:true}});const ownHeaders=new Set(ownHeaderRows.map(h=>h.id));const ownSources=new Set(position.sources.map(s=>JSON.stringify([s.reference.type,s.reference.id])));
  const apps=parsed.query.q?await tx.$queryRaw<Array<{settlementApprovalId:string;sourceType:string;directRefundLedgerId:string|null;refundAdjustmentId:string|null;debtEventId:string|null;correctionCreditId:string|null;correctionDeductionId:string|null}>>`SELECT "settlementApprovalId","sourceType","directRefundLedgerId","refundAdjustmentId","debtEventId","correctionCreditId","correctionDeductionId" FROM "SettlementMonetaryApplication" WHERE "vendorId"=${scope.vendorId}`:[];
  const applicationRefs=new Map<string,string[]>();
  if(parsed.query.q){
    const refunds=await tx.refundEvidenceSnapshot.findMany({where:{historicalEconomicVendorId:scope.vendorId!},
      select:{refundFinanceLedgerEntryId:true,refundRecordId:true,sourceShopifyRefundId:true,sourceShopifyOrderId:true}});
    for(const r of refunds) applicationRefs.set(JSON.stringify(['DIRECT_REFUND',r.refundFinanceLedgerEntryId]),
      [r.refundRecordId,r.sourceShopifyRefundId,r.sourceShopifyOrderId]);
  }
  if(parsed.query.q){
   const [refunds,credits,deductions]=await Promise.all([
    tx.settlementRefundAdjustment.findMany({where:{vendorId:scope.vendorId!},include:{refundFinanceLedgerEntry:{include:{refundEvidenceSnapshot:true}}}}),
    tx.financialCorrectionCredit.findMany({where:{vendorId:scope.vendorId!},include:{authority:true}}),
    tx.financialCorrectionDeduction.findMany({where:{vendorId:scope.vendorId!},include:{authority:true}}),
   ]);
   for(const r of refunds){const e=r.refundFinanceLedgerEntry.refundEvidenceSnapshot;if(e&&e.historicalEconomicVendorId===scope.vendorId&&e.refundFinanceLedgerEntryId===r.refundFinanceLedgerEntryId)applicationRefs.set(JSON.stringify(['REFUND_ADJUSTMENT',r.id]),[e.sourceShopifyRefundId,...(e.refundRecordId?[e.refundRecordId]:[])]);}
   for(const [type,rows]of [['CORRECTION_CREDIT',credits],['CORRECTION_DEDUCTION',deductions]]as const)for(const r of rows)if(r.authority.vendorId===scope.vendorId&&r.authority.currency===r.currency)applicationRefs.set(JSON.stringify([type,r.id]),[r.authorityId]);
  }
  const matching=headers.filter(h=>{
   const a=allowed.get(h.id)!;const refs=[h.id];if(parsed.query.q){
    if(h.replacesSettlementApprovalId&&ownHeaders.has(h.replacesSettlementApprovalId))refs.push(h.replacesSettlementApprovalId);for(const successor of ownHeaderRows.filter(s=>s.replacesSettlementApprovalId===h.id))refs.push(successor.id);
    for(const l of h.lines){const ledger=l.financeLedgerEntry,allocation=ledger.vendorAllocation;const snap=l.sourceSnapshotJson&&typeof l.sourceSnapshotJson==='object'&&!Array.isArray(l.sourceSnapshotJson)?l.sourceSnapshotJson:null;
     if(ledger.vendorId!==h.vendorId)continue;
     if(allocation&&snap?.financeLedgerEntryId===ledger.id&&snap?.vendorAllocationId===allocation.id&&snap?.sourceShopifyOrderId===allocation.order.id&&allocation.sourceShopifyOrderId===allocation.order.id){refs.push(allocation.order.id,allocation.order.sourceShopifyOrderId);const label=typeof snap.sourceShopifyOrderNumber==='string'?snap.sourceShopifyOrderNumber:allocation.order.sourceShopifyOrderNumber;if(label)refs.push(label);}
     const e=ledger.refundEvidenceSnapshot;if(e&&e.historicalEconomicVendorId===h.vendorId&&e.refundFinanceLedgerEntryId===ledger.id){refs.push(e.sourceShopifyRefundId);if(e.refundRecordId)refs.push(e.refundRecordId);}
     if(l.lineType==='REFUND' && ownSources.has(JSON.stringify(['DIRECT_REFUND',ledger.id])))
       refs.push(ledger.id,'DIRECT_REFUND:'+ledger.id);
     if(l.settlementRefundAdjustmentId&&ownSources.has(JSON.stringify(['REFUND_ADJUSTMENT',l.settlementRefundAdjustmentId])))refs.push(l.settlementRefundAdjustmentId,'REFUND_ADJUSTMENT:'+l.settlementRefundAdjustmentId);
    }
    for(const c of h.correctionCreditLines)if(c.credit.vendorId===h.vendorId&&c.credit.currency===h.currency)refs.push(c.creditId,'CORRECTION_CREDIT:'+c.creditId,c.credit.authorityId);
    for(const c of h.correctionDeductionLines)if(c.deduction.vendorId===h.vendorId&&c.deduction.currency===h.currency)refs.push(c.deductionId,'CORRECTION_DEDUCTION:'+c.deductionId,c.deduction.authorityId);
    for(const app of apps.filter(app=>app.settlementApprovalId===h.id)){const id=app.directRefundLedgerId??app.refundAdjustmentId??app.debtEventId??app.correctionCreditId??app.correctionDeductionId;if(id&&ownSources.has(JSON.stringify([app.sourceType,id])))refs.push(id,app.sourceType+':'+id,...(applicationRefs.get(JSON.stringify([app.sourceType,id]))??[]));}
   }
   const date=h[parsed.query.dateField??'createdAt'];return registryMatches(parsed.query,{currency:h.currency,verification:a.verification,status:h.status,contract:a.contract,date:date?.toISOString()??null},refs);
  });
  const rows=await tx.settlementApproval.findMany({where:{vendorId:scope.vendorId!,id:{in:matching.map(h=>h.id)},...(cursor.position?{OR:[{createdAt:{lt:new Date(cursor.position.createdAt!)}},{createdAt:new Date(cursor.position.createdAt!),id:{lt:cursor.position.id}}]}:{})},orderBy:[{createdAt:'desc'},{id:'desc'}],take:51});
  const visible=rows.slice(0,50),hasMore=rows.length>50,last=visible.at(-1);
  return {version:1,asOf:position.asOf,vendorId:scope.vendorId!,readOnly:true,page:{requestCursor:parsed.cursor,nextCursor:hasMore&&last?cursor.encode({createdAt:last.createdAt.toISOString(),id:last.id}):null,totalRecords:headers.length,matchingCount:matching.length,query:parsed.query},coverage:{limit:50,returned:visible.length,hasMore,complete:!parsed.cursor&&visible.length===headers.length},settlements:visible.map(h=>{const a=allowed.get(h.id)!;return {settlementId:h.id,vendorId:h.vendorId,currency:h.currency,status:h.status,createdAt:h.createdAt.toISOString(),approvedAt:h.approvedAt?.toISOString()??null,cancelledAt:h.cancelledAt?.toISOString()??null,contract:a.contract,preparation:a.preparation,currentAuthority:a.currentAuthority,verification:a.verification,reason:a.reason,totals:{salesMinor:String(h.grossSalesMinor),refundMinor:String(h.refundTotalMinor),commissionMinor:String(h.commissionMinor),commissionVatMinor:String(h.commissionVatMinor),netMinor:String(h.netPayableMinor),correctionCreditMinor:String(h.correctionCreditMinor),correctionDeductionMinor:String(h.correctionDeductionMinor),baseNetMinor:null}};})};
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}

const financialSourceTypes=['REFUND_ADJUSTMENT','VENDOR_DEBT','CORRECTION_CREDIT','CORRECTION_DEDUCTION','DIRECT_REFUND'] as const;
export const isFinancialSourceType=(value:string):value is import('./finance.types.js').FinancialSourceType=>financialSourceTypes.includes(value as typeof financialSourceTypes[number]);
/** All existing residual authority remains in sources(); this projection never sums history to obtain capacity. */
export async function readFinancialSourceHistoryInTransaction(tx:Tx,scope:FinanceReadScope,reference?:import('./finance.types.js').FinancialSourceReference,registryOptions:import('./finance.types.js').RegistryReadOptions={}):Promise<import('./finance.types.js').FinancialSourceRegistry|import('./finance.types.js').FinancialSourceHistoryDetail|null>{
 if(!scope.vendorId)throw Error('FINANCE_READ_VENDOR_REQUIRED');
 const [snapshot]=await tx.$queryRaw<Array<{asOf:Date;isolation:string;readOnly:string}>>`SELECT transaction_timestamp() AS "asOf",current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS "readOnly"`;
 if(snapshot.isolation!=='repeatable read'||snapshot.readOnly!=='on')throw Error('FINANCE_READ_SNAPSHOT_REQUIRED');
 const vendorId=scope.vendorId,asOf=snapshot.asOf.toISOString(),ownedScope={audience:scope.audience,vendorId};
 const where=(type:typeof financialSourceTypes[number])=>({vendorId,...(reference?{id:reference.id}:{})});
 const includeType=(type:typeof financialSourceTypes[number])=>!reference||reference.type===type;
 const [adjustments,debts,credits,deductions]=await Promise.all([
  includeType('REFUND_ADJUSTMENT')?tx.settlementRefundAdjustment.findMany({where:where('REFUND_ADJUSTMENT'),include:{originalOrder:true,refundFinanceLedgerEntry:{include:{refundEvidenceSnapshot:true}},applications:{include:{settlementApproval:true,settlementApprovalLine:true}},events:true}}):[],
  includeType('VENDOR_DEBT')?tx.vendorBalanceEvent.findMany({where:{...where('VENDOR_DEBT'),type:'VENDOR_DEBT_CREATED'},include:{financialCorrectionAuthority:{include:{acceptedEvidenceSnapshot:true}},financeLedgerEntry:{include:{refundEvidenceSnapshot:true}}}}):[],
  includeType('CORRECTION_CREDIT')?tx.financialCorrectionCredit.findMany({where:where('CORRECTION_CREDIT'),include:{authority:{include:{acceptedEvidenceSnapshot:true}},settlementLines:{include:{settlementApproval:true,payoutLines:{include:{payoutBatch:true}}}}}}):[],
  includeType('CORRECTION_DEDUCTION')?tx.financialCorrectionDeduction.findMany({where:where('CORRECTION_DEDUCTION'),include:{authority:{include:{acceptedEvidenceSnapshot:true}},settlementLines:{include:{settlementApproval:true,payoutLines:{include:{payoutBatch:true}}}},approvedCoverage:{include:{settlementApproval:true,payoutLines:{include:{payoutBatch:true}}}}}}):[],
 ]);
 if(reference&&reference.type!=='DIRECT_REFUND'&&!adjustments.length&&!debts.length&&!credits.length&&!deductions.length)return null;
 const parsed=reference?null:parseRegistryQuery('sources',registryOptions.query??{}),cursor=parsed?registryCursor('sources',scope,registryOptions,parsed):null;
 const searchRefs=new Map<string,string[]>();
 const positions=await sources(tx,vendorId);
 const diagnostic=await reconcilePayoutOffsetAuthorityInTransaction(tx,{vendorId,currency:'TRY',includeKnownAttribution:true,settlementAuthority:true});
 const owner=(v:string,c:string,currency:string)=>{if(v!==vendorId||c!==currency)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');};
 const settlementRef=async(id:string,currency:string)=>{
  const h=await tx.settlementApproval.findUnique({where:{id},include:{replacementSettlementApproval:{select:{id:true,vendorId:true,currency:true}}}});
  if(!h)throw Error('FINANCIAL_SOURCE_RELATED_RECORD_MISSING');owner(h.vendorId,h.currency,currency);
  if(h.replacementSettlementApproval)owner(h.replacementSettlementApproval.vendorId,h.replacementSettlementApproval.currency,currency);
  if(h.replacesSettlementApprovalId){const p=await tx.settlementApproval.findUnique({where:{id:h.replacesSettlementApprovalId},select:{vendorId:true,currency:true}});if(!p)throw Error('FINANCIAL_SOURCE_RELATED_RECORD_MISSING');owner(p.vendorId,p.currency,currency);}
  return {id:h.id,status:h.status,replacesSettlementId:h.replacesSettlementApprovalId,replacementSettlementId:h.replacementSettlementApproval?.id??null};
 };
 const payoutRef=(p:{id:string;vendorId:string;currency:string;status:string;paidAt:Date|null},currency:string)=>{owner(p.vendorId,p.currency,currency);return {id:p.id,status:p.status,paidAt:p.paidAt?.toISOString()??null};};
 type Detail=import('./finance.types.js').FinancialSourceHistoryDetail;type Entry=import('./finance.types.js').FinancialSourceHistoryEntry;
 const output:Detail[]=[];
 const build=async(type:typeof financialSourceTypes[number],id:string,currency:string,original:number,lifecycle:string|null,evidence:{vendorAllocationId:string;historicalEconomicVendorId:string;historicalSaleFinanceLedgerEntryId:string;sourceShopifyOrderId:string;sourceShopifyRefundId:string;refundRecordId:string|null;capturedAt?:Date}|null,correctionId:string|null,sourceDate?:Date)=>{
  const found=positions.find(p=>p.reference.type===type&&p.reference.id===id);
  const amounts:FinanceSourcePosition=found??{reference:{type,id},vendorId,currency,establishedAt:null,originalMinor:integer(original).toString(),legacyAppliedMinor:null,legacyReservedMinor:null,legacySettlementProvisionalMinor:'0',legacySettlementFinalizedMinor:'0',legacyReleasedMinor:'0',approvedCoverageMinor:'0',targetProvisionalMinor:'0',targetFinalizedMinor:'0',targetReleasedMinor:'0',availableMinor:null,verification:'UNKNOWN',reason:'SOURCE_AUTHORITY_UNRESOLVED'};
  if(amounts.vendorId!==vendorId||amounts.currency!==currency)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');
  const origin:Detail['origin']={verification:'UNKNOWN',localOrderId:null,orderNumber:null,refundRecordId:null,sourceShopifyRefundId:null,correctionAuthorityId:correctionId};
  if(evidence){if(evidence.historicalEconomicVendorId!==vendorId)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');const sale=await tx.financeLedgerEntry.findUnique({where:{id:evidence.historicalSaleFinanceLedgerEntryId},include:{vendorAllocation:{include:{order:true}}}});if(sale){if(sale.vendorId!==vendorId)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');const a=sale.vendorAllocation;if(a&&a.id===evidence.vendorAllocationId&&a.order.sourceShopifyOrderId===evidence.sourceShopifyOrderId){origin.verification='VERIFIED';origin.localOrderId=a.order.id;origin.orderNumber=a.order.sourceShopifyOrderNumber;origin.refundRecordId=evidence.refundRecordId;origin.sourceShopifyRefundId=evidence.sourceShopifyRefundId;}}}
  // Source-specific projection from the existing reconciled WP1 fields, never from loaded history.
  let outstandingMinor:string|null=null;
  if(amounts.verification==='VERIFIED'&&amounts.availableMinor!==null){
   if(type==='DIRECT_REFUND'||type==='REFUND_ADJUSTMENT'||type==='VENDOR_DEBT')outstandingMinor=amounts.legacyAppliedMinor===null?null:(BigInt(amounts.originalMinor)-BigInt(amounts.legacyAppliedMinor)-BigInt(amounts.targetFinalizedMinor)).toString();
   if(type==='CORRECTION_CREDIT')outstandingMinor=(BigInt(amounts.originalMinor)-BigInt(amounts.legacySettlementFinalizedMinor)-BigInt(amounts.targetFinalizedMinor)).toString();
   if(type==='CORRECTION_DEDUCTION')outstandingMinor=(BigInt(amounts.originalMinor)-BigInt(amounts.legacySettlementFinalizedMinor)-BigInt(amounts.approvedCoverageMinor)-BigInt(amounts.targetFinalizedMinor)).toString();
  }
  const diagnosed=diagnostic.sources.find(p=>p.sourceType===type&&p.sourceId===id);const known=diagnosed?.knownAttributableAppliedMinor;
  const row:Detail={version:1,asOf,timezone:'Europe/Istanbul',scope:ownedScope,readOnly:true,reference:{type,id},currency,direction:type==='CORRECTION_CREDIT'?'CREDIT':'OBLIGATION',lifecycle,establishedAt:amounts.establishedAt??sourceDate?.toISOString()??(origin.verification==='VERIFIED'?evidence?.capturedAt?.toISOString()??null:null),amounts,outstandingMinor,knownAttributableAppliedMinor:known===undefined?(amounts.verification==='VERIFIED'?amounts.legacyAppliedMinor:null):integer(known).toString(),origin,history:[],historyCoverage:{allLinkedRecordsLoaded:true,attributionComplete:amounts.verification==='VERIFIED'&&origin.verification==='VERIFIED',records:0}};output.push(row);searchRefs.set(JSON.stringify([type,id]),[id,type+':'+id,...(correctionId?[correctionId]:[]),...(origin.verification==='VERIFIED'?[origin.localOrderId,origin.orderNumber,origin.refundRecordId,origin.sourceShopifyRefundId,evidence?.sourceShopifyOrderId].filter((s):s is string=>Boolean(s)):[])]);return row;
 };
 const entry=async(row:Detail,type:string,id:string,status:string|null,amount:number|null,at:Date|null,settlementId:string|null=null,payoutId:string|null=null,corroborating=false)=>{
  const settlement=settlementId?await settlementRef(settlementId,row.currency):null;
  const p=payoutId?await tx.payoutBatch.findUnique({where:{id:payoutId}}):null;if(payoutId&&!p)throw Error('FINANCIAL_SOURCE_RELATED_RECORD_MISSING');
  row.history.push({recordType:type,id,status,amountMinor:amount===null?null:integer(amount).toString(),at:at?.toISOString()??null,corroborating,settlement,payout:p?payoutRef(p,row.currency):null});
 };
 if(includeType('DIRECT_REFUND')){
  const direct=positions.filter(p=>p.reference.type==='DIRECT_REFUND'&&(!reference||reference.id===p.reference.id));
  const ledgers=await tx.financeLedgerEntry.findMany({where:{vendorId,id:{in:direct.map(p=>p.reference.id)}},
    include:{refundEvidenceSnapshot:true,settlementApprovalLines:{include:{settlementApproval:true}},payoutBatchLines:{include:{payoutBatch:true}}}});
  for(const ledger of ledgers){
   const position=direct.find(p=>p.reference.id===ledger.id)!;
   const lifecycle=position.verification!=='VERIFIED'?'UNKNOWN':
     position.targetProvisionalMinor!=='0'||position.legacyReservedMinor!=='0'?'RESERVED':
     position.availableMinor==='0'?'APPLIED':position.targetFinalizedMinor!=='0'?'PARTIALLY_APPLIED':'OUTSTANDING';
   const row=await build('DIRECT_REFUND',ledger.id,'TRY',Number(position.originalMinor),lifecycle,ledger.refundEvidenceSnapshot,null);
   const refs=searchRefs.get(JSON.stringify(['DIRECT_REFUND',ledger.id]))!;
   for(const line of ledger.settlementApprovalLines){
    owner(line.settlementApproval.vendorId,line.settlementApproval.currency,row.currency);
    refs.push(line.id,line.settlementApprovalId);
    if(reference)await entry(row,'ORIGIN_SETTLEMENT_REFERENCE',line.id,line.settlementApproval.status,line.payableImpactMinor,
      line.settlementApproval.approvedAt,line.settlementApprovalId,null,true);
   }
   for(const member of ledger.payoutBatchLines){
    owner(member.payoutBatch.vendorId,member.payoutBatch.currency,row.currency);
    refs.push(member.payoutBatchId);
    if(reference)await entry(row,'HISTORICAL_PAYOUT_REFERENCE',member.id,member.payoutBatch.status,null,
      member.payoutBatch.paidAt,null,member.payoutBatchId,true);
   }
  }
 }
 for(const a of adjustments){const row=await build('REFUND_ADJUSTMENT',a.id,a.currencyCode,a.originalAmountMinor,a.status,a.refundFinanceLedgerEntry.refundEvidenceSnapshot,null);
  if(a.status==='CANCELLED' && await retiredOrder1001Adjustment(tx,a.id)){
   row.amounts.availableMinor='0';
   row.amounts.legacyAppliedMinor='0';
   row.amounts.legacyReservedMinor='0';
   row.amounts.verification='VERIFIED';
   row.amounts.reason=null;
   row.outstandingMinor='0';
  }
  const historical=diagnostic.sources.find(s=>s.sourceType==='REFUND_ADJUSTMENT'&&s.sourceId===a.id)?.historicalEvidence;
  if(historical && row.amounts.verification==='VERIFIED'){
   row.origin={verification:'VERIFIED',localOrderId:a.originalOrderId,orderNumber:a.originalOrder.sourceShopifyOrderNumber,
    refundRecordId:historical.refundRecordId,sourceShopifyRefundId:historical.sourceShopifyRefundId,correctionAuthorityId:null};
  }
  if(row.origin.localOrderId&&row.origin.localOrderId!==a.originalOrderId)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');if(!reference)continue;
  if(a.originalSettlementApprovalId)await entry(row,'ORIGIN_SETTLEMENT_REFERENCE',a.id,null,null,null,a.originalSettlementApprovalId,null,true);
  if(a.originalSettlementApprovalLineId){const originPayments=await tx.payoutBatchLine.findMany({where:{settlementApprovalLineId:a.originalSettlementApprovalLineId},include:{payoutBatch:true}});for(const p of originPayments)await entry(row,'ORIGIN_PAYOUT_REFERENCE',p.id,p.payoutBatch.status,null,p.payoutBatch.paidAt,a.originalSettlementApprovalId,p.payoutBatchId,true);}
  for(const l of a.applications){owner(l.settlementApproval.vendorId,l.currencyCode,a.currencyCode);if(l.settlementApprovalLine.settlementApprovalId!==l.settlementApprovalId||(l.settlementApprovalLine.settlementRefundAdjustmentId!==null&&l.settlementApprovalLine.settlementRefundAdjustmentId!==a.id)||l.settlementApprovalLine.settlementRefundAdjustmentApplicationId!==l.id)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');await entry(row,'HISTORICAL_APPLICATION',l.id,l.status,l.amountMinor,l.createdAt,l.settlementApprovalId);const payouts=await tx.payoutBatchLine.findMany({where:{settlementApprovalLineId:l.settlementApprovalLineId},include:{payoutBatch:true}});for(const p of payouts)await entry(row,'PAYOUT_REFERENCE',p.id,p.payoutBatch.status,null,p.payoutBatch.paidAt,l.settlementApprovalId,p.payoutBatchId,true);}
  for(const e of a.events)await entry(row,'SOURCE_EVENT',e.id,e.eventType,null,e.createdAt,null,null,true);
 }
 for(const d of debts){const a=d.financialCorrectionAuthority;if(a)owner(a.vendorId,a.currency,d.currency);const row=await build('VENDOR_DEBT',d.id,d.currency,-d.amountMinor,d.type,d.financeLedgerEntry?.refundEvidenceSnapshot??a?.acceptedEvidenceSnapshot??null,a?.id??null,a?.appliedAt);if(reference&&a){if(a.historicalApprovedSettlementId)await entry(row,'ORIGIN_SETTLEMENT_REFERENCE',a.id,null,null,a.historicalApprovedSettlementAt,a.historicalApprovedSettlementId,null,true);if(a.historicalPayoutBatchId)await entry(row,'ORIGIN_PAYOUT_REFERENCE',a.id,null,null,a.historicalPayoutPaidAt,null,a.historicalPayoutBatchId,true);}}
 for(const [type,rows]of [['CORRECTION_CREDIT',credits],['CORRECTION_DEDUCTION',deductions]]as const)for(const c of rows){owner(c.authority.vendorId,c.authority.currency,c.currency);const row=await build(type,c.id,c.currency,c.amountMinor,null,c.authority.acceptedEvidenceSnapshot,c.authorityId,c.authority.appliedAt);if(!reference)continue;
  if(c.authority.historicalApprovedSettlementId)await entry(row,'ORIGIN_SETTLEMENT_REFERENCE',c.authority.id,null,null,c.authority.historicalApprovedSettlementAt,c.authority.historicalApprovedSettlementId,null,true);if(c.authority.historicalPayoutBatchId)await entry(row,'ORIGIN_PAYOUT_REFERENCE',c.authority.id,null,null,c.authority.historicalPayoutPaidAt,null,c.authority.historicalPayoutBatchId,true);
  for(const l of c.settlementLines){owner(l.settlementApproval.vendorId,l.settlementApproval.currency,c.currency);const target=await tx.$queryRaw<Array<{id:string}>>`SELECT "settlementApprovalId" AS id FROM "SettlementMonetaryCalculation" WHERE "settlementApprovalId"=${l.settlementApprovalId}`;await entry(row,type==='CORRECTION_CREDIT'?'CREDIT_SETTLEMENT_OWNERSHIP':'DEDUCTION_SETTLEMENT_OWNERSHIP',l.id,l.status,l.amountMinor,l.createdAt,l.settlementApprovalId,null,target.length>0);for(const p of l.payoutLines)await entry(row,'PAYOUT_REFERENCE',p.id,p.status,p.amountMinor,p.paidAt??p.createdAt,l.settlementApprovalId,p.payoutBatchId,true);}
  if('approvedCoverage'in c&&c.approvedCoverage){const l=c.approvedCoverage;owner(l.vendorId,l.currency,c.currency);await entry(row,'APPROVED_DEDUCTION_COVERAGE',l.id,l.status,l.amountMinor,l.createdAt,l.settlementApprovalId);for(const p of l.payoutLines)await entry(row,'PAYOUT_REFERENCE',p.id,p.status,p.amountMinor,p.paidAt??p.createdAt,l.settlementApprovalId,p.payoutBatchId,true);}
 }
 for(const row of output){
  if(!reference)continue;
  const sourceWhere=row.reference.type==='REFUND_ADJUSTMENT'?{settlementRefundAdjustmentId:row.reference.id}:row.reference.type==='VENDOR_DEBT'?{vendorDebtOriginEventId:row.reference.id}:null;
  if(sourceWhere){const claims=await tx.payoutOffsetClaim.findMany({where:{vendorId,...sourceWhere},include:{events:true}});for(const c of claims){owner(c.vendorId,c.currency,row.currency);await entry(row,'R1_CLAIM',c.id,c.status,c.reservedAmountMinor,c.reservedAt,c.settlementApprovalId,c.payoutBatchId);for(const e of c.events)await entry(row,'CLAIM_EVENT',e.id,e.eventType,null,e.occurredAt,c.settlementApprovalId,c.payoutBatchId,true);if(row.reference.type==='VENDOR_DEBT'){const offsets=await tx.vendorBalanceEvent.findMany({where:{vendorId,type:'VENDOR_DEBT_OFFSET',sourceType:'r1_payout_offset_claim',sourceId:c.id}});for(const e of offsets){owner(e.vendorId,e.currency,row.currency);await entry(row,'ATTRIBUTABLE_DEBT_EVENT',e.id,e.type,e.amountMinor,e.createdAt,e.settlementApprovalId,e.payoutBatchId,true);}}}}
  const key=monetarySourceIdentity(row.reference.type,row.reference.id).key;
  const apps=await tx.$queryRaw<Array<{id:string;sourceType:string;sourceKey:string;vendorId:string;currency:string;amountMinor:number;status:string;establishedAt:Date;createdAt:Date;finalizedAt:Date|null;releasedAt:Date|null;settlementApprovalId:string}>>`SELECT * FROM "SettlementMonetaryApplication" WHERE "sourceKey"=${key} OR ("directRefundLedgerId"=${row.reference.id} AND ${row.reference.type}='DIRECT_REFUND') OR ("refundAdjustmentId"=${row.reference.id} AND ${row.reference.type}='REFUND_ADJUSTMENT') OR ("debtEventId"=${row.reference.id} AND ${row.reference.type}='VENDOR_DEBT') OR ("correctionCreditId"=${row.reference.id} AND ${row.reference.type}='CORRECTION_CREDIT') OR ("correctionDeductionId"=${row.reference.id} AND ${row.reference.type}='CORRECTION_DEDUCTION')`;
  for(const a of apps){owner(a.vendorId,a.currency,row.currency);if(a.sourceType!==row.reference.type||a.sourceKey!==key)throw Error('FINANCIAL_SOURCE_RELATED_IDENTITY_CONFLICT');await entry(row,'TARGET_APPLICATION',a.id,a.status,a.amountMinor,a.createdAt,a.settlementApprovalId);Object.assign(row.history[row.history.length-1],{finalizedAt:a.finalizedAt?.toISOString()??null,releasedAt:a.releasedAt?.toISOString()??null});const payments=await tx.settlementPaymentAllocation.findMany({where:{settlementApprovalId:a.settlementApprovalId},include:{payoutBatch:true}});for(const p of payments){owner(p.vendorId,p.currency,row.currency);await entry(row,'PAYMENT_UNIT_REFERENCE',p.id,p.status,p.paymentAmountMinor,p.payoutBatch.paidAt,a.settlementApprovalId,p.payoutBatchId,true);}}
  row.history.sort((a,b)=>(a.at??'').localeCompare(b.at??'')||a.recordType.localeCompare(b.recordType)||a.id.localeCompare(b.id));row.historyCoverage.records=row.history.length;
 }
 if(reference)return output[0]??null;

 if(parsed!.query.q){
  const links=new Map<string,{settlements:Set<string>;payouts:Set<string>;lines:Set<string>;targets:Set<string>}>();for(const row of output)links.set(JSON.stringify([row.reference.type,row.reference.id]),{settlements:new Set(),payouts:new Set(),lines:new Set(),targets:new Set()});
  const link=(type:string,id:string,settlement:string|null,payout:string|null,currency:string)=>{const row=output.find(r=>r.reference.type===type&&r.reference.id===id);if(!row)return;owner(vendorId,currency,row.currency);const l=links.get(JSON.stringify([type,id]))!;if(settlement)l.settlements.add(settlement);if(payout)l.payouts.add(payout);};
  for(const a of adjustments){const exact=links.get(JSON.stringify(['REFUND_ADJUSTMENT',a.id]))!;if(a.originalSettlementApprovalLineId)exact.lines.add(a.originalSettlementApprovalLineId);for(const l of a.applications)exact.lines.add(l.settlementApprovalLineId);if(a.originalSettlementApprovalId)link('REFUND_ADJUSTMENT',a.id,a.originalSettlementApprovalId,null,a.currencyCode);for(const l of a.applications){owner(l.settlementApproval.vendorId,l.currencyCode,a.currencyCode);if(l.settlementApprovalLine.settlementApprovalId!==l.settlementApprovalId||(l.settlementApprovalLine.settlementRefundAdjustmentId!==null&&l.settlementApprovalLine.settlementRefundAdjustmentId!==a.id)||l.settlementApprovalLine.settlementRefundAdjustmentApplicationId!==l.id)throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');link('REFUND_ADJUSTMENT',a.id,l.settlementApprovalId,null,a.currencyCode);}}
  for(const [type,rows]of [['CORRECTION_CREDIT',credits],['CORRECTION_DEDUCTION',deductions]]as const)for(const c of rows){if(c.authority.historicalApprovedSettlementId)link(type,c.id,c.authority.historicalApprovedSettlementId,null,c.currency);if(c.authority.historicalPayoutBatchId)link(type,c.id,null,c.authority.historicalPayoutBatchId,c.currency);for(const l of c.settlementLines){owner(l.settlementApproval.vendorId,l.settlementApproval.currency,c.currency);link(type,c.id,l.settlementApprovalId,null,c.currency);for(const p of l.payoutLines)link(type,c.id,null,p.payoutBatchId,c.currency);}if('approvedCoverage'in c&&c.approvedCoverage){owner(c.approvedCoverage.vendorId,c.approvedCoverage.currency,c.currency);link(type,c.id,c.approvedCoverage.settlementApprovalId,null,c.currency);for(const p of c.approvedCoverage.payoutLines)link(type,c.id,null,p.payoutBatchId,c.currency);}}
  for(const d of debts){const a=d.financialCorrectionAuthority;if(a?.historicalApprovedSettlementId)link('VENDOR_DEBT',d.id,a.historicalApprovedSettlementId,null,d.currency);if(a?.historicalPayoutBatchId)link('VENDOR_DEBT',d.id,null,a.historicalPayoutBatchId,d.currency);}
  const claims=await tx.payoutOffsetClaim.findMany({where:{vendorId}});for(const c of claims)link(c.sourceType,c.settlementRefundAdjustmentId??c.vendorDebtOriginEventId!,c.settlementApprovalId,c.payoutBatchId,c.currency);
  const apps=await tx.$queryRaw<Array<{sourceType:string;sourceKey:string;vendorId:string;currency:string;settlementApprovalId:string}>>`SELECT "sourceType","sourceKey","vendorId","currency","settlementApprovalId" FROM "SettlementMonetaryApplication" WHERE "vendorId"=${vendorId}`;
  for(const app of apps){let pair:string[];try{pair=JSON.parse(app.sourceKey);}catch{throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');}if(!Array.isArray(pair)||pair.length!==2||pair[0]!==app.sourceType||typeof pair[1]!=='string')throw Error('FINANCIAL_SOURCE_RELATED_OWNER_CONFLICT');link(app.sourceType,pair[1],app.settlementApprovalId,null,app.currency);links.get(app.sourceKey)?.targets.add(app.settlementApprovalId);}
  const settlements=await tx.settlementApproval.findMany({where:{id:{in:[...new Set([...links.values()].flatMap(l=>[...l.settlements]))]}}});
  const memberships=await tx.payoutBatchLine.findMany({where:{settlementApprovalLineId:{in:[...new Set([...links.values()].flatMap(l=>[...l.lines]))]}},select:{settlementApprovalLineId:true,payoutBatchId:true}});
  for(const l of links.values())for(const p of memberships)if(p.settlementApprovalLineId&&l.lines.has(p.settlementApprovalLineId))l.payouts.add(p.payoutBatchId);
  const payments=await tx.settlementPaymentAllocation.findMany({where:{settlementApprovalId:{in:[...new Set([...links.values()].flatMap(l=>[...l.targets]))]}}});for(const l of links.values())for(const p of payments)if(l.targets.has(p.settlementApprovalId)){const row=output.find(r=>links.get(JSON.stringify([r.reference.type,r.reference.id]))===l)!;owner(p.vendorId,p.currency,row.currency);l.payouts.add(p.payoutBatchId);}
  const payouts=await tx.payoutBatch.findMany({where:{id:{in:[...new Set([...links.values()].flatMap(l=>[...l.payouts]))]}}});
  for(const row of output){const key=JSON.stringify([row.reference.type,row.reference.id]),l=links.get(key)!;for(const id of l.settlements){const h=settlements.find(s=>s.id===id);if(!h)throw Error('FINANCIAL_SOURCE_RELATED_RECORD_MISSING');owner(h.vendorId,h.currency,row.currency);searchRefs.get(key)!.push(id);}for(const id of l.payouts){const p=payouts.find(p=>p.id===id);if(!p)throw Error('FINANCIAL_SOURCE_RELATED_RECORD_MISSING');owner(p.vendorId,p.currency,row.currency);searchRefs.get(key)!.push(id);}}
 }
 const positionOf=(row:Detail):RegistryPosition=>({id:row.reference.id,type:row.reference.type,establishedAt:row.establishedAt});
 const matching=output.filter(row=>registryMatches(parsed!.query,{currency:row.currency,verification:row.amounts.verification,type:row.reference.type,lifecycle:row.lifecycle,date:row.establishedAt},searchRefs.get(JSON.stringify([row.reference.type,row.reference.id]))!)).sort((a,b)=>compareSourcePosition(positionOf(a),positionOf(b)));
 const remaining=cursor!.position?matching.filter(row=>compareSourcePosition(positionOf(row),cursor!.position!)>0):matching;
 const visible=remaining.slice(0,50),hasMore=remaining.length>50,last=visible.at(-1);
 return {version:1,asOf,timezone:'Europe/Istanbul',scope:ownedScope,readOnly:true,page:{requestCursor:parsed!.cursor,nextCursor:hasMore&&last?cursor!.encode(positionOf(last)):null,totalRecords:output.length,matchingCount:matching.length,query:parsed!.query},coverage:{limit:50,returned:visible.length,totalSourceRecords:output.length,hasMore,complete:!parsed!.cursor&&visible.length===output.length},sources:visible.map(({history,historyCoverage,...row})=>row)};

}
export async function getFinancialSourceHistory(scope:FinanceReadScope,reference?:import('./finance.types.js').FinancialSourceReference,options:import('./finance.types.js').RegistryReadOptions={}){return prisma.$transaction(async tx=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;return readFinancialSourceHistoryInTransaction(tx,scope,reference,options);},{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});}

/** No writer helpers, coordination locks or independent nested transaction. */
const paymentMembers={lines:{include:{financeLedgerEntry:{select:{vendorId:true,voidedAt:true,supersededByLedgerId:true}},settlementApprovalLine:{select:{settlementApprovalId:true,financeLedgerEntryId:true}}}}} satisfies Prisma.PayoutBatchInclude;
function paymentVisible(b:{status:string;currency:string;lines:Array<{financeLedgerEntry:{vendorId:string;voidedAt:Date|null;supersededByLedgerId:string|null}}>},scope:FinanceReadScope){
 return scope.audience!=='VENDOR'||!['DRAFT','REVIEW'].includes(b.status)||b.lines.every(l=>l.financeLedgerEntry.vendorId===scope.vendorId&&!l.financeLedgerEntry.voidedAt&&!l.financeLedgerEntry.supersededByLedgerId);
}
function paymentRow(b:{id:string;vendorId:string;currency:string;status:string;createdAt:Date;paidAt:Date|null;netAmount:Prisma.Decimal;paymentReference:string|null}):import('./finance.types.js').PaymentHistoryRow{return {id:b.id,vendorId:b.vendorId,currency:b.currency,status:b.status,createdAt:b.createdAt.toISOString(),paidAt:b.paidAt?.toISOString()??null,amountMinor:minor(b.netAmount),paymentReference:b.paymentReference};}
export async function getPaymentRegistry(scope:FinanceReadScope,actorId:string,input:unknown={pagination:'keyset'}){
 if(!scope.vendorId)throw Error('FINANCE_READ_VENDOR_REQUIRED');
 const {historyQuery,historyWindow,referenceMatch}=await import('./finance-history-pagination.service.js');const protocol=historyQuery('payments',input,{actorId,audience:scope.audience,vendorId:scope.vendorId});
 return prisma.$transaction(async tx=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  const rows=(await tx.payoutBatch.findMany({where:{vendorId:scope.vendorId!},include:paymentMembers})).filter(b=>paymentVisible(b,scope)).map(paymentRow);
  const selected=rows.filter(b=>(protocol.query.status==='all'||b.status===protocol.query.status)&&referenceMatch(protocol.query.q,[b.id,b.paymentReference])&&(!(protocol.query.paidFrom||protocol.query.paidBefore)||(b.status==='PAID'&&b.paidAt!==null&&(!protocol.query.paidFrom||b.paidAt>=protocol.query.paidFrom)&&(!protocol.query.paidBefore||b.paidAt<protocol.query.paidBefore))));
  const window=historyWindow(rows,selected,protocol);const [clock]=await tx.$queryRaw<Array<{at:Date}>>`SELECT transaction_timestamp() AS at`;
  return {version:1 as const,scope:{vendorId:scope.vendorId!,audience:scope.audience},asOf:clock.at.toISOString(),readOnly:true as const,page:window.page,items:window.rows};
 },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
export async function readPaymentEvidenceInTransaction(tx:Tx,scope:FinanceReadScope,id:string):Promise<import('./finance.types.js').PaymentEvidence|null>{
 if(!scope.vendorId)throw Error('FINANCE_READ_VENDOR_REQUIRED');
 const b=await tx.payoutBatch.findFirst({where:{id,vendorId:scope.vendorId},include:{...paymentMembers,settlementPayment:true,r1CashlessCompletion:true,r1ReviewCancellationAttestation:true,payoutOffsetClaims:true,vendorBalanceEvents:{where:{type:'VENDOR_DEBT_OFFSET'},select:{id:true,vendorId:true,currency:true,amountMinor:true,sourceType:true,sourceId:true,settlementApproval:{select:{vendorId:true,currency:true}},financeLedgerEntry:{select:{vendorId:true}}}},
  correctionCreditLines:{include:{settlementCreditLine:{include:{credit:true}}}},correctionDeductionLines:{include:{settlementDeductionLine:{include:{deduction:true}}}},approvedDeductionLines:{include:{coverage:{include:{deduction:true}}}}}});
 if(!b||!paymentVisible(b,scope))return null;
 const own=(v:string,c:string)=>{if(v!==b.vendorId||c!==b.currency)throw Error('PAYMENT_EVIDENCE_RELATED_OWNER_CONFLICT');};
 for(const l of b.lines){if(l.financeLedgerEntry.vendorId!==b.vendorId||l.settlementApprovalLine&&l.settlementApprovalLine.financeLedgerEntryId!==l.financeLedgerEntryId)throw Error('PAYMENT_EVIDENCE_RELATED_OWNER_CONFLICT');}
 const ids=new Set(b.lines.flatMap(l=>l.settlementApprovalLine?[l.settlementApprovalLine.settlementApprovalId]:[]));
 const a=b.settlementPayment;if(a){own(a.vendorId,a.currency);ids.add(a.settlementApprovalId);if(minor(b.netAmount)!==String(a.paymentAmountMinor))throw Error('PAYMENT_EVIDENCE_AMOUNT_CONFLICT');}
 const sourceRows:import('./finance.types.js').PaymentEvidence['sources']=[];
 const source=async(type:import('./finance.types.js').FinancialSourceType,id:string,recordId:string,representation:string,status:string,amountMinor:string|null)=>{
  if(type==='DIRECT_REFUND'){
   const ledger=await tx.financeLedgerEntry.findUnique({where:{id},select:{vendorId:true,entryType:true,refundEvidenceSnapshot:{select:{currency:true}}}});
   if(!ledger||ledger.entryType!=='refund'||!ledger.refundEvidenceSnapshot)throw Error('PAYMENT_EVIDENCE_SOURCE_MISSING');
   own(ledger.vendorId,ledger.refundEvidenceSnapshot.currency);
  } else {
  const parent=type==='REFUND_ADJUSTMENT'?await tx.settlementRefundAdjustment.findUnique({where:{id},select:{vendorId:true,currencyCode:true}}):type==='VENDOR_DEBT'?await tx.vendorBalanceEvent.findUnique({where:{id},select:{vendorId:true,currency:true}}):type==='CORRECTION_CREDIT'?await tx.financialCorrectionCredit.findUnique({where:{id},select:{vendorId:true,currency:true}}):await tx.financialCorrectionDeduction.findUnique({where:{id},select:{vendorId:true,currency:true}});
  if(!parent)throw Error('PAYMENT_EVIDENCE_SOURCE_MISSING');own(parent.vendorId,'currencyCode'in parent?parent.currencyCode:parent.currency);
  }
  if(!sourceRows.some(x=>x.recordId===recordId&&x.representation===representation))sourceRows.push({reference:{type,id},recordId,representation,status,amountMinor,authorityVerification:'UNKNOWN',authorityReason:null});
 };
 for(const c of b.payoutOffsetClaims){own(c.vendorId,c.currency);ids.add(c.settlementApprovalId);await source(c.sourceType,c.settlementRefundAdjustmentId??c.vendorDebtOriginEventId!,c.id,'R1_CLAIM',c.status,String(c.reservedAmountMinor));}
 for(const l of b.correctionCreditLines){const s=l.settlementCreditLine;own(s.credit.vendorId,s.credit.currency);ids.add(s.settlementApprovalId);await source('CORRECTION_CREDIT',s.creditId,l.id,'PAYOUT_CORRECTION',l.status,String(l.amountMinor));}
 for(const l of b.correctionDeductionLines){const s=l.settlementDeductionLine;own(s.deduction.vendorId,s.deduction.currency);ids.add(s.settlementApprovalId);await source('CORRECTION_DEDUCTION',s.deductionId,l.id,'PAYOUT_CORRECTION',l.status,String(l.amountMinor));}
 for(const l of b.approvedDeductionLines){const s=l.coverage;own(s.vendorId,s.currency);ids.add(s.settlementApprovalId);await source('CORRECTION_DEDUCTION',s.deductionId,l.id,'APPROVED_DEDUCTION_COVERAGE',l.status,String(l.amountMinor));}
 const headers=await tx.settlementApproval.findMany({where:{id:{in:[...ids]}},include:{lines:{include:{financeLedgerEntry:{select:{vendorId:true,voidedAt:true,supersededByLedgerId:true}}}},correctionCreditLines:true,correctionDeductionLines:true}});
 if(headers.length!==ids.size)throw Error('PAYMENT_EVIDENCE_SETTLEMENT_MISSING');
 const settlements:import('./finance.types.js').PaymentEvidence['settlements']=[];
 for(const h of headers){own(h.vendorId,h.currency);if(h.lines.some(l=>l.financeLedgerEntry.vendorId!==b.vendorId))throw Error('PAYMENT_EVIDENCE_RELATED_OWNER_CONFLICT');
  const contract=await resolveSettlementFinancialContract(tx,h.id,b.vendorId);const conflict=await applicationIdentityError(tx,h.id,b.vendorId,h.currency);if(conflict)throw Error('PAYMENT_EVIDENCE_RELATED_OWNER_CONFLICT');
  settlements.push({id:h.id,status:h.status,contract:contract.contract,currentAuthority:h.lines.every(l=>!l.financeLedgerEntry.voidedAt&&!l.financeLedgerEntry.supersededByLedgerId)});
  for(const x of await readMonetaryApplications(tx,h.id)){const sid=x.directRefundLedgerId??x.refundAdjustmentId??x.debtEventId??x.correctionCreditId??x.correctionDeductionId;if(sid)await source(x.sourceType,sid,x.id,'SETTLEMENT_APPLICATION',x.status,String(x.amountMinor));}
  for(const l of h.lines.filter(l=>b.lines.some(p=>p.settlementApprovalLineId===l.id))){if(l.settlementRefundAdjustmentId)await source('REFUND_ADJUSTMENT',l.settlementRefundAdjustmentId,l.id,'SELECTED_HISTORICAL_LINE',h.status,String(l.amountMinor));}
 }

 // Reuse existing source-specific reconciliation. Recorded claim state alone is
 // not proof of attributable consumption or complete source provenance.
 const authorities=sourceRows.length?await sources(tx,b.vendorId):[];
 for(const row of sourceRows){const proof=authorities.find(a=>a.reference.type===row.reference.type&&a.reference.id===row.reference.id&&a.currency===b.currency);row.authorityVerification=proof?.verification==='VERIFIED'?'VERIFIED':'UNKNOWN';row.authorityReason=proof?.reason??(proof?null:'SOURCE_AUTHORITY_UNAVAILABLE');}
 const offsets:import('./finance.types.js').PaymentEvidence['offsets']=b.vendorBalanceEvents.map(event=>{
  own(event.vendorId,event.currency);if(event.settlementApproval)own(event.settlementApproval.vendorId,event.settlementApproval.currency);if(event.financeLedgerEntry?.vendorId&&event.financeLedgerEntry.vendorId!==b.vendorId)throw Error('PAYMENT_EVIDENCE_RELATED_OWNER_CONFLICT');const claim=event.sourceType==='r1_payout_offset_claim'?b.payoutOffsetClaims.find(c=>c.id===event.sourceId&&c.sourceType==='VENDOR_DEBT'&&c.status==='FINALIZED'&&c.reservedAmountMinor===event.amountMinor):undefined;
  return {id:event.id,amountMinor:String(event.amountMinor),representation:claim?'ATTRIBUTABLE_R1_OFFSET':'HISTORICAL_AGGREGATE_OFFSET',sourceReference:claim?.vendorDebtOriginEventId?{type:'VENDOR_DEBT',id:claim.vendorDebtOriginEventId}:null};
 });
 const referencedSourceAuthority=sourceRows.length?(sourceRows.every(r=>r.authorityVerification==='VERIFIED')?'VERIFIED' as const:'UNKNOWN' as const):'NOT_APPLICABLE' as const;
 const members=b.lines.map(l=>({id:l.id,ledgerId:l.financeLedgerEntryId,settlementLineId:l.settlementApprovalLineId,settlementId:l.settlementApprovalLine?.settlementApprovalId??null,amountMinor:minor(l.amountSnapshot)}));
 const membership=members.length>0&&members.every(l=>l.settlementId!==null)&&new Set(members.map(l=>l.ledgerId)).size===members.length?'VERIFIED' as const:'UNKNOWN' as const;
 // A historical header is attributable only when its complete exact membership is selected.
 // Multiple/partial historical headers never become a fabricated approved Payout total.
 const h=headers.length===1?headers[0]:null;
 const complete=h&&h.approvedAt!==null&&membership==='VERIFIED'&&h.lines.length===members.length&&h.lines.every(l=>members.some(p=>p.settlementLineId===l.id))&&h.correctionCreditLines.every(l=>b.correctionCreditLines.some(p=>p.settlementCreditLineId===l.id))&&h.correctionDeductionLines.every(l=>b.correctionDeductionLines.some(p=>p.settlementDeductionLineId===l.id));
 const approvedMinor=a?String(a.approvedAmountMinor):complete?String(h.netPayableMinor):null;
 if(a&&(!h||a.approvedAmountMinor!==h.netPayableMinor))throw Error('PAYMENT_EVIDENCE_AMOUNT_CONFLICT');
 if(a){
  // Validate captured identity without invoking the locking execution validator.
  const frozen=a.membershipJson as Record<string,unknown>|null;
  if(!frozen||frozen.settlementId!==a.settlementApprovalId||frozen.vendorId!==b.vendorId||frozen.currency!==b.currency||frozen.contract!==a.financialContract||frozen.net!==a.approvedAmountMinor||a.financialContract!==settlements.find(s=>s.id===a.settlementApprovalId)?.contract||!Array.isArray(frozen.lines))throw Error('PAYMENT_EVIDENCE_MEMBERSHIP_CONFLICT');
  const selected=new Map(h!.lines.map(l=>[l.id,l]));
  if(frozen.lines.length!==selected.size||new Set(frozen.lines.map(l=>l&&typeof l==='object'?(l as Record<string,unknown>).id:null)).size!==selected.size||frozen.lines.some((raw:unknown)=>{if(!raw||typeof raw!=='object')return true;const l=raw as Record<string,unknown>,actual=selected.get(String(l.id));return !actual||actual.financeLedgerEntryId!==l.ledger||actual.amountMinor!==l.amount||actual.commissionMinor!==l.commission||actual.commissionVatMinor!==l.vat||actual.payableImpactMinor!==l.net||actual.lineType!==l.type;}))throw Error('PAYMENT_EVIDENCE_MEMBERSHIP_CONFLICT');
  if(a.financialContract==='SETTLEMENT_SOURCES_V1'&&(!complete||b.lines.some(l=>!h!.lines.some(s=>s.id===l.settlementApprovalLineId&&s.financeLedgerEntryId===l.financeLedgerEntryId&&String(s.payableImpactMinor)===minor(l.amountSnapshot)))||minor(b.grossAmount)!==String(h!.grossSalesMinor)||minor(b.refundAmount)!==String(h!.refundTotalMinor)||minor(b.commissionAmount)!==String(h!.commissionMinor)||minor(b.commissionVatAmount)!==String(h!.commissionVatMinor)||minor(b.correctionCreditAmount)!==String(h!.correctionCreditMinor)||minor(b.correctionDeductionAmount)!==String(h!.correctionDeductionMinor)||b.r1OffsetTotalMinor!==0||b.correctionCreditLines.length>0||b.correctionDeductionLines.length>0||b.approvedDeductionLines.length>0))throw Error('PAYMENT_EVIDENCE_MEMBERSHIP_CONFLICT');
 }
 const related=await tx.settlementPaymentAllocation.findMany({where:{vendorId:b.vendorId,currency:b.currency,settlementApprovalId:{in:[...ids]},payoutBatchId:{not:b.id}},include:{payoutBatch:{select:{id:true,vendorId:true,currency:true,status:true}}}});
 const historical=await tx.payoutBatchLine.findMany({where:{settlementApprovalLineId:{in:b.lines.flatMap(l=>l.settlementApprovalLineId?[l.settlementApprovalLineId]:[])},payoutBatchId:{not:b.id}},include:{payoutBatch:{select:{id:true,vendorId:true,currency:true,status:true}},settlementApprovalLine:{select:{settlementApprovalId:true}}}});
 const relatedAttempts:import('./finance.types.js').PaymentEvidence['relatedAttempts']=[];
 for(const p of [...related.map(x=>({p:x.payoutBatch,s:x.settlementApprovalId})),...historical.map(x=>({p:x.payoutBatch,s:x.settlementApprovalLine!.settlementApprovalId}))]){own(p.p.vendorId,p.p.currency);if(!relatedAttempts.some(x=>x.id===p.p.id&&x.settlementId===p.s))relatedAttempts.push({id:p.p.id,status:p.p.status,settlementId:p.s});}
 const [clock]=await tx.$queryRaw<Array<{at:Date}>>`SELECT transaction_timestamp() AS at`;
 const result:import('./finance.types.js').PaymentEvidence={...paymentRow(b),version:1,scope:{vendorId:b.vendorId,audience:scope.audience},asOf:clock.at.toISOString(),readOnly:true,updatedAt:b.updatedAt.toISOString(),
  amounts:{approvedMinor,executableMinor:minor(b.netAmount),frozenMinor:minor(b.netAmount),recordedMinor:b.status==='PAID'&&b.paidAt?minor(b.netAmount):null,grossMinor:minor(b.grossAmount),commissionMinor:minor(b.commissionAmount),commissionVatMinor:minor(b.commissionVatAmount),shippingMinor:minor(b.shippingDeductionAmount),refundMinor:minor(b.refundAmount),creditMinor:minor(b.correctionCreditAmount),deductionMinor:minor(b.correctionDeductionAmount),r1OffsetMinor:String(b.r1OffsetTotalMinor)},members,settlements,sources:sourceRows,offsets,relatedAttempts,
  lifecycle:{createdAt:b.createdAt.toISOString(),paidAt:b.paidAt?.toISOString()??null,recordedAt:b.eftAttestedAt?.toISOString()??a?.completedAt?.toISOString()??null,destinationCapturedAt:a?.destinationCapturedAt?.toISOString()??null,releasedAt:a?.releasedAt?.toISOString()??b.r1ReviewCancellationAttestation?.confirmedAt.toISOString()??null,cashlessCompletedAt:b.r1CashlessCompletion?.completedAt.toISOString()??null,eftExecutedAt:b.eftExecutedAt?.toISOString()??null,eftDeclaredAt:b.eftDeclaredAt},
  coverage:{membership,referencedSourceAuthority,approvedAmount:approvedMinor===null?'UNKNOWN':'VERIFIED',reasons:[...(membership==='UNKNOWN'?['Exact historical membership is incomplete.']:[]),...(approvedMinor===null?['Selected historical membership does not establish a complete approved payment amount.']:[]),...(referencedSourceAuthority==='UNKNOWN'?['Recorded source references have incomplete authority verification.']:[])]}};
 if(scope.audience==='ADMIN'){
  const current=await tx.vendorBillingProfile.findUnique({where:{vendorId:b.vendorId}});
  const captured=a?.destinationCapturedAt&&a.destinationIban&&a.destinationBeneficiary&&a.destinationProfileId&&a.destinationVersion!==null&&a.destinationRecordedBy&&a.destinationRecordedAt&&a.destinationCapturedBy?{iban:a.destinationIban,beneficiary:a.destinationBeneficiary,profileId:a.destinationProfileId,version:a.destinationVersion,recordedBy:a.destinationRecordedBy,recordedAt:a.destinationRecordedAt.toISOString(),capturedBy:a.destinationCapturedBy,capturedAt:a.destinationCapturedAt.toISOString()}:null;
  const norm=(s:string)=>s.replace(/\s/g,'').toUpperCase();
  result.admin={captured,current:current?{iban:current.iban,beneficiary:current.bankBeneficiaryName,profileId:current.id,version:current.bankVersion,recordedBy:current.bankRecordedByUserId,recordedAt:current.bankRecordedAt?.toISOString()??null}:null,destinationComparison:captured&&current?.iban&&current.bankBeneficiaryName?(norm(captured.iban)===norm(current.iban)&&captured.beneficiary===current.bankBeneficiaryName?'SAME':'DIFFERENT'):'UNKNOWN',paidBy:b.paidByUserId,attestedBy:b.eftAttestedByUserId,eftAmountMinor:b.eftAmountMinor===null?null:String(b.eftAmountMinor),cancellation:a?.status==='RELEASED'?{actorId:a.cancelledBy,reason:a.cancellationReason,confirmedEftNotSent:a.confirmedEftNotSent}:b.r1ReviewCancellationAttestation?{actorId:b.r1ReviewCancellationAttestation.actorUserId,reason:b.r1ReviewCancellationAttestation.reason,confirmedEftNotSent:b.r1ReviewCancellationAttestation.confirmedEftNotSent}:null,sentEftReconciliation:null};
  const events=await tx.financeEvent.findMany({where:{vendorId:b.vendorId,eventType:'PAYOUT_PAID',referenceId:b.id,currency:b.currency},orderBy:{createdAt:'asc'}});
  if(result.lifecycle.recordedAt===null&&events.length===1)result.lifecycle.recordedAt=events[0].createdAt.toISOString();
  for(const event of events){const meta=event.metadataJson as Record<string,unknown>|null,proof=meta?.frozenDestinationReconciliation as Record<string,unknown>|undefined;if(proof?.version===1&&proof.confirmedExecutedToFrozenDestination===true&&proof.amountMinor===b.eftAmountMinor&&proof.currency===b.currency&&typeof proof.attestedAt==='string'&&typeof proof.actorId==='string')result.admin.sentEftReconciliation={confirmedExecutedToFrozenDestination:true,amountMinor:String(proof.amountMinor),currency:b.currency,attestedAt:proof.attestedAt,actorId:proof.actorId};}
 }
 return result;
}
export async function getPaymentEvidence(scope:FinanceReadScope,id:string){return prisma.$transaction(async tx=>{await tx.$executeRaw`SET TRANSACTION READ ONLY`;return readPaymentEvidenceInTransaction(tx,scope,id);},{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});}
