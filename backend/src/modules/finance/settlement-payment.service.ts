import {coordinateManualPaymentReference} from './manual-payment-reference.service.js';
import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { requireValidIban } from '../../lib/iban-validation.js';
import { coordinateFinancialVendor } from './financial-vendor-coordination.service.js';
import { readDirectRefundAuthority } from './settlement-approval.service.js';
import { resolveSettlementFinancialContract } from './settlement-financial-contract.service.js';
import { hasApprovedOpenReturnHold } from './settlement-return-hold.service.js';
import { customerCancellationFinanceHoldSelect, hasActiveCustomerCancellationFinanceHold } from './customer-cancellation-finance-hold.service.js';
import { hasActiveVendorBlockedFinanceHold, hasBlockingCancelRefundReviewStatus } from './cancel-refund-review-hold.service.js';
import { assertNoOpenFinanceIntegrityAlertForMoneyMovement } from './finance-integrity-alert.service.js';
import { parseAdminDeclaredEftTime } from './manual-eft-attestation.js';
import { runOrdinaryPayoutPreparation, prepareHistoricalSettlementPaymentInTransaction, validateHistoricalSettlementPaymentInTransaction, completeHistoricalSettlementPaymentInTransaction, cancelDraftPayoutBatchWithClient, cancelReviewPayoutBatchWithClient } from './finance.service.js';

