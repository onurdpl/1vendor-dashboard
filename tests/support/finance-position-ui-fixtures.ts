import {parseSafeDate,formatDateTime} from '../../src/services/real/formatting';
import type {PayoutBatch,FinanceDashboard} from '../../src/lib/api/contracts';
import type {RefundAdjustmentRecord} from '../../src/features/finance/refundAdjustmentsApi';
import {registryRequest} from '../../src/lib/api/contracts';
import type {FinancePositionResponse,FinancePositionScope,FinancePositionAmount} from '../../src/lib/api/contracts';
/** Synthetic presentation fixture. Database authority is proven separately. */
export function positionFixture(scope:FinancePositionScope,net='222000'):FinancePositionResponse {
  const vendorId=scope.vendorId??'vendor-a';
  const amount=(contract:string,position:string,value:string,verification:FinancePositionAmount['verification']='VERIFIED'):FinancePositionAmount=>({currency:'TRY',contract,position,knownSubtotalMinor:value,totalMinor:value,verification,records:1,unknownRecords:0});
  const amounts=[amount('UNOWNED_LEDGER_ESTIMATE','PENDING_MATURITY','10000','ESTIMATE'),amount('UNOWNED_LEDGER_ESTIMATE','ELIGIBLE_UNAPPROVED','20000','ESTIMATE'),amount('SETTLEMENT_SOURCES_V1','DRAFT','5000'),amount('SETTLEMENT_SOURCES_V1','APPROVED_UNPAID',net),amount('SETTLEMENT_SOURCES_V1','PREPARED_SUBSET',net),amount('SETTLEMENT_SOURCES_V1','HELD_SUBSET',net),amount('HISTORICAL','APPROVED_UNPAID','100000'),amount('HISTORICAL','HISTORICAL_EXECUTABLE','90000'),amount('HISTORICAL','PREPARED_SUBSET','90000'),amount('REFUND_ADJUSTMENT','AVAILABLE_SOURCE','0'),amount('CORRECTION_CREDIT','AVAILABLE_SOURCE','0'),amount('VENDOR_DEBT','AVAILABLE_SOURCE','0'),amount('SETTLEMENT_SOURCES_V1','ZERO_CLOSURE','0')];
  const header={vendorId,currency:'TRY',contract:'SETTLEMENT_SOURCES_V1',status:'APPROVED',headerNetMinor:net,grossSalesMinor:'300000',refundTotalMinor:'0',commissionMinor:'0',commissionVatMinor:'0',correctionCreditMinor:'20000',correctionDeductionMinor:'0',lineIds:['line-'+vendorId],ledgerIds:['ledger-'+vendorId],verification:'VERIFIED' as const,reason:null,currentAuthority:true,approvedUnpaid:true,preparedMinor:net,historicalExecutableMinor:null,held:true,zeroClosure:false};
  const sources:FinancePositionResponse['sources']=[['REFUND_ADJUSTMENT','88000'],['CORRECTION_CREDIT','20000'],['VENDOR_DEBT','10000']].map(([type,value])=>({reference:{type:type as 'REFUND_ADJUSTMENT'|'CORRECTION_CREDIT'|'VENDOR_DEBT',id:type+'-'+vendorId},vendorId,currency:'TRY',establishedAt:'2026-01-02T00:00:00Z',originalMinor:value,legacyAppliedMinor:'0',legacyReservedMinor:'0',legacySettlementProvisionalMinor:'0',legacySettlementFinalizedMinor:'0',legacyReleasedMinor:'0',approvedCoverageMinor:'0',targetProvisionalMinor:'0',targetFinalizedMinor:value,targetReleasedMinor:'0',availableMinor:'0',verification:'VERIFIED',reason:null}));
  const coverage={vendors:1,settlements:4,sources:3,unknown:0};
  return {version:1,asOf:'2026-12-11T22:30:00Z',timezone:'Europe/Istanbul',scope,readOnly:true,executionPermission:false,subsetsMayOverlap:true,amounts,
    settlements:[{...header,settlementId:'target-'+vendorId},{...header,settlementId:'draft-'+vendorId,status:'DRAFT',headerNetMinor:'5000',approvedUnpaid:false,preparedMinor:null,held:null},{...header,settlementId:'historical-'+vendorId,contract:'HISTORICAL',headerNetMinor:'100000',preparedMinor:'90000',historicalExecutableMinor:'90000',held:false},{...header,settlementId:'zero-'+vendorId,headerNetMinor:'0',preparedMinor:null,approvedUnpaid:false,held:false,zeroClosure:true}],sources,
    payments:[{payoutId:'recorded-'+vendorId,vendorId,currency:'TRY',status:'PAID',amountMinor:'12345',paidAt:'2026-12-11T22:00:00Z',kind:'RECORDED_PAYMENT',contract:'HISTORICAL',settlementId:null,verification:'VERIFIED',reason:null},{payoutId:'cashless-'+vendorId,vendorId,currency:'TRY',status:'CASHLESS_COMPLETED',amountMinor:'0',paidAt:null,kind:'HISTORICAL_CASHLESS',contract:'HISTORICAL',settlementId:null,verification:'VERIFIED',reason:null}],pipeline:[],coverage,
    ...(scope.audience==='ADMIN'?{vendorBreakdown:[{vendorId,vendorName:vendorId==='vendor-a'?'Vendor A':'Vendor B',amounts:structuredClone(amounts),coverage:{...coverage}}]}:{}),
  };
}

