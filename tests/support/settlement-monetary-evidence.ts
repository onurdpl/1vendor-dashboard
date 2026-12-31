import { appendFileSync } from 'node:fs';
import { PrismaClient } from '../../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
/** Independent consistent observation; no fence/financial write or service-return authority. */
export async function freshSettlementMonetary(id:string){
 const db=new PrismaClient({adapter:new PrismaPg({connectionString:process.env.TEST_DATABASE_URL})});
 try{return await db.$transaction(async tx=>{
  const h=await tx.settlementApproval.findUniqueOrThrow({where:{id},include:{lines:true,correctionCreditLines:true}});
  const c=await tx.$queryRaw<any[]>`SELECT * FROM "SettlementMonetaryCalculation" WHERE "settlementApprovalId"=${id}`;
  const apps=await tx.$queryRaw<any[]>`SELECT * FROM "SettlementMonetaryApplication" WHERE "vendorId"=${h.vendorId}`;
  const sources={adjustments:await tx.settlementRefundAdjustment.findMany({where:{vendorId:h.vendorId},include:{applications:true,payoutOffsetClaims:true}}),debtEvents:await tx.vendorBalanceEvent.findMany({where:{vendorId:h.vendorId},include:{payoutOffsetClaims:true}}),credits:await tx.financialCorrectionCredit.findMany({where:{vendorId:h.vendorId},include:{authority:true,settlementLines:true}}),deductions:await tx.financialCorrectionDeduction.findMany({where:{vendorId:h.vendorId},include:{authority:true,settlementLines:true,approvedCoverage:true}})};
  const value={header:h,calculation:c,applications:apps,sources};if(process.env.SETTLEMENT_MONETARY_EVIDENCE)appendFileSync(process.env.SETTLEMENT_MONETARY_EVIDENCE,JSON.stringify(value)+'\n');return value;
 },{isolationLevel:'RepeatableRead'});}finally{await db.$disconnect();}
}

export async function createEligibleTargetCapacity(db:PrismaClient,input:{id:string;vendorId:string;orderId:string;amountMinor:number;createdAt?:Date;delayDays?:number}){
 const {recordVerifiedDeliveredObservation}=await import('../../backend/src/modules/shipping/allocation-delivered-observation.service.js');const id=input.id;
 await db.vendorAllocation.create({data:{id,sourceShopifyOrderId:input.orderId,sourceShopifyOrderNumber:id,originalVendorId:input.vendorId,assignedVendorId:input.vendorId,outboundMethodSnapshot:'KARGONOMI',fulfillmentStatus:'Fulfilled',shippingStatus:'Delivered'}});
 await db.shipmentExecution.create({data:{id:id+'-exec',allocationId:id,vendorId:input.vendorId,provider:'KARGONOMI',providerShipmentId:id,shipmentStatus:'DELIVERED',requestSnapshot:{}}});await recordVerifiedDeliveredObservation({allocationId:id,source:{method:'KARGONOMI',shipmentExecutionId:id+'-exec',sourceReference:id}},db as never);
 await db.fulfillment.create({data:{id:id+'-fulfillment',vendorAllocationId:id,fulfillmentStatus:'Fulfilled',fulfilledAt:new Date(),shipmentUpdatedAt:new Date()}});
 await db.financeLedgerEntry.create({data:{id:id+'-sale',vendorAllocationId:id,vendorId:input.vendorId,entryType:'sale',amount:(input.amountMinor/100).toFixed(2),createdAt:input.createdAt,settlementDelayDaysSnapshot:input.delayDays??0,commissionPercentSnapshot:0,commissionVatPercentSnapshot:0,settlementStatus:'PENDING',payoutStatus:'PENDING'}});
}

/** Accepted synthetic financial facts with exact distinct refund origins. Uses
 * the existing Adjustment producer; never manufactures Correction authority. */