type Tx = Prisma.TransactionClient;
const active = ['DRAFT','REVIEW','APPROVED','EXECUTION_PENDING','PAID','PAID_PLACEHOLDER','CASHLESS_COMPLETED'] as const;
function failure(reason: string): never { throw new Error(`SETTLEMENT_PAYMENT_${reason}`); }
async function admin(tx: Tx, actorId: string) {
  const actor = await tx.user.findUnique({where:{id:actorId},select:{role:true,status:true}});
  if (actor?.role !== 'ADMIN' || actor.status !== 'active') failure('ACTIVE_ADMIN_REQUIRED');
}
async function header(tx: Tx, settlementId: string, vendorId: string) {
  const contract = await resolveSettlementFinancialContract(tx, settlementId, vendorId);
  const h = await tx.settlementApproval.findUniqueOrThrow({where:{id:settlementId},include:{
    lines:{orderBy:{id:'asc'},include:{financeLedgerEntry:{include:{vendorAllocation:{include:{
      order:{select:{cancelledAt:true}},returnRecords:true,refundRecords:true,
      customerCancellationRequestItems:{select:customerCancellationFinanceHoldSelect},financeEntries:true,
    }}}}},},
    correctionCreditLines:{where:{status:'ACTIVE'},orderBy:{id:'asc'}},
    correctionDeductionLines:{where:{status:'ACTIVE'},orderBy:{id:'asc'}},
  }});
  if (h.status !== 'APPROVED' || !h.approvedAt || h.currency !== contract.currency) failure('APPROVED_AUTHORITY_REQUIRED');
  const applications = await tx.$queryRaw<Array<{id:string;sourceKey:string;amountMinor:number;status:string;signedEffectMinor:number}>>(Prisma.sql`
    SELECT "id","sourceKey","amountMinor","signedEffectMinor","status" FROM "SettlementMonetaryApplication" WHERE "settlementApprovalId"=${settlementId} ORDER BY "id"`);
  const membership = {settlementId:h.id,contract:contract.contract,vendorId:h.vendorId,currency:h.currency,
    approvedAt:h.approvedAt.toISOString(),net:h.netPayableMinor,gross:h.grossSalesMinor,refund:h.refundTotalMinor,
    commission:h.commissionMinor,vat:h.commissionVatMinor,credit:h.correctionCreditMinor,deduction:h.correctionDeductionMinor,
    lines:h.lines.map(l=>({id:l.id,ledger:l.financeLedgerEntryId,type:l.lineType,amount:l.amountMinor,commission:l.commissionMinor,vat:l.commissionVatMinor,net:l.payableImpactMinor})),
    credits:h.correctionCreditLines.map(l=>({id:l.id,source:l.creditId,amount:l.amountMinor})),
    deductions:h.correctionDeductionLines.map(l=>({id:l.id,source:l.deductionId,amount:l.amountMinor})),applications};
  return {h,contract,membership};
}
async function eligible(tx:Tx, state:Awaited<ReturnType<typeof header>>, ownBatchId?:string) {
  const {h,contract}=state;
  if (contract.contract==='SETTLEMENT_SOURCES_V1') {
    if (state.membership.applications.some(a=>a.status!=='FINALIZED')) failure('APPLICATION_NOT_FINALIZED');
    const calculation=await tx.settlementMonetaryCalculation.findUniqueOrThrow({where:{settlementApprovalId:h.id}});
    const applicationKeys=new Set(state.membership.applications.map(application=>application.sourceKey));
    const refunds=await readDirectRefundAuthority(tx,h.vendorId,undefined,applicationKeys);
    for(const source of refunds){
      const applied=applicationKeys.has(JSON.stringify(['DIRECT_REFUND',source.id]));
      if(applied && !source.eligible) failure('DIRECT_REFUND_AUTHORITY_CHANGED');
      // A current balance alone cannot prove a historical omission. Require a
      // qualifying approved original before both selection and the frozen cutoff,
      // with no competing historical or target use and positive unused capacity.
      if(!applied && source.eligible && source.provableSince && source.provableSince<=h.createdAt &&
        source.at<=h.createdAt && source.at<=calculation.effectiveCutoff &&
        source.provableSince<=calculation.effectiveCutoff && h.approvedAt && source.provableSince<=h.approvedAt &&
        calculation.baseNetMinor>calculation.negativeAppliedMinor && !h.replacesSettlementApprovalId)
        failure('DIRECT_REFUND_OMITTED_BEFORE_APPROVAL');
    }
    for(const app of state.membership.applications){
      if(app.sourceKey.startsWith('["DIRECT_REFUND",') &&
        !refunds.some(source=>JSON.stringify(['DIRECT_REFUND',source.id])===app.sourceKey))
        failure('DIRECT_REFUND_AUTHORITY_CHANGED');
    }
  } else if(h.lines.some(l=>l.lineType==='REFUND') && await tx.settlementMonetaryApplication.count({
    where:{directRefundLedgerId:{in:h.lines.filter(l=>l.lineType==='REFUND').map(l=>l.financeLedgerEntryId)},status:{in:['PROVISIONAL','FINALIZED']}}
  })) failure('DIRECT_REFUND_ALREADY_OWNED');
  for (const l of h.lines) {
    const ledger=l.financeLedgerEntry;const allocation=ledger.vendorAllocation;
    if (ledger.vendorId!==h.vendorId || ledger.voidedAt || !allocation) failure('LEDGER_AUTHORITY_CHANGED');
    if (allocation.order.cancelledAt || hasApprovedOpenReturnHold({entryType:ledger.entryType,vendorAllocation:allocation}) ||
        hasActiveCustomerCancellationFinanceHold(allocation) || hasActiveVendorBlockedFinanceHold(allocation) || hasBlockingCancelRefundReviewStatus(allocation)) failure('FINANCIAL_HOLD');
    await assertNoOpenFinanceIntegrityAlertForMoneyMovement({vendorAllocationId:allocation.id},tx);
    for(const refund of allocation.refundRecords) {
      if((refund.amount===null||refund.amount.greaterThan(0)) && !await tx.refundEvidenceSnapshot.findFirst({where:{refundRecordId:refund.id,vendorAllocationId:allocation.id,historicalEconomicVendorId:h.vendorId,monetaryClassification:'MONETARY_REFUND'}})) failure('REFUND_AUTHORITY_UNVERIFIED');
    }
    if (await tx.payoutBatchLine.count({where:{settlementApprovalLineId:l.id,payoutBatch:{status:{in:[...active]},...(ownBatchId?{id:{not:ownBatchId}}:{})}}})) failure('COMPETING_LINE_OWNER');
  }
  // Ordinary later monetary facts do not recalculate finalized target authority.
  // Existing historical validation is retained by its own executor below.
}
function amountMinor(n:Prisma.Decimal){const v=n.mul(100);if(!v.isInteger()||!Number.isSafeInteger(v.toNumber()))failure('AMOUNT_INVALID');return v.toNumber();}