/** Synthetic HTTP/UI compatibility only; not production balances or writer reachability. */
export function settlementDetailFixture(vendorId='vendor-a'):import('../../src/lib/api/contracts').SettlementOrderDetail{
 const quantity={verification:'VERIFIED' as const,total:'5',knownSubtotal:'5',records:1,unknownRecords:0};
 return {version:1,asOf:'2026-12-01T10:00:00Z',timezone:'Europe/Istanbul',readOnly:true,settlementId:'settlement-'+vendorId,vendorId,currency:'TRY',status:'APPROVED',contract:'SETTLEMENT_SOURCES_V1',currentAuthority:true,verification:'VERIFIED',reason:null,createdAt:'2026-12-01T09:00:00Z',approvedAt:'2026-12-01T10:00:00Z',cancelledAt:null,totals:{salesMinor:'1000000',refundMinor:'0',commissionMinor:'100000',commissionVatMinor:'20000',netMinor:'802000',correctionCreditMinor:'20000',correctionDeductionMinor:'0',baseNetMinor:'900000'},quantity,orders:[{localOrderId:'order-'+vendorId,orderNumber:vendorId==='vendor-a'?'#10001':'#20002',association:'VERIFIED',lineIds:['line-'+vendorId],ledgerIds:['ledger-'+vendorId],quantity,salesMinor:'1000000',commissionMinor:'100000',commissionVatMinor:'20000',netSaleEntitlementMinor:'880000'}],directRefunds:[],applications:[{id:'credit-'+vendorId,type:'CORRECTION_CREDIT',amountMinor:'20000',signedEffectMinor:'20000',representation:'TARGET_APPLICATION',includedInBase:true,status:'FINALIZED'},{id:'refund-'+vendorId,type:'REFUND_ADJUSTMENT',amountMinor:'88000',signedEffectMinor:'-88000',representation:'TARGET_APPLICATION',includedInBase:false,status:'FINALIZED'},{id:'debt-'+vendorId,type:'VENDOR_DEBT',amountMinor:'10000',signedEffectMinor:'-10000',representation:'TARGET_APPLICATION',includedInBase:false,status:'FINALIZED'}],payments:[],replacesSettlementId:null,replacementSettlementId:null};
}

