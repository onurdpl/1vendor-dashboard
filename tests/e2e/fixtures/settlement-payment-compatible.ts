import { PrismaClient } from '../../../backend/node_modules/@prisma/client/index.js';
import { PrismaPg } from '../../../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
import { upsertSeedUser } from '../../../backend/prisma/seed-user-utils.js';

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
const {createEligibleTargetCapacity,addAcceptedRefundObligation}=await import('../../support/settlement-monetary-evidence.js');
const {createAdminManualDraftApproval}=await import('../../../backend/src/modules/finance/settlement-approval.service.js');
const {runAutomaticSettlementApprovalWorker}=await import('../../../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
const {upsertVendorBillingProfile}=await import('../../../backend/src/modules/vendors/vendor-billing-profile.service.js');
try {
  if(await db.user.count() || await db.vendor.count() || await db.settlementApproval.count())throw Error('Expected fresh isolated fixture');
  await db.vendor.create({data:{id:vendorId,name:'Compatible Vendor',status:'active'}});
  const admin=await upsertSeedUser(db,{name:'Compatible Admin',email:'admin@demo.com',role:'ADMIN',vendorIds:[vendorId]});
  await upsertSeedUser(db,{name:'Compatible Vendor User',email:'vendor@demo.com',role:'VENDOR',vendorIds:[vendorId]});
  await upsertVendorBillingProfile(vendorId,{legalCompanyName:'Synthetic Vendor',taxNumber:'synthetic-tax',taxOffice:'Synthetic',
    billingAddress:'Synthetic address',iban:'AT611904300234573201',bankBeneficiaryName:'Synthetic beneficiary'},
    {actor:{userId:admin.id,email:'admin@demo.com'}});
  const orderId='compatible-order';
  await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId,currency:'TRY'}});
  // The earlier signed refund and its later partial application coexist with
  // the existing TRY 900 payment. Keep both cases in the same live workspace.
  const {createDirectRefundOrigin}=await import('../../support/settlement-monetary-evidence.js');
  const {at,end}=await createDirectRefundOrigin(db,{id:'compatible-direct',vendorId,orderId,actorId:admin.id});
  await addAcceptedRefundObligation(db,{id:'compatible-debt',vendorId,orderId,netMinor:10000,kind:'debt',at:new Date('2026-01-02')});
  const earlier=new Date(at.getTime()-3600000);
  await createEligibleTargetCapacity(db,{id:'compatible-sale',vendorId,orderId,amountMinor:100000,createdAt:earlier});
  const draft=await createAdminManualDraftApproval({vendorId,candidateScope:'date_range',
    periodStart:earlier,periodEnd:new Date(earlier.getTime()+1000)});
  await runAutomaticSettlementApprovalWorker({vendorId});
  const approved=await db.settlementApproval.findUniqueOrThrow({where:{id:draft.id}});
  if(approved.status!=='APPROVED'||approved.netPayableMinor!==90000||approved.creationOrigin!=='ADMIN_MANUAL')throw Error('Target approval missing');
  await createEligibleTargetCapacity(db,{id:'compatible-partial',vendorId,orderId,amountMinor:500,createdAt:new Date()});
  const partial=await createAdminManualDraftApproval({vendorId,candidateScope:'date_range',periodStart:end,periodEnd:new Date(Date.now()+1000)});
  await runAutomaticSettlementApprovalWorker({vendorId});
  const zero=await db.settlementApproval.findUniqueOrThrow({where:{id:partial.id}});
  if(zero.status!=='APPROVED'||zero.netPayableMinor!==0)throw Error('Partial closure fixture mismatch');
} finally {await db.$disconnect();}