/** Internal compatible consumer only. No public prepare route or scheduler activation.
 * One exact APPROVED Settlement per Payout; no second target monetary consumption. */
/** Nonlocking read of the existing payment restrictions. Never an execution grant.
 * This propagates the caller snapshot and invokes no preparation/banking writer.
 */
export async function readSettlementPaymentRestrictionInTransaction(tx:Tx, settlementId:string, vendorId:string, ownBatchId?:string) {
  try {
    const state=await header(tx,settlementId,vendorId);
    if(state.contract.netPayableMinor<0)failure('NEGATIVE_AUTHORITY');
    await eligible(tx,state,ownBatchId);
    return {restricted:false,reason:null};
  }
  catch(error) {
    if(error instanceof Error && (error.message.startsWith('SETTLEMENT_PAYMENT_') || error.message.startsWith('SETTLEMENT_FINANCIAL_CONTRACT_') ||
        error.message.startsWith('SETTLEMENT_MONETARY_DIRECT_REFUND_') || error.name==='FinanceIntegrityMoneyMovementBlockedError'))
      return {restricted:true,reason:error.name==='FinanceIntegrityMoneyMovementBlockedError'?'FINANCE_INTEGRITY_RESTRICTION':error.message};
    throw error;
  }
}

export async function prepareSettlementPayment(input:{settlementId:string;vendorId:string;actorId:string}) {
 return runOrdinaryPayoutPreparation(input.vendorId,async (tx,verifiedVendor)=>{
  await admin(tx,input.actorId);
  if((await coordinateFinancialVendor(tx,input.vendorId)).length!==1)failure('VENDOR_MISSING');
  await tx.$queryRaw`SELECT "id" FROM "SettlementApproval" WHERE "id"=${input.settlementId} FOR UPDATE`;
  const state=await header(tx,input.settlementId,input.vendorId);
  if(state.contract.netPayableMinor<0)failure('NEGATIVE_AUTHORITY');
  await eligible(tx,state);
  if(state.contract.netPayableMinor===0)return {kind:'FINANCIAL_CLOSURE_NO_EFT' as const,settlementId:input.settlementId};
  if(await tx.settlementPaymentAllocation.count({where:{settlementApprovalId:input.settlementId,status:{in:['ACTIVE','COMPLETED']}}}))failure('ALREADY_ALLOCATED');
  const batch=state.contract.contract==='HISTORICAL'
    ? await prepareHistoricalSettlementPaymentInTransaction(tx,input,input.actorId,verifiedVendor)
    : await tx.payoutBatch.create({data:{vendorId:input.vendorId,status:'DRAFT',currency:state.h.currency,
      grossAmount:state.h.grossSalesMinor/100,commissionAmount:state.h.commissionMinor/100,
      commissionVatAmount:state.h.commissionVatMinor/100,refundAmount:state.h.refundTotalMinor/100,
      correctionCreditAmount:state.h.correctionCreditMinor/100,correctionDeductionAmount:state.h.correctionDeductionMinor/100,
      netAmount:state.h.netPayableMinor/100,createdByUserId:input.actorId,
      lines:{create:state.h.lines.map(l=>({financeLedgerEntryId:l.financeLedgerEntryId,settlementApprovalLineId:l.id,amountSnapshot:l.payableImpactMinor/100}))},
    }});
  const net=amountMinor(new Prisma.Decimal(batch.netAmount));
  if(net<=0)failure('HISTORICAL_NONPOSITIVE_REQUIRES_EXISTING_CONTRACT');
  const payment=await tx.settlementPaymentAllocation.create({data:{id:batch.id,payoutBatchId:batch.id,
    settlementApprovalId:input.settlementId,vendorId:input.vendorId,currency:state.h.currency,financialContract:state.contract.contract,
    approvedAmountMinor:state.h.netPayableMinor,paymentAmountMinor:net,status:'ACTIVE',membershipJson:state.membership}});
  return {kind:'PAYOUT' as const,payment,batch};
 },true);
}