/** Synthetic read-only WP4 DTO; establishes UI compatibility, not financial runtime. */
export function financialSourceFixture(vendorId='vendor-a',audience:'ADMIN'|'VENDOR'='ADMIN',type:import('../../src/lib/api/contracts').FinancialSourceType='REFUND_ADJUSTMENT'):import('../../src/lib/api/contracts').FinancialSourceHistoryDetail{
 const id=type.toLowerCase()+'-'+vendorId;
 const result:import('../../src/lib/api/contracts').FinancialSourceHistoryDetail={version:1,asOf:'2026-12-13T10:00:00Z',timezone:'Europe/Istanbul',scope:{audience,vendorId},readOnly:true,reference:{type,id},currency:'TRY',direction:type==='CORRECTION_CREDIT'?'CREDIT':'OBLIGATION',lifecycle:'pending',establishedAt:'2026-01-02T00:00:00Z',amounts:{reference:{type,id},vendorId,currency:'TRY',establishedAt:'2026-01-02T00:00:00Z',originalMinor:'88000',legacyAppliedMinor:'0',legacyReservedMinor:'10000',legacySettlementProvisionalMinor:'0',legacySettlementFinalizedMinor:'0',legacyReleasedMinor:'0',approvedCoverageMinor:'0',targetProvisionalMinor:'0',targetFinalizedMinor:'50000',targetReleasedMinor:'20000',availableMinor:'28000',verification:'VERIFIED',reason:null},outstandingMinor:'38000',knownAttributableAppliedMinor:'0',origin:{verification:'VERIFIED',localOrderId:'origin-'+vendorId,orderNumber:vendorId==='vendor-a'?'#10001':'#20002',refundRecordId:'refund-'+vendorId,sourceShopifyRefundId:'external-refund',correctionAuthorityId:null},history:[{recordType:'TARGET_APPLICATION',id:'finalized-500',status:'FINALIZED',amountMinor:'50000',at:'2026-02-01T00:00:00Z',corroborating:false,settlement:{id:'settlement-'+vendorId,status:'APPROVED',replacesSettlementId:null,replacementSettlementId:null},payout:null},{recordType:'TARGET_APPLICATION',id:'released-200',status:'RELEASED',amountMinor:'20000',at:'2026-01-25T00:00:00Z',corroborating:false,settlement:{id:'cancelled-'+vendorId,status:'CANCELLED',replacesSettlementId:null,replacementSettlementId:null},payout:null},{recordType:'R1_CLAIM',id:'reserved-100',status:'RESERVED',amountMinor:'10000',at:'2026-02-02T00:00:00Z',corroborating:false,settlement:null,payout:{id:'historical-'+vendorId,status:'REVIEW',paidAt:null}}],historyCoverage:{allLinkedRecordsLoaded:true,attributionComplete:true,records:3}};
 if(type==='CORRECTION_CREDIT'){
  result.lifecycle=null;Object.assign(result.amounts,{originalMinor:'20000',legacyAppliedMinor:null,legacyReservedMinor:null,targetFinalizedMinor:'20000',targetReleasedMinor:'0',availableMinor:'0'});result.outstandingMinor='0';result.knownAttributableAppliedMinor=null;result.origin.correctionAuthorityId='credit-authority-'+vendorId;
  result.history=[{recordType:'CREDIT_SETTLEMENT_OWNERSHIP',id:'whole-credit-line',status:'ACTIVE',amountMinor:'20000',at:'2026-02-01T00:00:00Z',corroborating:true,settlement:{id:'settlement-'+vendorId,status:'APPROVED',replacesSettlementId:null,replacementSettlementId:null},payout:null},{recordType:'TARGET_APPLICATION',id:'whole-credit-application',status:'FINALIZED',amountMinor:'20000',at:'2026-02-01T00:00:00Z',corroborating:false,settlement:{id:'settlement-'+vendorId,status:'APPROVED',replacesSettlementId:null,replacementSettlementId:null},payout:null}];result.historyCoverage.records=2;
 }
 return result;
}
export function financialSourceRegistryFixture(vendorId='vendor-a',audience:'ADMIN'|'VENDOR'='ADMIN'):import('../../src/lib/api/contracts').FinancialSourceRegistry{
 const d=financialSourceFixture(vendorId,audience);return {version:1,asOf:d.asOf,timezone:d.timezone,scope:d.scope,readOnly:true,page:{requestCursor:null,nextCursor:null,totalRecords:1,matchingCount:1,query:registryRequest('sources').query},coverage:{limit:50,returned:1,totalSourceRecords:1,hasMore:false,complete:true},sources:[d]};
}

