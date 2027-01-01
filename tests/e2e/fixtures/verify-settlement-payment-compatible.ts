import { PrismaClient } from '../../../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../../../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
import assert from 'node:assert/strict';

const databaseUrl = process.env.DATABASE_URL?.trim();
const target = databaseUrl ? new URL(databaseUrl) : null;
if (process.env.BROWSER_SMOKE_ALLOW_LOCAL_DB !== '1' || !target ||
    !['localhost', '127.0.0.1'].includes(target.hostname) ||
    !/^\/vendor_dashboard_browser_smoke_[0-9]+_[0-9]+$/.test(target.pathname)) {
  throw new Error('Compatible payment browser fixture requires a dedicated local browser-smoke database.');
}

process.env.DATABASE_URL = databaseUrl;
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
const vendorId='browser-smoke-compatible-vendor';
try {
 const attempts=await db.settlementPaymentAllocation.findMany({where:{vendorId},include:{payoutBatch:true,settlementApproval:true}});
 assert.equal(await db.settlementPaymentAllocation.count(),2);
 const payment=attempts.find(a=>a.status==='COMPLETED');
 const cancelled=attempts.find(a=>a.status==='RELEASED');
 assert(payment && cancelled);
 assert.equal(cancelled.payoutBatch.status,'CANCELLED');
 assert.equal(cancelled.settlementApprovalId,payment.settlementApprovalId);
 assert.notEqual(cancelled.payoutBatchId,payment.payoutBatchId);
 assert.equal(cancelled.destinationCapturedAt,null);
 assert.equal(payment.status,'COMPLETED');
 assert.equal(payment.financialContract,'SETTLEMENT_SOURCES_V1');
 assert.equal(payment.payoutBatch.status,'PAID');
 assert.equal(Number(payment.payoutBatch.netAmount),900);
 assert.equal(payment.settlementApproval.netPayableMinor,90000);
 assert.equal(payment.paymentReference,'synthetic-01c-reference');
 assert(payment.destinationCapturedAt && payment.payoutBatch.eftAttestedAt);
 assert.deepEqual(await db.$queryRaw`SELECT "amountMinor","status" FROM "SettlementMonetaryApplication" WHERE "settlementApprovalId"=${payment.settlementApprovalId}`,[{amountMinor:10000,status:'FINALIZED'}]);
 assert.equal(await db.financeEvent.count({where:{vendorId,eventType:'PAYOUT_PAID'}}),1);
 assert.equal(await db.vendorBalanceEvent.count({where:{vendorId,type:'VENDOR_DEBT_OFFSET'}}),0);
 const refund=await db.settlementMonetaryApplication.findMany({where:{directRefundLedgerId:'compatible-direct-ledger'}});
 assert.equal(refund.length,1);
 assert.equal(refund[0].originalAmountMinor,880);
 assert.equal(refund[0].amountMinor,500);
 assert.equal(refund[0].status,'FINALIZED');
 const closure=await db.settlementApproval.findUniqueOrThrow({where:{id:refund[0].settlementApprovalId}});
 assert.equal(closure.status,'APPROVED');
 assert.equal(closure.netPayableMinor,0);
 assert.equal(await db.settlementPaymentAllocation.count({where:{settlementApprovalId:closure.id}}),0);
 assert.equal(await db.settlementRefundAdjustment.count({where:{refundFinanceLedgerEntryId:'compatible-direct-ledger'}}),0);
 const payouts=await db.payoutBatch.findMany({where:{vendorId},select:{id:true,status:true,netAmount:true}});
 assert.equal(payouts.length,3);
 assert.deepEqual(payouts.map(p=>p.id).sort(),[payment.payoutBatchId,cancelled.payoutBatchId,'compatible-debt-paid'].sort());
 const prior=payouts.find(p=>p.id==='compatible-debt-paid');
 assert.equal(prior?.status,'PAID');
 assert.equal(Number(prior?.netAmount),2000);
 console.log(JSON.stringify({originalMinor:880,finalizedMinor:500,outstandingMinor:380,zeroClosure:refund[0].settlementApprovalId}));
 console.log(JSON.stringify({settlementId:payment.settlementApprovalId,payoutId:payment.payoutBatchId,approvedMinor:90000,paidMinor:90000,debtAppliedOnce:10000}));
} finally {await db.$disconnect();}