async function identity(tx:Tx,id:string,actorId:string){
 await admin(tx,actorId);
 const locator=await tx.settlementPaymentAllocation.findUnique({where:{payoutBatchId:id}});if(!locator)failure('NOT_COMPATIBLE');
 if((await coordinateFinancialVendor(tx,locator!.vendorId)).length!==1)failure('VENDOR_MISSING');
 await tx.$queryRaw`SELECT "id" FROM "SettlementApproval" WHERE "id"=${locator!.settlementApprovalId} FOR UPDATE`;
 await tx.$queryRaw`SELECT "id" FROM "PayoutBatch" WHERE "id"=${id} FOR UPDATE`;
 const p=await tx.settlementPaymentAllocation.findUniqueOrThrow({where:{payoutBatchId:id}});
 const b=await tx.payoutBatch.findUniqueOrThrow({where:{id},include:{lines:true,correctionCreditLines:true,correctionDeductionLines:true,approvedDeductionLines:true}});
 if(p.status!=='ACTIVE'||p.vendorId!==b.vendorId||p.currency!==b.currency||amountMinor(b.netAmount)!==p.paymentAmountMinor)failure('PAYMENT_AUTHORITY_CHANGED');
 return {p,b};
}
async function owned(tx:Tx,id:string,actorId:string){
 const {p,b}=await identity(tx,id,actorId);
 const state=await header(tx,p.settlementApprovalId,p.vendorId);
 if(JSON.stringify(state.membership)!==JSON.stringify(p.membershipJson)) {
   // PostgreSQL JSONB key ordering is not insertion ordering.
   const stable=(v:unknown):string=>v&&typeof v==='object'?(Array.isArray(v)?'['+v.map(stable).join(',')+']':'{'+Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,x])=>JSON.stringify(k)+':'+stable(x)).join(',')+'}'):JSON.stringify(v);
   if(stable(state.membership)!==stable(p.membershipJson))failure('FROZEN_MEMBERSHIP_CHANGED');
 }
 if(state.contract.contract!==p.financialContract)failure('CONTRACT_CHANGED');
 if(p.financialContract==='SETTLEMENT_SOURCES_V1') {
   if(amountMinor(b.grossAmount)!==state.h.grossSalesMinor||amountMinor(b.refundAmount)!==state.h.refundTotalMinor||
      amountMinor(b.commissionAmount)!==state.h.commissionMinor||amountMinor(b.commissionVatAmount)!==state.h.commissionVatMinor||
      amountMinor(b.correctionCreditAmount)!==state.h.correctionCreditMinor||amountMinor(b.correctionDeductionAmount)!==state.h.correctionDeductionMinor||
      b.r1OffsetTotalMinor!==0||b.lines.length!==state.h.lines.length||b.correctionCreditLines.length||b.correctionDeductionLines.length||b.approvedDeductionLines.length||
      b.lines.some(l=>!state.h.lines.some(s=>s.id===l.settlementApprovalLineId&&s.financeLedgerEntryId===l.financeLedgerEntryId&&s.payableImpactMinor===amountMinor(l.amountSnapshot))))failure('PAYOUT_MEMBERSHIP_CHANGED');
 }
 return {p,b,state};
}
async function bank(tx:Tx,vendorId:string){
 const p=await tx.vendorBillingProfile.findUnique({where:{vendorId}});
 const iban=requireValidIban(p?.iban);
 if(!p?.bankBeneficiaryName?.trim()||!p.bankRecordedByUserId||!p.bankRecordedAt||p.bankVersion<=0)failure('DECLARED_BENEFICIARY_REQUIRED');
 return {...p!,iban};
}
export async function reviewSettlementPayment(id:string,actorId:string){
 return prisma.$transaction(async tx=>{
  const {p,b,state}=await owned(tx,id,actorId);if(b.status!=='DRAFT'||b.paidAt)failure('DRAFT_REQUIRED');
  await eligible(tx,state,id);
  if(p.financialContract==='HISTORICAL')await validateHistoricalSettlementPaymentInTransaction(tx,id);
  const destination=await bank(tx,p.vendorId);const now=new Date();
  await tx.settlementPaymentAllocation.update({where:{id:p.id},data:{destinationIban:destination.iban,
    destinationBeneficiary:destination.bankBeneficiaryName,destinationProfileId:destination.id,destinationVersion:destination.bankVersion,
    destinationRecordedBy:destination.bankRecordedByUserId,destinationRecordedAt:destination.bankRecordedAt,
    destinationCapturedBy:actorId,destinationCapturedAt:now}});
  if((await tx.payoutBatch.updateMany({where:{id,status:'DRAFT',paidAt:null},data:{status:'REVIEW'}})).count!==1)failure('STATE_CHANGED');
  return tx.settlementPaymentAllocation.findUniqueOrThrow({where:{id:p.id}});
 },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
}
export async function markSettlementPaymentPaid(input:{payoutBatchId:string;actorId:string;paidAt:string;eftDeclaredAt:string;paymentReference:string;eftAmountMinor:number;internalNote?:string;reconciliation?:{confirmExecutedToFrozenDestination:true;amountMinor:number;currency:string;reason:string}}){
 return prisma.$transaction(async tx=>{
  const {p,b,state}=await owned(tx,input.payoutBatchId,input.actorId);
  if(b.status!=='REVIEW'||b.paidAt||!p.destinationCapturedAt)failure('REVIEW_REQUIRED');
  const reference=input.paymentReference?.trim();if(!reference)failure('BANK_REFERENCE_REQUIRED');
  if(input.eftAmountMinor!==p.paymentAmountMinor)failure('ACTUAL_EFT_AMOUNT_CONFLICT');
  const proof=input.reconciliation;
  if(proof) {
    if(proof.confirmExecutedToFrozenDestination!==true||proof.amountMinor!==p.paymentAmountMinor||proof.currency!==p.currency||!proof.reason?.trim()||proof.reason.trim().length>500)failure('FROZEN_DESTINATION_RECONCILIATION_INVALID');
    requireValidIban(p.destinationIban);
    if(!p.destinationBeneficiary||!p.destinationRecordedBy)failure('FROZEN_DESTINATION_EVIDENCE_MISSING');
  } else {
    const current=await bank(tx,p.vendorId);
    if(current.iban!==p.destinationIban||current.bankBeneficiaryName!==p.destinationBeneficiary)failure('DESTINATION_CHANGED_RECONCILIATION_REQUIRED');
  }
  const executionEvidence:Prisma.InputJsonObject={destinationEvidenceId:p.id,actualEftAmountMinor:input.eftAmountMinor,applicationReferenceRule:'EXACT_TRIMMED_REFERENCE_UNIQUE_COMPATIBLE_V1',
    ...(proof?{frozenDestinationReconciliation:{version:1,confirmedExecutedToFrozenDestination:true,actorId:input.actorId,attestedAt:new Date().toISOString(),amountMinor:proof.amountMinor,currency:proof.currency,reason:proof.reason.trim()}}:{})};
  await eligible(tx,state,b.id);
  const paidAt=new Date(input.paidAt);const eft=parseAdminDeclaredEftTime(input.eftDeclaredAt);
  if(!Number.isFinite(paidAt.getTime())||eft>new Date())failure('PAYMENT_TIME_INVALID');
  // Unique application reference claim and financial completion share one transaction.
  // Historical records remain untouched; an already-recorded historical reference is not reusable.
  await coordinateManualPaymentReference(tx,b.id,reference,true);
  await tx.settlementPaymentAllocation.update({where:{id:p.id},data:{paymentReference:reference,status:'COMPLETED',completedAt:new Date()}});
  if(p.financialContract==='HISTORICAL') {
    await completeHistoricalSettlementPaymentInTransaction(tx,b.id,{paidAt:input.paidAt,eftDeclaredAt:input.eftDeclaredAt,paymentReference:reference,internalNote:input.internalNote},input.actorId,executionEvidence);
  } else {
    if((await tx.payoutBatch.updateMany({where:{id:b.id,status:'REVIEW',paidAt:null},data:{status:'PAID',paidAt,paidByUserId:input.actorId,
      eftExecutedAt:eft,eftDeclaredAt:input.eftDeclaredAt,eftAttestedAt:new Date(),eftAttestedByUserId:input.actorId,paymentReference:reference,internalNote:input.internalNote}})).count!==1)failure('STATE_CHANGED');
    await tx.financeLedgerEntry.updateMany({where:{id:{in:state.h.lines.map(l=>l.financeLedgerEntryId)}},data:{payoutStatus:'PAID',settlementStatus:'SETTLED',settledAt:paidAt}});
    await tx.financeEvent.create({data:{vendorId:p.vendorId,eventType:'PAYOUT_PAID',amountMinor:p.paymentAmountMinor,currency:p.currency,
      referenceType:'payout_batch',referenceId:b.id,createdBy:input.actorId,idempotencyKey:`settlement-payment:${b.id}:paid`,
      metadataJson:{...executionEvidence,paymentSource:'manual_eft',settlementApprovalId:p.settlementApprovalId,payoutBatchId:b.id,paymentReference:reference,
        destinationEvidenceId:p.id,paidAt:paidAt.toISOString(),paidByUserId:input.actorId}}});
  }
  return tx.payoutBatch.findUniqueOrThrow({where:{id:b.id}});
 },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
}
/** A changed destination grants neither cancellation nor replay. Existing explicit
 * no-EFT attestation pattern is required for REVIEW; no action for sent/uncertain EFT. */
export async function cancelSettlementPayment(input:{payoutBatchId:string;actorId:string;reason:string;confirmEftNotSent?:boolean}){
 if(!input.reason?.trim()||input.reason.trim().length>500)failure('CANCELLATION_REASON_REQUIRED');
 return prisma.$transaction(async tx=>{
  const {p,b}=await identity(tx,input.payoutBatchId,input.actorId);
  if(b.paidAt||b.eftExecutedAt||b.eftAttestedAt)failure('EXTERNAL_PAYMENT_STATE_UNSAFE');
  if(b.status==='DRAFT')await cancelDraftPayoutBatchWithClient(tx,b.id,new Date(),input.actorId,true);
  else if(b.status==='REVIEW'&&input.confirmEftNotSent===true)await cancelReviewPayoutBatchWithClient(tx,b.id,new Date(),true);
  else failure('NO_EFT_ATTESTATION_REQUIRED');
  await tx.settlementPaymentAllocation.update({where:{id:p.id},data:{status:'RELEASED',releasedAt:new Date(),cancellationReason:input.reason.trim(),cancelledBy:input.actorId,confirmedEftNotSent:input.confirmEftNotSent===true}});
  return tx.settlementPaymentAllocation.findUniqueOrThrow({where:{id:p.id}});
 },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted});
}