// Contract-compatible R03 HTTP/unit fixtures. These preserve pre-R03 UI predicates,not financial writer evidence.
type FixtureQueueItem={source:'ready';id:string;vendorId:string;dashboard:FinanceDashboard}|{source:'batch';id:string;vendorId:string;batch:PayoutBatch};
const formatShortDate=(v:string)=>formatDateTime(v,{month:'short',day:'numeric',year:'numeric'},'No payment period');
function getAmountValue(value: string | null | undefined) {
  if (!value) {
    return 0;
  }

  const trimmed = value.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric)) {
    return numeric;
  }

  const sanitized = trimmed.replace(/[^\d,.-]/g, '');
  const lastComma = sanitized.lastIndexOf(',');
  const lastDot = sanitized.lastIndexOf('.');
  const decimalSeparator = lastComma > lastDot ? ',' : '.';
  const normalized = sanitized
    .replace(decimalSeparator === ',' ? /\./g : /,/g, '')
    .replace(decimalSeparator, '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasAmount(value: string | null | undefined) {
  return Math.abs(getAmountValue(value)) > 0.0001;
}

function getPaymentPeriodKey(item: FixtureQueueItem) {
  if (item.source === 'ready') {
    return 'current';
  }
  const date = parseSafeDate(item.batch.createdAt || item.batch.updatedAt);
  return date ? `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}` : 'unknown';
}

function getPaymentLabel(item: FixtureQueueItem) {
  if (item.source === 'ready') {
    return {
      primary: 'Ready payment preparation',
      secondary: `${item.dashboard.payoutBatchSummary?.eligibleRowCount ?? 0} eligible settlement rows${(item.dashboard.payoutBatchSummary?.eligibleCreditCount ?? 0) > 0 ? ` · ${item.dashboard.payoutBatchSummary?.eligibleCreditCount} correction credit` : ''}`,
    };
  }
  return {
    primary: 'Payment draft',
    secondary: formatShortDate(item.batch.createdAt),
  };
}

function getGrossAmount(item: FixtureQueueItem) {
  if (item.source === 'ready') {
    return item.dashboard.summary?.grossSales ?? 'No payment evidence yet';
  }
  return item.batch.grossAmount;
}

function getNetPayable(item: FixtureQueueItem) {
  if (item.source === 'ready') {
    const summary = item.dashboard.payoutBatchSummary;
    return summary?.netEligibleAfterDebtOffset ?? summary?.eligibleNetAmount ?? item.dashboard.summary?.payableBalance ?? 'No payment evidence yet';
  }
  return item.batch.netAmount;
}

function getQueueStatus(item: FixtureQueueItem): string {
  if (item.source === 'ready') {
    return 'Ready';
  }
  if (item.batch.status === 'draft') {
    return 'Needs Review';
  }
  if (item.batch.status === 'review') {
    return 'In Review';
  }
  if (item.batch.status === 'approved') {
    return 'Approved';
  }
  if (item.batch.status === 'execution_pending') {
    return 'In Review';
  }
  if (item.batch.status === 'paid') {
    return 'Paid';
  }
  if (item.batch.status === 'cashless_completed') {
    return 'Cashless Completed';
  }
  if (item.batch.status === 'paid_placeholder') {
    return 'In Review';
  }
  if (item.batch.status === 'cancelled') {
    return 'Cancelled';
  }
  return 'In Review';
}