export async function addAcceptedRefundObligation(db:PrismaClient,input:{id:string;vendorId:string;orderId:string;netMinor:number;kind:'adjustment'|'debt';at:Date}){
 const id=input.id,vendorId=input.vendorId;const {normalizeRefundEvidence}=await import('../../backend/src/modules/finance/refund-evidence-normalizer.service.js');const {createSettlementRefundAdjustmentForRefundLedger}=await import('../../backend/src/modules/finance/settlement-refund-adjustment.service.js');
 const order=await db.shopifyOrder.findUniqueOrThrow({where:{id:input.orderId}});
 await db.vendorAllocation.create({data:{id,sourceShopifyOrderId:input.orderId,sourceShopifyOrderNumber:id,originalVendorId:vendorId,assignedVendorId:vendorId}});
 const sale=await db.financeLedgerEntry.create({data:{id:id+'-sale',vendorAllocationId:id,vendorId,entryType:'sale',amount:'2000.00',commissionPercentSnapshot:0,commissionVatPercentSnapshot:0,payoutStatus:input.kind==='debt'?'PAID':'APPROVED'}});
 const original=await db.settlementApproval.create({data:{id:id+'-original',vendorId,status:'APPROVED',approvedAt:new Date('2026-01-01'),grossSalesMinor:200000,refundTotalMinor:0,commissionMinor:0,commissionVatMinor:0,netPayableMinor:200000,sourceSnapshotJson:{syntheticOriginal:true},lines:{create:{id:id+'-line',financeLedgerEntryId:sale.id,lineType:'SALE',amountMinor:200000,commissionMinor:0,commissionVatMinor:0,payableImpactMinor:200000,sourceSnapshotJson:{}}}}});
 const amount=(input.netMinor/100).toFixed(2),refundId=id+'-refund',externalRefund='gid://shopify/Refund/'+id;
 await db.refundRecord.create({data:{id:refundId,vendorAllocationId:id,sourceShopifyOrderId:order.sourceShopifyOrderId,sourceShopifyOrderNumber:id,sourceShopifyRefundId:externalRefund,amount,status:'processed'}});
 const ledger=await db.financeLedgerEntry.create({data:{id:id+'-refund-ledger',vendorAllocationId:id,vendorId,entryType:'refund',amount,commissionPercentSnapshot:0,commissionVatPercentSnapshot:0,payoutStatus:'HOLD',settlementStatus:'PARTIALLY_REFUNDED',settlementHoldReason:'Post-approval refund requires a settlement refund adjustment'}});
 const evidence=normalizeRefundEvidence({sourceShopifyRefundId:externalRefund,sourceShopifyOrderId:order.sourceShopifyOrderId,vendorAllocationId:id,monetaryClassification:'MONETARY_REFUND',refundTotalAmount:amount,currency:'TRY',transactions:[{transactionGid:'gid://shopify/OrderTransaction/'+id,kind:'REFUND',status:'SUCCESS',amount,currency:'TRY'}],refundLines:[{sourceLineItemId:'gid://shopify/LineItem/'+id,quantity:1,subtotalAmount:amount,currency:'TRY'}],historicalEconomicVendorId:vendorId,historicalSaleFinanceLedgerEntryId:sale.id,supersededSaleLedgerIds:[]});
 await db.refundEvidenceSnapshot.create({data:{id:id+'-evidence',sourceShopifyRefundId:externalRefund,sourceShopifyOrderId:order.sourceShopifyOrderId,vendorAllocationId:id,refundRecordId:refundId,refundFinanceLedgerEntryId:ledger.id,historicalEconomicVendorId:vendorId,historicalSaleFinanceLedgerEntryId:sale.id,monetaryClassification:'MONETARY_REFUND',refundTotalAmount:amount,currency:'TRY',normalizedTransactionsJson:evidence.normalizedTransactionsJson,normalizedRefundLinesJson:evidence.normalizedRefundLinesJson,normalizedOwnershipJson:evidence.normalizedOwnershipJson,normalizedEvidenceJson:evidence.normalizedEvidenceJson,supersededSaleLedgerIdsJson:[],evidenceHash:evidence.evidenceHash,hashAlgorithm:evidence.hashAlgorithm,evidenceVersion:evidence.evidenceVersion,normalizationVersion:evidence.normalizationVersion,evidenceSource:'isolated01B3.3',capturedAt:input.at}});
 if(input.kind==='adjustment'){const a=await createSettlementRefundAdjustmentForRefundLedger(db,{refundRecordId:refundId,refundFinanceLedgerEntryId:ledger.id,createdBy:'synthetic-admin'});if(!a)throw Error('Required legitimate Adjustment producer rejected fixture');return {sourceId:a.id,originalId:original.id};}
 const batch=await db.payoutBatch.create({data:{id:id+'-paid',vendorId,status:'PAID',paidAt:new Date('2026-01-02'),paymentReference:'synthetic-no-bank-activity',netAmount:'2000.00',lines:{create:{financeLedgerEntryId:sale.id,settlementApprovalLineId:id+'-line',amountSnapshot:'2000.00'}}}});
 const event=await db.vendorBalanceEvent.create({data:{id:id+'-debt-source',vendorId,type:'VENDOR_DEBT_CREATED',amountMinor:-input.netMinor,currency:'TRY',sourceType:'shopify_refund',sourceId:refundId,refundRecordId:refundId,financeLedgerEntryId:ledger.id,idempotencyKey:id+'-debt'}});return {sourceId:event.id,originalId:original.id};
}