function getIssues(item: FixtureQueueItem): string[] {
  const issues: string[] = [];
  if (item.source === 'ready') {
    const summary = item.dashboard.payoutBatchSummary;
    if ((summary?.blockedRowCount ?? 0) > 0) {
      issues.push('Hold');
    }
    if (hasAmount(summary?.outstandingDebtAmount) || hasAmount(summary?.debtOffsetPreviewAmount)) {
      issues.push('Debt');
    }
    return issues.length > 0 ? issues : ['Ready'];
  }

  if (hasAmount(item.batch.refundAmount)) {
    issues.push('Refund');
  }
  if (hasAmount(item.batch.outstandingDebtAmount) || hasAmount(item.batch.debtOffsetAmount) || hasAmount(item.batch.remainingDebtAmount)) {
    issues.push('Debt');
  }
  if (item.batch.warning) {
    issues.push('Hold');
  }
  if (item.batch.status === 'execution_pending') {
    issues.push('Hold');
  }
  return issues.length > 0 ? issues : ['Ready'];
}

function getWaitingReason(item: FixtureQueueItem) {
  if (item.source === 'ready') {
    const summary = item.dashboard.payoutBatchSummary;
    if ((summary?.blockedRowCount ?? 0) > 0) {
      return 'Missing payment evidence';
    }
    if (hasAmount(summary?.outstandingDebtAmount) || hasAmount(summary?.debtOffsetPreviewAmount)) {
      return 'Refund adjustment pending';
    }
    return null;
  }

  if (item.batch.warning) {
    return item.batch.warning;
  }
  if (hasAmount(item.batch.remainingDebtAmount)) {
    return 'Vendor hold';
  }
  if (item.batch.status === 'execution_pending') {
    return 'Export not ready';
  }
  return null;
}

function getNextAction(item: FixtureQueueItem): string {
  if (item.source === 'ready') {
    return 'Prepare Batch';
  }
  if (item.batch.status === 'draft') {
    return 'Mark for Review';
  }
  if (item.batch.status === 'review') {
    return hasAmount(item.batch.r1OffsetAmount) && !hasAmount(item.batch.netAmount) ? 'Complete Cashless' : 'Mark Paid';
  }
  return 'No action available';
}

function matchesWorkflow(item: FixtureQueueItem, workflow: string) {
  if (workflow === 'all') {
    return true;
  }
  if (workflow === 'ready_to_prepare') {
    return item.source === 'ready';
  }
  if (item.source !== 'batch') {
    return false;
  }
  if (workflow === 'paid') {
    return item.batch.status === 'paid';
  }
  if (workflow === 'approved') {
    return item.batch.status === 'approved' || item.batch.status === 'execution_pending';
  }
  return item.batch.status === workflow;
}

function matchesStatusFilter(item: FixtureQueueItem, statusFilter: string) {
  if (statusFilter === 'all') {
    return true;
  }
  if (statusFilter === 'ready_to_prepare') {
    return item.source === 'ready';
  }
  return item.source === 'batch' && item.batch.status === statusFilter;
}

function buildSearchHaystack(item: FixtureQueueItem, vendorLabel: string) {
  const payment = getPaymentLabel(item);
  return [
    vendorLabel,
    item.vendorId,
    payment.primary,
    payment.secondary,
    getQueueStatus(item),
    getNextAction(item),
    getIssues(item).join(' '),
    getWaitingReason(item),
    getGrossAmount(item),
    getNetPayable(item),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function paymentHistoryFixture(vendorId:string,rows:PayoutBatch[],ready:FinanceDashboard|null,query:Record<string,string>,vendorName=vendorId){
 const summary=ready?.payoutBatchSummary;const item:FixtureQueueItem|null=summary&&((summary.eligibleCreditCount??0)>0||(summary.eligibleRowCount>0&&!summary.latestBatch))?{source:'ready',id:'ready:'+vendorId,vendorId,dashboard:ready!}:null;
 const all:FixtureQueueItem[]=[...(item?[item]:[]),...rows.map(batch=>({source:'batch' as const,id:'batch:'+batch.id,vendorId:batch.vendorId,batch}))];const advanced=all.filter(i=>matchesStatusFilter(i,query.status??'all')&&(!query.period||query.period==='all'||getPaymentPeriodKey(i)===query.period)&&(query.highValueOnly!=='true'||Math.abs(getAmountValue(getNetPayable(i)))>=100000)&&(!query.q||buildSearchHaystack(i,vendorName).includes(query.q.toLowerCase())));const tabs=['all','ready_to_prepare','draft','review','approved','paid','cashless_completed','cancelled'];const matching=advanced.filter(i=>matchesWorkflow(i,query.workflow??'all')),offset=Number(query.cursor??0),visible=matching.slice(offset,offset+50),{cursor,pagination,view,vendorId:ignored,...normalized}=query;
 return {scope:{vendorId,audience:'ADMIN'},asOf:new Date().toISOString(),page:{requestCursor:cursor??null,nextCursor:offset+50<matching.length?String(offset+50):null,totalRecords:all.length,matchingCount:matching.length,query:normalized},items:visible.flatMap(i=>i.source==='batch'?[i.batch]:[]),ready:visible.some(i=>i.source==='ready')?ready:null,payoutTotalRecords:rows.length,payoutMatchingCount:matching.filter(i=>i.source==='batch').length,readinessMatches:matching.some(i=>i.source==='ready')?1:0,workflowCounts:Object.fromEntries(tabs.map(t=>[t,advanced.filter(i=>matchesWorkflow(i,t)).length])),periodOptions:[...new Set(all.map(getPaymentPeriodKey))].sort().reverse()};
}
export function adjustmentHistoryFixture(vendorId:string,records:RefundAdjustmentRecord[],query:Record<string,string>,vendorName=vendorId){
 const labels={pending:'Needs Review',partially_applied:'In Review',applied:'Approved',blocked:'Blocked',cancelled:'Cancelled'},type=(r:RefundAdjustmentRecord)=>r.reason.toLowerCase().includes('debt')?'Vendor debt':r.status==='partially_applied'||r.appliedAmountMinor>0?'Balance offset':r.reason.toLowerCase().includes('payment')?'Payment adjustment':'Refund deduction',next=(r:RefundAdjustmentRecord)=>r.status==='pending'||r.status==='partially_applied'&&r.remainingAmountMinor>0?'Apply':r.status==='blocked'?'Investigate':'View';
 const advanced=records.filter(r=>(!query.status||query.status==='all'||r.status===query.status)&&(!query.periodStart||Date.parse(r.updatedAt||r.createdAt)>=Date.parse(query.periodStart+'T00:00:00.000Z'))&&(!query.periodEnd||Date.parse(r.updatedAt||r.createdAt)<=Date.parse(query.periodEnd+'T23:59:59.999Z'))&&(query.highValueOnly!=='true'||Math.abs(r.amountMinor)>=100000)&&(!query.q||[vendorName,r.vendorId,r.references?.orderLabel,r.references?.refundLabel,type(r),labels[r.status],next(r),r.reason,r.blockedReason].filter(Boolean).join(' ').toLowerCase().includes(query.q)));
 const workflow=(r:RefundAdjustmentRecord,t:string)=>t==='all'||r.status===(t==='needs_review'?'pending':t),tabs=['all','needs_review','partially_applied','applied','blocked','cancelled'],matching=advanced.filter(r=>workflow(r,query.workflow??'all')),offset=Number(query.cursor??0),visible=matching.slice(offset,offset+50),{cursor,pagination,view,vendorId:ignored,...normalized}=query;
 return {ok:true,writesPerformed:false,scope:{vendorId,audience:'ADMIN'},asOf:new Date().toISOString(),page:{requestCursor:cursor??null,nextCursor:offset+50<matching.length?String(offset+50):null,totalRecords:records.length,matchingCount:matching.length,query:normalized},count:visible.length,statuses:Object.fromEntries(tabs.map(t=>[t,records.filter(r=>workflow(r,t)).length])),workflowCounts:Object.fromEntries(tabs.map(t=>[t,advanced.filter(r=>workflow(r,t)).length])),records:visible};
}