/** A signed original with an unsettled SALE outside the historical period.
 * Only the accepted refund line enters the historical approval. */
export async function createDirectRefundOrigin(db:PrismaClient, input:{id:string;orderId:string;vendorId:string;actorId:string}) {
  const {id,orderId,vendorId,actorId}=input;
  const {normalizeRefundEvidence}=await import('../../backend/src/modules/finance/refund-evidence-normalizer.service.js');
  const {createDraftApproval,approveSettlementApproval}=await import('../../backend/src/modules/finance/settlement-approval.service.js');
  const at=new Date(Date.now()-86400000);
  const saleId=id+'-sale',ledgerId=id+'-ledger',refundId=id+'-refund';
  const external='gid://shopify/Refund/'+id;
  await db.vendorAllocation.create({data:{id,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:id,originalVendorId:vendorId,assignedVendorId:vendorId}});
  const rates={commissionPercentSnapshot:10,commissionVatPercentSnapshot:20};
  await db.financeLedgerEntry.create({data:{id:saleId,vendorAllocationId:id,vendorId,entryType:'sale',amount:'200.00',
    createdAt:new Date(at.getTime()-86400000),...rates,payoutStatus:'PENDING',settlementStatus:'PENDING'}});
  await db.refundRecord.create({data:{id:refundId,vendorAllocationId:id,sourceShopifyOrderId:orderId,
    sourceShopifyOrderNumber:id,sourceShopifyRefundId:external,amount:'10.00',status:'processed'}});
  await db.financeLedgerEntry.create({data:{id:ledgerId,vendorAllocationId:id,vendorId,entryType:'refund',
    amount:'10.00',createdAt:at,...rates,payoutStatus:'PENDING',settlementStatus:'PENDING'}});
  const proof=normalizeRefundEvidence({sourceShopifyRefundId:external,sourceShopifyOrderId:orderId,vendorAllocationId:id,
    monetaryClassification:'MONETARY_REFUND',refundTotalAmount:'10.00',currency:'TRY',
    transactions:[{transactionGid:'gid://shopify/OrderTransaction/'+id,kind:'REFUND',status:'SUCCESS',amount:'10.00',currency:'TRY'}],
    refundLines:[{sourceLineItemId:'gid://shopify/LineItem/'+id,quantity:1,subtotalAmount:'10.00',currency:'TRY'}],
    historicalEconomicVendorId:vendorId,historicalSaleFinanceLedgerEntryId:saleId,supersededSaleLedgerIds:[]});
  await db.refundEvidenceSnapshot.create({data:{id:id+'-evidence',sourceShopifyRefundId:external,sourceShopifyOrderId:orderId,
    vendorAllocationId:id,refundRecordId:refundId,refundFinanceLedgerEntryId:ledgerId,historicalEconomicVendorId:vendorId,
    historicalSaleFinanceLedgerEntryId:saleId,monetaryClassification:'MONETARY_REFUND',refundTotalAmount:'10.00',currency:'TRY',
    normalizedTransactionsJson:proof.normalizedTransactionsJson,normalizedRefundLinesJson:proof.normalizedRefundLinesJson,
    normalizedOwnershipJson:proof.normalizedOwnershipJson,normalizedEvidenceJson:proof.normalizedEvidenceJson,
    supersededSaleLedgerIdsJson:[],evidenceHash:proof.evidenceHash,hashAlgorithm:proof.hashAlgorithm,
    evidenceVersion:proof.evidenceVersion,normalizationVersion:proof.normalizationVersion,evidenceSource:'isolated01C',capturedAt:at}});
  const end=new Date(at.getTime()+1000);
  const historical=await createDraftApproval({vendorId,candidateScope:'date_range',periodStart:at,periodEnd:end});
  if(historical.netPayableMinor!==-880)throw Error('Historical refund fixture mismatch');
  await approveSettlementApproval(historical.id,actorId);
  return {at,end,ledgerId,historicalId:historical.id};
}
