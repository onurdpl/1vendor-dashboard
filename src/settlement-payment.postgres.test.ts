import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {appendFileSync,readFileSync,readdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {PrismaClient,Prisma} from '../backend/node_modules/@prisma/client/index.js';
import {PrismaPg} from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
import {createEligibleTargetCapacity,addAcceptedRefundObligation} from '../tests/support/settlement-monetary-evidence.js';
import {requireValidIban} from '../backend/src/lib/iban-validation.js';

const syntheticEnvelope=vi.hoisted(()=>JSON.stringify({id:'synthetic-refund',kind:'refund',status:'success',amount:'3399.00',currency:'TRY'}));
const evidenceFixture=vi.hoisted(()=>({key:'initial'}));
const orderEnvelope=vi.hoisted(()=>(key:string)=>JSON.stringify({
  id:'synthetic-'+key+'-external-order', currency:'TRY', total_price_set:{shop_money:{currency_code:'TRY'}},
  line_items:[{id:'synthetic-line-item',price_set:{shop_money:{currency_code:'TRY',amount:'3399.00'}}}],
}));
// Supply a synthetic pin only. All financial relationships and evidence checks run against PostgreSQL.
vi.mock('../backend/src/modules/finance/historical-refund-evidence.js',async()=>{
 const {createHash}=await import('node:crypto');
 const id=(part:string)=>'synthetic-'+evidenceFixture.key+'-'+part;
 const combined=()=>evidenceFixture.key==='order-1001';
 return {historicalRefundProof:{
   get vendor(){return combined()?'sporjinal':id('legacy-vendor')},get adjustment(){return id('adjustment')},get order(){return id('order')},
   get externalOrder(){return id('external-order')},get allocation(){return id('allocation')},get sale(){return combined()?'fin-sporjinal-sale-7621834670417':id('sale')},
   get refund(){return id('refund-record')},get externalRefund(){return id('refund')},get ledger(){return id('refund-ledger')},
   get approval(){return combined()?'cmq86fqre001c8535mfuop5bu':id('approval')},get line(){return combined()?'cmq86fqrf001i85356p9mlq48':id('line')},get application(){return id('application')},
   get draft(){return id('draft')},get draftLine(){return id('draft-line')},createdAt:'2026-06-19T18:28:36.839Z',
   get orderWebhook(){return id('order-webhook')},get orderDigest(){return createHash('sha256').update(orderEnvelope(evidenceFixture.key)).digest('hex')},
   get webhook(){return id('webhook')},digest:createHash('sha256').update(syntheticEnvelope).digest('hex'),
   get sync(){return id('sync')},get syncLine(){return id('sync-line')},
   externalLine:'synthetic-line-item',externalRefundLine:'synthetic-refund-line-item',
 }};
});
const url=process.env.TEST_DATABASE_URL;const suite=url?describe:describe.skip;
suite('01B3.5 compatible Settlement payment and banking (isolated PostgreSQL)',()=>{
 let db:PrismaClient;let actorId:string;let n=0;const prefix=`payment-${process.pid}-${Date.now()}`;const next=()=>`${prefix}-${++n}`;
 let payment:typeof import('../backend/src/modules/finance/settlement-payment.service.js');
 let settlement:typeof import('../backend/src/modules/finance/settlement-approval.service.js');
 let banking:typeof import('../backend/src/modules/vendors/vendor-billing-profile.service.js');
 let globalDb:typeof import('../backend/src/db/prisma.js')['prisma'];
 function iban(seed='1'){let base='AT00'+seed.padStart(16,'0');let r=0;for(const c of base.slice(4)+'102900')r=(r*10+Number(c))%97;return 'AT'+String(98-r).padStart(2,'0')+base.slice(4);}
 const legal={legalCompanyName:'Synthetic Vendor',taxNumber:'synthetic-tax',taxOffice:'Synthetic',billingAddress:'Synthetic address'};
 const context=()=>({actor:{userId:actorId,email:'synthetic-admin@example.test'}});
 async function bank(vendorId:string,which='1',beneficiary:string|null='Synthetic beneficiary'){
  return banking.upsertVendorBillingProfile(vendorId,{...legal,iban:iban(which),bankBeneficiaryName:beneficiary},context());
 }
 async function fixture(amountMinor=300000,commission=0,existingVendor?:string,historical=false){
  const vendorId=existingVendor??next();if(!existingVendor)await db.vendor.create({data:{id:vendorId,name:'Synthetic',status:'inactive'}});
  const id=next();await db.shopifyOrder.create({data:{id,sourceShopifyOrderId:id,sourceShopifyOrderNumber:id,currency:'TRY'}});
  await createEligibleTargetCapacity(db,{id,vendorId,orderId:id,amountMinor});
  if(commission)await db.financeLedgerEntry.update({where:{id:id+'-sale'},data:{commissionPercentSnapshot:commission,commissionVatPercentSnapshot:20}});
  const draft=historical?await settlement.createDraftApproval({vendorId}):await settlement.createSettlementMonetaryDraft({vendorId});await settlement.approveSettlementApproval(draft.id,actorId);
  return {vendorId,id,settlementId:draft.id,net:draft.netPayableMinor};
 }
 async function prepare(f:{vendorId:string;settlementId:string}){const p=await payment.prepareSettlementPayment({...f,actorId});if(p.kind!=='PAYOUT')throw new Error('Expected positive payment');return p;}
 async function snapshot(vendorId:string){const reader=new PrismaClient({adapter:new PrismaPg({connectionString:url})});try{return await reader.$transaction(async tx=>{
  const headers=await tx.settlementApproval.findMany({where:{vendorId},orderBy:{id:'asc'}});
  const apps=await tx.$queryRaw`SELECT "id","settlementApprovalId","sourceKey","amountMinor","status" FROM "SettlementMonetaryApplication" WHERE "vendorId"=${vendorId} ORDER BY "id"`;
  const payouts=await tx.payoutBatch.findMany({where:{vendorId},orderBy:{id:'asc'},include:{lines:true}});
  const allocations=await tx.settlementPaymentAllocation.findMany({where:{vendorId},orderBy:{id:'asc'}});
  const sources=await tx.settlementRefundAdjustment.findMany({where:{vendorId},include:{payoutOffsetClaims:true}});
  for(const s of sources){expect(s.originalAmountMinor).toBe(s.appliedAmountMinor+s.remainingAmountMinor);const used=(apps as any[]).filter(a=>a.sourceKey===JSON.stringify(['REFUND_ADJUSTMENT',s.id])&&a.status!=='RELEASED').reduce((n,a)=>n+a.amountMinor,0);expect(s.appliedAmountMinor+used+s.payoutOffsetClaims.filter(c=>c.status==='RESERVED').reduce((n,c)=>n+c.reservedAmountMinor,0)).toBeLessThanOrEqual(s.originalAmountMinor);}
  if(process.env.PAYMENT_EVIDENCE)appendFileSync(process.env.PAYMENT_EVIDENCE,JSON.stringify({vendorId,headers:headers.map(h=>({id:h.id,status:h.status,net:h.netPayableMinor})),apps,payouts:payouts.map(p=>({id:p.id,status:p.status,net:p.netAmount,lines:p.lines.map(l=>({id:l.id,settlementLine:l.settlementApprovalLineId,amount:l.amountSnapshot}))})),allocations:allocations.map(({destinationIban,destinationBeneficiary,...a})=>({...a,destinationHash:destinationIban?createHash('sha256').update(destinationIban).digest('hex'):null,beneficiaryPresent:!!destinationBeneficiary}))})+'\n');
  return {headers,apps,payouts,allocations,sources};
 },{isolationLevel:'RepeatableRead'});}finally{await reader.$disconnect();}}
 beforeAll(async()=>{
  const target=new URL(url!);expect(target.hostname).toBe('127.0.0.1');expect(target.pathname).toBe('/fin_payment_validation');expect(process.env.PAYMENT_TEST_ISOLATED).toBe('1');
  process.env.DATABASE_URL=url;process.env.NODE_ENV='test';db=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  const [identity]=await db.$queryRaw`SELECT current_database() AS name,current_user AS owner,inet_server_port() AS port,current_setting('data_directory') AS directory,system_identifier::text AS systemid FROM pg_control_system()`;
  expect(identity).toEqual(JSON.parse(process.env.PAYMENT_DATABASE_IDENTITY!));
  const migrations=readdirSync('backend/prisma/migrations',{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>({migration_name:x.name,checksum:createHash('sha256').update(readFileSync(`backend/prisma/migrations/${x.name}/migration.sql`)).digest('hex')})).sort((a,b)=>a.migration_name.localeCompare(b.migration_name));expect(migrations).toHaveLength(142);
  expect(await db.$queryRaw`SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`).toEqual(migrations);
  ({prisma:globalDb}=await import('../backend/src/db/prisma.js'));payment=await import('../backend/src/modules/finance/settlement-payment.service.js');settlement=await import('../backend/src/modules/finance/settlement-approval.service.js');banking=await import('../backend/src/modules/vendors/vendor-billing-profile.service.js');
  actorId=next();await db.user.create({data:{id:actorId,email:actorId+'@example.test',name:'Synthetic Admin',role:'ADMIN',status:'active',passwordHash:'synthetic-not-a-login'}});
 });
 afterAll(async()=>{vi.restoreAllMocks();await db?.$disconnect();await globalDb?.$disconnect();});
 it('01C public historical direct refund joins the target before Approval and is paid only once',async()=>{
  const {default:Fastify}=await import('../backend/node_modules/fastify/fastify.js');
  const {default:jwt}=await import('../backend/node_modules/jsonwebtoken/index.js');
  const {registerFinanceRoutes}=await import('../backend/src/modules/finance/finance.routes.js');
  const {runAutomaticSettlementApprovalWorker}=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
  const {createDirectRefundOrigin}=await import('../tests/support/settlement-monetary-evidence.js');
  const app=Fastify();const secret='synthetic-isolated-01c-test';
  registerFinanceRoutes(app,{JWT_SECRET:secret} as any);
  const headers={authorization:'Bearer '+jwt.sign({sub:actorId,credentialVersion:0},secret)};
  const post=async(url:string,payload:object,status=200)=>{
    const response=await app.inject({method:'POST',url,headers,payload});
    expect(response.statusCode,response.body).toBe(status);
    return response.json();
  };
  const vendorId=next(),orderId=next();
  await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});
  await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId,currency:'TRY'}});
  const original=await createDirectRefundOrigin(db,{id:next(),vendorId,orderId,actorId});
  await createEligibleTargetCapacity(db,{id:next(),vendorId,orderId,amountMinor:2000});
  const route='/admin/finance/settlement-approvals';
  const base='/admin/payout-batches/';
  try{
    const before=await snapshot(vendorId);
    expect((await post(route+'/preview',{vendorId})).monetaryEstimate).toMatchObject({
      baseNetMinor:2000,netPayableMinor:1120,applications:[{type:'DIRECT_REFUND',id:original.ledgerId,amountMinor:880}]});
    expect(await snapshot(vendorId)).toEqual(before);
    const draft=await post(route,{vendorId});
    expect(draft.netPayableMinor).toEqual(1120);
    expect((await snapshot(vendorId)).apps).toMatchObject([{status:'PROVISIONAL',amountMinor:880}]);
    await runAutomaticSettlementApprovalWorker({vendorId});
    const approved=await snapshot(vendorId);
    expect(approved.apps).toMatchObject([{status:'FINALIZED',amountMinor:880}]);
    expect(approved.headers.find(h=>h.id===draft.id)).toMatchObject({status:'APPROVED',netPayableMinor:1120});
    const negative=await post(base+'prepare',{vendorId,settlementId:original.historicalId},400);
    expect(negative.message).toBe('SETTLEMENT_PAYMENT_NEGATIVE_AUTHORITY');
    const first=await post(base+'prepare',{vendorId,settlementId:draft.id});
    expect(first.batch.compatiblePayment.amountMinor).toEqual(1120);
    await post(base+first.batch.id+'/cancel',{reason:'Synthetic unsent DRAFT'});
    const second=await post(base+'prepare',{vendorId,settlementId:draft.id});
    expect(second.batch.compatiblePayment.amountMinor).toEqual(1120);
    await bank(vendorId);
    await post(base+second.batch.id+'/mark-review',{});
    await post(base+second.batch.id+'/mark-paid',{paidAt:new Date().toISOString(),
      eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next(),eftAmountMinor:1120});
    const state=await snapshot(vendorId);
    expect(state.apps).toEqual(approved.apps);
    expect(state.payouts.map(p=>p.status).sort()).toEqual(['CANCELLED','PAID']);
    expect(state.allocations.map(a=>a.status).sort()).toEqual(['COMPLETED','RELEASED']);
    expect(state.headers.find(h=>h.id===original.historicalId)).toEqual(before.headers[0]);
    expect(await db.vendorBalanceEvent.count({where:{vendorId}})).toEqual(0);
    expect(await db.settlementRefundAdjustment.count({where:{vendorId}})).toEqual(0);
  }finally{await app.close();}
 });
 it('01C public manual creator, automatic Approval and exact compatible payment conserve TRY 1000 less TRY 100 Debt',async()=>{
  const {default:Fastify}=await import('../backend/node_modules/fastify/fastify.js');
  const {default:jwt}=await import('../backend/node_modules/jsonwebtoken/index.js');
  const {registerFinanceRoutes}=await import('../backend/src/modules/finance/finance.routes.js');
  const {runAutomaticSettlementApprovalWorker}=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
  const app=Fastify();const secret='synthetic-isolated-01c-test';
  registerFinanceRoutes(app,{JWT_SECRET:secret} as any);
  const headers={authorization:'Bearer '+jwt.sign({sub:actorId,credentialVersion:0},secret)};
  const post=async(url:string,payload:object,status=200)=>{
    const response=await app.inject({method:'POST',url,headers,payload});
    expect(response.statusCode,response.body).toBe(status);
    return response.json();
  };
  const vendorId=next(),orderId=next(),id=next();
  await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});
  await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});
  await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:10000,kind:'debt',at:new Date('2026-01-02')});
  await createEligibleTargetCapacity(db,{id,vendorId,orderId,amountMinor:100000});
  const route='/admin/finance/settlement-approvals';
  const base='/admin/payout-batches/';
  try{
    const estimate=await post(route+'/preview',{vendorId});
    expect(estimate.monetaryEstimate).toMatchObject({baseNetMinor:100000,netPayableMinor:90000});
    expect((await snapshot(vendorId)).apps).toEqual([]);
    const draft=await post(route,{vendorId,creationOrigin:'AUTONOMOUS_SCHEDULER'});
    expect(draft.netPayableMinor).toBe(90000);
    const provisional=await snapshot(vendorId);
    expect(provisional.headers[0].creationOrigin).toBe('ADMIN_MANUAL');
    expect(provisional.apps).toMatchObject([{status:'PROVISIONAL',amountMinor:10000}]);
    await runAutomaticSettlementApprovalWorker({vendorId});
    const approved=await snapshot(vendorId);
    expect(approved.headers[0]).toMatchObject({status:'APPROVED',netPayableMinor:90000});
    expect(approved.apps).toMatchObject([{status:'FINALIZED',amountMinor:10000}]);
    expect(await settlement.assessSettlementCancellationEligibility(draft.id,vendorId)).toMatchObject({reason:'FINALIZED_REVERSAL_NOT_AUTHORIZED'});
    await post(base+'prepare',{vendorId},400);
    await post(base+'prepare',{vendorId:next(),settlementId:draft.id},400);
    const input={vendorId,settlementId:draft.id};
    const first=await post(base+'prepare',input);
    expect(first.batch.compatiblePayment.amountMinor).toBe(90000);
    await post(base+'prepare',input,400);
    await bank(vendorId);
    await post(base+first.batch.id+'/mark-review',{});
    await post(base+first.batch.id+'/cancel',{reason:'No transfer'},409);
    await post(base+first.batch.id+'/cancel',{reason:'No transfer',confirmEftNotSent:true});
    const second=await post(base+'prepare',input);
    expect(second.batch.id).not.toBe(first.batch.id);
    await post(base+second.batch.id+'/mark-review',{});
    const paid={paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next(),eftAmountMinor:90000};
    await post(base+second.batch.id+'/mark-paid',{...paid,eftAmountMinor:80000},400);
    await post(base+second.batch.id+'/mark-paid',paid);
    const state=await snapshot(vendorId);
    expect(state.apps).toEqual(approved.apps);
    expect(state.allocations.map(a=>a.status).sort()).toEqual(['COMPLETED','RELEASED']);
    expect(state.payouts.filter(p=>p.status==='PAID' && p.id===second.batch.id).map(p=>Number(p.netAmount))).toEqual([900]);
    expect(state.payouts.filter(p=>p.status==='PAID' && p.id!==second.batch.id)).toEqual(approved.payouts);
    expect(await db.financeEvent.count({where:{vendorId,eventType:'PAYOUT_PAID'}})).toBe(1);
  }finally{await app.close();}
 });
 it('01C public exact preparation keeps TRY 400 and TRY 88 separate and returns explicit zero closure',async()=>{
   const {default:Fastify}=await import('../backend/node_modules/fastify/fastify.js');
   const {default:jwt}=await import('../backend/node_modules/jsonwebtoken/index.js');
   const {registerFinanceRoutes}=await import('../backend/src/modules/finance/finance.routes.js');
   const app=Fastify();const secret='synthetic-isolated-01c-test';
   registerFinanceRoutes(app,{JWT_SECRET:secret,R1_PAYOUT_ADMIN_ENABLED:true} as any);
   const headers={authorization:'Bearer '+jwt.sign({sub:actorId,credentialVersion:0},secret)};
   const post=async(input:{vendorId:string;settlementId:string})=>{
     const response=await app.inject({method:'POST',url:'/admin/payout-batches/prepare',headers,payload:{vendorId:input.vendorId,settlementId:input.settlementId}});
     expect(response.statusCode,response.body).toBe(200);
     return response.json();
   };
   try {
     const a=await fixture(40000),b=await fixture(8800,0,a.vendorId);
     const p=await post(a),q=await post(b);
     expect(p.batch.id).not.toBe(q.batch.id);
     expect([p.batch.compatiblePayment.amountMinor,q.batch.compatiblePayment.amountMinor]).toEqual([40000,8800]);
     const prior=await snapshot(a.vendorId);
     expect(prior.allocations.map(r=>r.settlementApprovalId).sort()).toEqual([a.settlementId,b.settlementId].sort());
     const vendorId=next(),orderId=next();
     await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});
     await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});
     await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:10000,kind:'adjustment',at:new Date('2026-01-02')});
     const zero=await fixture(10000,0,vendorId);
     const before=await snapshot(vendorId);
     expect(await post(zero)).toEqual({kind:'FINANCIAL_CLOSURE_NO_EFT',settlementId:zero.settlementId});
     expect(await snapshot(vendorId)).toEqual(before);
     expect(before.payouts).toEqual([]);
     expect(before.allocations).toEqual([]);
     expect(await db.financeEvent.count({where:{vendorId,eventType:'PAYOUT_PAID'}})).toBe(0);
   }finally{await app.close();}
 });
 it('01C scheduled creators and exact released Adjustment Replacement preserve the frozen cutoff and one successor',async()=>{
   const {buildScheduledSettlementCycleKey}=await import('../backend/src/modules/finance/settlement-schedule.service.js');
   const {createControlledSettlementReplacementDraft}=await import('../backend/src/modules/finance/settlement-replacement-writer.service.js');
   const {assessCancelledScheduledSettlementReplacement}=await import('../backend/src/modules/finance/settlement-replacement-assessment.service.js');
   const run=new Date();run.setUTCHours(0,0,0,0);
   const cutoff=new Date(run.getTime()+86400000-1);
   vi.useFakeTimers({toFake:['Date']});
   try { for(const autonomous of [false,true]){
     vi.setSystemTime(new Date(cutoff.getTime()-3600000));
     const vendorId=next(),orderId=next();
     await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});
     await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});
     const source=await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:4000,kind:'adjustment',at:new Date('2026-01-02')});
     await createEligibleTargetCapacity(db,{id:next(),vendorId,orderId,amountMinor:10000});
     vi.setSystemTime(new Date(cutoff.getTime()+60000));
     const input={vendorId,periodEnd:cutoff,asOfDate:cutoff,candidateScope:'date_range' as const,scheduledRunDate:run,scheduledPeriodEnd:cutoff,scheduledCycleKey:buildScheduledSettlementCycleKey(vendorId,run)};
     const draft=await (autonomous?settlement.createAutonomousScheduledDraftApproval:settlement.createAdminScheduledDraftApproval)(input);
     expect(draft.netPayableMinor).toBe(6000);
     expect((await snapshot(vendorId)).headers.find(h=>h.id===draft.id)?.creationOrigin).toBe(autonomous?'AUTONOMOUS_SCHEDULER':'ADMIN_SCHEDULED');
     expect(await settlement.assessSettlementCancellationEligibility(draft.id,vendorId)).toMatchObject({state:'eligible'});
     await settlement.cancelSettlementApproval(draft.id,actorId);
     const originalSettlementApprovalId=draft.id;
     const request={vendorId,originalSettlementApprovalId,requestId:next(),adminUserId:actorId,reason:'Verified replacement'};
     expect(await assessCancelledScheduledSettlementReplacement(request)).toMatchObject({outcome:'ELIGIBLE'});
     const result=await createControlledSettlementReplacementDraft(request);
     expect((await createControlledSettlementReplacementDraft(request)).replacementSettlementApprovalId).toBe(result.replacementSettlementApprovalId);
     await expect(createControlledSettlementReplacementDraft({...request,requestId:next()})).rejects.toThrow();
     const state=await snapshot(vendorId);
     expect(state.headers.find(h=>h.id===result.replacementSettlementApprovalId)).toMatchObject({netPayableMinor:6000,creationOrigin:'CONTROLLED_REPLACEMENT'});
     expect(state.apps).toMatchObject([{sourceKey:JSON.stringify(['REFUND_ADJUSTMENT',source.sourceId]),amountMinor:4000},{sourceKey:JSON.stringify(['REFUND_ADJUSTMENT',source.sourceId]),amountMinor:4000}]);
     expect((state.apps as any[]).map(a=>a.status).sort()).toEqual(['PROVISIONAL','RELEASED']);
   }} finally { vi.useRealTimers(); }
 });
 it('A-D restricted provisioning, missing/invalid bank rejection and valid local activation without beneficiary',async()=>{
  const {provisionVendor}=await import('../backend/src/modules/vendors/vendor-provisioning.service.js');const {updateVendorStatus}=await import('../backend/src/modules/vendors/vendor-status.service.js');
  const vendorId=next();const created=await provisionVendor({vendorId,vendorName:'Synthetic',adminName:'Synthetic user',adminEmail:vendorId+'@example.test',restrictionReason:'Onboarding'},context());expect(created.vendorStatus).toBe('inactive');expect(await db.vendorBillingProfile.count({where:{vendorId}})).toBe(0);
  await db.vendorShippingConfig.create({data:{vendorId,outboundMethod:'KARGONOMI'}});const before=await db.vendor.findUnique({where:{id:vendorId}});await expect(updateVendorStatus(vendorId,{status:'active'},context())).rejects.toThrow('BANK_IBAN_REQUIRED');expect(await db.vendor.findUnique({where:{id:vendorId}})).toEqual(before);
  for(const invalid of ['AT123','AT00ABCDEFGHIJKLMNOP',iban().slice(0,-1)+'X',iban().slice(0,2)+'00'+iban().slice(4)])await expect(banking.upsertVendorBillingProfile(vendorId,{...legal,iban:invalid},context())).rejects.toThrow('BANK_IBAN_INVALID');
  await bank(vendorId,'1',null);expect((await updateVendorStatus(vendorId,{status:'active'},context())).status).toBe('active');await banking.upsertVendorBillingProfile(vendorId,{...legal,iban:null,bankBeneficiaryName:null},context());expect((await db.vendor.findUniqueOrThrow({where:{id:vendorId}})).status).toBe('active');
 });
 it('H actual audit INSERT failure rolls back the banking declaration and version',async()=>{
  const f=await fixture();await bank(f.vendorId);const before=await db.vendorBillingProfile.findUniqueOrThrow({where:{vendorId:f.vendorId}});
  await db.$executeRawUnsafe(`CREATE FUNCTION payment_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."vendorId"='${f.vendorId}' THEN RAISE EXCEPTION 'synthetic audit insert failure'; END IF; RETURN NEW; END $$`);
  await db.$executeRawUnsafe('CREATE TRIGGER payment_test_audit_failure BEFORE INSERT ON "VendorProfileAuditLog" FOR EACH ROW EXECUTE FUNCTION payment_test_audit_failure()');
  try{await expect(bank(f.vendorId,'2')).rejects.toThrow();expect(await db.vendorBillingProfile.findUniqueOrThrow({where:{vendorId:f.vendorId}})).toEqual(before);}finally{await db.$executeRawUnsafe('DROP TRIGGER payment_test_audit_failure ON "VendorProfileAuditLog"');await db.$executeRawUnsafe('DROP FUNCTION payment_test_audit_failure()');}
 });
 it('I-K standard2640 remains bank-independent Settlement then REVIEW freezes declared destination with no new deductions',async()=>{
  const f=await fixture(300000,10);expect(f.net).toBe(264000);const p=await prepare(f);await expect(payment.reviewSettlementPayment(p.batch.id,actorId)).rejects.toThrow('BANK_IBAN_REQUIRED');
  await bank(f.vendorId,'1',null);await expect(payment.reviewSettlementPayment(p.batch.id,actorId)).rejects.toThrow('DECLARED_BENEFICIARY_REQUIRED');await bank(f.vendorId);
  const before=await snapshot(f.vendorId);const reviewed=await payment.reviewSettlementPayment(p.batch.id,actorId);expect(reviewed.destinationIban).toBe(iban());expect(reviewed.destinationRecordedBy).toBe(actorId);expect(reviewed.paymentAmountMinor).toBe(264000);
  const after=await snapshot(f.vendorId);expect(after.apps).toEqual(before.apps);expect(after.headers).toEqual(before.headers);expect(after.payouts[0].netAmount.toString()).toBe('2640');
  await payment.markSettlementPaymentPaid({payoutBatchId:p.batch.id,actorId,eftAmountMinor:264000,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()});const paid=await snapshot(f.vendorId);expect(paid.payouts[0].status).toBe('PAID');expect(paid.allocations[0].paymentAmountMinor).toBe(264000);expect(paid.apps).toEqual(before.apps);
 });
 it('L-M before REVIEW captures B; after REVIEW change pauses progression without modifying frozen money or destination',async()=>{
  const f=await fixture();await bank(f.vendorId);const p=await prepare(f);await bank(f.vendorId,'2');await payment.reviewSettlementPayment(p.batch.id,actorId);await bank(f.vendorId,'3');
  const before=await snapshot(f.vendorId);await expect(payment.markSettlementPaymentPaid({payoutBatchId:p.batch.id,actorId,eftAmountMinor:f.net,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()})).rejects.toThrow('DESTINATION_CHANGED');const after=await snapshot(f.vendorId);expect(after).toEqual(before);expect(after.allocations[0].destinationIban).toBe(iban('2'));
 });
 it('N no-EFT release permits reprepare with new B, retains original A and all FINALIZED applications',async()=>{
  const vendorId=next();await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});const orderId=next();await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:88000,kind:'adjustment',at:new Date('2026-01-02')});const f=await fixture(300000,0,vendorId);expect(f.net).toBe(212000);await bank(f.vendorId);const p=await prepare(f);await payment.reviewSettlementPayment(p.batch.id,actorId);await bank(f.vendorId,'2');const before=await snapshot(f.vendorId);expect(before.apps).toMatchObject([{amountMinor:88000,status:"FINALIZED"}]);
  await expect(payment.cancelSettlementPayment({payoutBatchId:p.batch.id,actorId,reason:'Synthetic',confirmEftNotSent:false})).rejects.toThrow('NO_EFT_ATTESTATION');
  await payment.cancelSettlementPayment({payoutBatchId:p.batch.id,actorId,reason:'Synthetic confirmed no EFT',confirmEftNotSent:true});const q=await prepare(f);await payment.reviewSettlementPayment(q.batch.id,actorId);const after=await snapshot(f.vendorId);expect(after.apps).toEqual(before.apps);expect(after.allocations.find(a=>a.payoutBatchId===p.batch.id)).toMatchObject({status:'RELEASED',destinationIban:iban()});expect(after.allocations.find(a=>a.payoutBatchId===q.batch.id)).toMatchObject({status:'ACTIVE',destinationIban:iban('2')});
 });
 it('P-Q mandatory application reference and concurrent duplicate completion roll back the losing complete transaction',async()=>{
  const a=await fixture(),b=await fixture();await bank(a.vendorId);await bank(b.vendorId);const p=await prepare(a),q=await prepare(b);await payment.reviewSettlementPayment(p.batch.id,actorId);await payment.reviewSettlementPayment(q.batch.id,actorId);
  const input={actorId,eftAmountMinor:a.net,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:'   '};await expect(payment.markSettlementPaymentPaid({...input,payoutBatchId:p.batch.id})).rejects.toThrow('BANK_REFERENCE_REQUIRED');
  const reference=next();let entrants=0,firstPid=0;let ready!:()=>void,release!:()=>void,wrote!:()=>void,commit!:()=>void;
  const both=new Promise<void>(r=>ready=r),go=new Promise<void>(r=>release=r),firstWrite=new Promise<void>(r=>wrote=r),commitGate=new Promise<void>(r=>commit=r);
  const original=globalDb.$transaction.bind(globalDb);
  const spy=vi.spyOn(globalDb,'$transaction').mockImplementation(((fn:any,options:any)=>typeof fn!=='function'?original(fn,options):original(async(tx:any)=>fn(new Proxy(tx,{get(t,k){if(k==='$executeRaw')return async(...args:any[])=>{if(args[0]?.values?.includes(reference)){if(++entrants===2)ready();await go;}return t.$executeRaw(...args);};if(k!=='settlementPaymentAllocation')return Reflect.get(t,k);const delegate=t[k];return new Proxy(delegate,{get(d,m){if(m!=='update')return Reflect.get(d,m);return async(args:any)=>{if(args.data?.paymentReference!==reference)return d.update(args);const [{pid}]=await t.$queryRaw`SELECT pg_backend_pid() AS pid`;const row=await d.update(args);firstPid=pid;wrote();await commitGate;return row;};}});}})),options))as any);
  const pending=Promise.allSettled([payment.markSettlementPaymentPaid({...input,payoutBatchId:p.batch.id,paymentReference:reference}),payment.markSettlementPaymentPaid({...input,payoutBatchId:q.batch.id,paymentReference:reference})]);
  let result:Awaited<typeof pending>;
  try{await both;release();await firstWrite;const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');await waitBlocked(db,firstPid);commit();result=await pending;}finally{release();commit();spy.mockRestore();await pending;}
  expect(result!.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(result!.filter(r=>r.status==='rejected')).toHaveLength(1);
  const x=await snapshot(a.vendorId),y=await snapshot(b.vendorId);expect([...x.payouts,...y.payouts].filter(b=>b.status==='PAID')).toHaveLength(1);expect([...x.allocations,...y.allocations].filter(a=>a.status==='COMPLETED')).toHaveLength(1);expect(await db.financeEvent.count({where:{referenceId:{in:[p.batch.id,q.batch.id]},eventType:'PAYOUT_PAID'}})).toBe(1);
 });
 it('whole-Settlement hold does not block unrelated Settlement and duplicate preparation has one owner',async()=>{
  const a=await fixture(40000),b=await fixture(8800,0,a.vendorId);await db.vendorAllocation.update({where:{id:a.id},data:{cancelRefundReviewStatus:'PENDING_REVIEW'}});
  await expect(prepare(a)).rejects.toThrow('FINANCIAL_HOLD');const outcomes=await Promise.allSettled([prepare(b),prepare(b)]);expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(r=>r.status==='rejected')).toHaveLength(1);await snapshot(a.vendorId);
 });
 it('zero payable closes financially without payout, paidAt, reference or reopening finalized slices',async()=>{
  const vendorId=next();await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});const orderId=next();await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:10000,kind:'adjustment',at:new Date('2026-01-02')});
  const f=await fixture(10000,0,vendorId);expect(f.net).toBe(0);expect(await payment.prepareSettlementPayment({...f,actorId})).toMatchObject({kind:'FINANCIAL_CLOSURE_NO_EFT'});const x=await snapshot(vendorId);expect(x.allocations).toHaveLength(0);expect((x.apps as any[]).every(a=>a.status==='FINALIZED')).toBe(true);
 });
 it('O explicit Admin sent-EFT reconciliation completes frozen A only; uncertain/incorrect proof remains closed',async()=>{
  const f=await fixture();await bank(f.vendorId);const p=await prepare(f);await payment.reviewSettlementPayment(p.batch.id,actorId);await bank(f.vendorId,'2');const before=await snapshot(f.vendorId);
  const input={payoutBatchId:p.batch.id,actorId,eftAmountMinor:f.net,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()};
  await expect(payment.markSettlementPaymentPaid(input)).rejects.toThrow('DESTINATION_CHANGED');
  await expect(payment.markSettlementPaymentPaid({...input,reconciliation:{confirmExecutedToFrozenDestination:true,amountMinor:f.net-1,currency:'TRY',reason:'Synthetic bank record confirms A'}})).rejects.toThrow('RECONCILIATION_INVALID');
  expect(await snapshot(f.vendorId)).toEqual(before);
  await payment.markSettlementPaymentPaid({...input,reconciliation:{confirmExecutedToFrozenDestination:true,amountMinor:f.net,currency:'TRY',reason:'Synthetic executed EFT to frozen A confirmed'}});
  const after=await snapshot(f.vendorId);expect(after.payouts).toHaveLength(1);expect(after.payouts[0].status).toBe('PAID');expect(after.allocations[0].destinationIban).toBe(iban());expect(after.apps).toEqual(before.apps);
  const event=await db.financeEvent.findFirstOrThrow({where:{referenceId:p.batch.id,eventType:'PAYOUT_PAID'}});expect(event.metadataJson).toMatchObject({destinationEvidenceId:p.payment.id,actualEftAmountMinor:f.net,frozenDestinationReconciliation:{actorId,amountMinor:f.net,currency:'TRY',confirmedExecutedToFrozenDestination:true}});
  await expect(payment.markSettlementPaymentPaid({...input,reconciliation:{confirmExecutedToFrozenDestination:true,amountMinor:f.net,currency:'TRY',reason:'Repeated'}})).rejects.toThrow();
 });
 for(const first of ['bank','review']as const)it(`S ${first} first actual Vendor wait freezes one coherent destination and independent Vendor progresses`,async()=>{
  const f=await fixture(),other=await fixture();await bank(f.vendorId);await bank(other.vendorId);const p=await prepare(f),q=await prepare(other);
  let ready!:(pid:number)=>void,release!:()=>void;let used=false;
  const entered=new Promise<number>(r=>ready=r),gate=new Promise<void>(r=>release=r);const original=globalDb.$transaction.bind(globalDb);
  const spy=vi.spyOn(globalDb,'$transaction').mockImplementation(((fn:any,options:any)=>typeof fn!=='function'?original(fn,options):original(async(tx:any)=>fn(new Proxy(tx,{get(t,k){const modelName=first==='bank'?'vendorBillingProfile':'settlementPaymentAllocation';if(k!==modelName)return Reflect.get(t,k);const delegate=t[k];return new Proxy(delegate,{get(d,m){if(m!==(first==='bank'?'upsert':'update'))return Reflect.get(d,m);return async(args:any)=>{const row=await d[m](args);if(!used&&(first==='bank'?args.where?.vendorId===f.vendorId:args.where?.id===p.payment.id)&& (first==='bank'||args.data?.destinationCapturedAt)){used=true;const [{pid}]=await t.$queryRaw`SELECT pg_backend_pid() AS pid`;ready(pid);await gate;}return row;};}});}})),options))as any);
  const holder=first==='bank'?bank(f.vendorId,'2','Synthetic B'):payment.reviewSettlementPayment(p.batch.id,actorId);let peer:Promise<unknown>|undefined;
  try{const pid=await entered;peer=first==='bank'?payment.reviewSettlementPayment(p.batch.id,actorId):bank(f.vendorId,'2','Synthetic B');void peer.catch(()=>undefined);const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');await waitBlocked(db,pid);
    expect((await snapshot(f.vendorId)).payouts[0].status).toBe('DRAFT');await payment.reviewSettlementPayment(q.batch.id,actorId);release();await holder;await peer;
  }finally{release();spy.mockRestore();await Promise.allSettled([holder,...(peer?[peer]:[])]);}
  const x=await snapshot(f.vendorId);expect(x.allocations[0]).toMatchObject({destinationIban:iban(first==='bank'?'2':'1'),destinationBeneficiary:first==='bank'?'Synthetic B':'Synthetic beneficiary'});expect(x.payouts[0].netAmount.toString()).toBe('3000');
 });
 it('capture failure rolls back REVIEW and destination together, retaining exact DRAFT authority',async()=>{
  const f=await fixture();await bank(f.vendorId);const p=await prepare(f);const before=await snapshot(f.vendorId);
  await db.$executeRawUnsafe(`CREATE FUNCTION payment_test_capture_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."id"='${p.batch.id}' AND NEW."status"='REVIEW' THEN RAISE EXCEPTION 'synthetic review failure'; END IF; RETURN NEW; END $$`);await db.$executeRawUnsafe('CREATE TRIGGER payment_test_capture_failure BEFORE UPDATE ON "PayoutBatch" FOR EACH ROW EXECUTE FUNCTION payment_test_capture_failure()');
  try{await expect(payment.reviewSettlementPayment(p.batch.id,actorId)).rejects.toThrow();expect(await snapshot(f.vendorId)).toEqual(before);}finally{await db.$executeRawUnsafe('DROP TRIGGER payment_test_capture_failure ON "PayoutBatch"');await db.$executeRawUnsafe('DROP FUNCTION payment_test_capture_failure()');}
 });
 it('selected target400 and later88 remain separate whole payouts without488 reselection',async()=>{
  const a=await fixture(40000);const p=await prepare(a);const before=await snapshot(a.vendorId);const b=await fixture(8800,0,a.vendorId);const q=await prepare(b);const after=await snapshot(a.vendorId);
  expect(after.payouts.find(b=>b.id===p.batch.id)).toEqual(before.payouts[0]);expect(after.payouts.find(b=>b.id===p.batch.id)!.netAmount.toString()).toBe('400');expect(after.payouts.find(b=>b.id===q.batch.id)!.netAmount.toString()).toBe('88');expect(after.allocations.map(a=>a.settlementApprovalId).sort()).toEqual([a.settlementId,b.settlementId].sort());
 });
 it('partial880 consumes500 then380; subsequent target payment220 consumes no source a second time',async()=>{
  const vendorId=next();await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});const orderId=next();await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:88000,kind:'adjustment',at:new Date('2026-01-02')});
  const a=await fixture(50000,0,vendorId);expect(a.net).toBe(0);const b=await fixture(60000,0,vendorId);expect(b.net).toBe(22000);const before=await snapshot(vendorId);const p=await prepare(b);await bank(vendorId);await payment.reviewSettlementPayment(p.batch.id,actorId);await payment.markSettlementPaymentPaid({payoutBatchId:p.batch.id,actorId,eftAmountMinor:22000,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()});const after=await snapshot(vendorId);expect(after.apps).toEqual(before.apps);expect((after.apps as any[]).reduce((n,a)=>n+a.amountMinor,0)).toBe(88000);expect(after.allocations[0].paymentAmountMinor).toBe(22000);
 });
 it('new historical debt100 is assigned oldest eligible approved400 before300; existing approved amounts remain400 and300',async()=>{
  const vendorId=next();await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});const orderId=next();await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:10000,kind:'debt',at:new Date('2026-01-02')});
  const a=await fixture(40000,0,vendorId,true),b=await fixture(30000,0,vendorId,true);await expect(prepare(b)).rejects.toThrow('OLDER_ELIGIBLE');const p=await prepare(a),q=await prepare(b);expect(Number(p.batch.netAmount)).toBe(300);expect(Number(q.batch.netAmount)).toBe(300);const x=await snapshot(vendorId);expect(x.headers.find(h=>h.id===a.settlementId)!.netPayableMinor).toBe(40000);expect(x.headers.find(h=>h.id===b.settlementId)!.netPayableMinor).toBe(30000);
 });
 it('historical1000 approved remains900 executable and completes its original monetary contract',async()=>{
  const vendorId=next();await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});const orderId=next();await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:10000,kind:'debt',at:new Date('2026-01-02')});
  const old=await fixture(100000,0,vendorId,true);const p=await prepare(old);expect(Number(p.batch.netAmount)).toBe(900);await bank(vendorId);await payment.reviewSettlementPayment(p.batch.id,actorId);await payment.markSettlementPaymentPaid({payoutBatchId:p.batch.id,actorId,eftAmountMinor:90000,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()});const x=await snapshot(vendorId);expect(x.headers.find(h=>h.id===old.settlementId)!.netPayableMinor).toBe(100000);expect(x.allocations[0]).toMatchObject({financialContract:'HISTORICAL',approvedAmountMinor:100000,paymentAmountMinor:90000,status:'COMPLETED'});
 });
  async function ingestOrdinaryRefund(sale:{allocationId:string;saleId:string},vendorId:string){
    const sourceLine=next('canonical-source-line');const localLine=next('local-line');const refundId=next('canonical-refund');const refundLine=next('canonical-refund-line');const allocation=await db.vendorAllocation.findUniqueOrThrow({where:{id:sale.allocationId},include:{order:true}});const order=allocation.order;
    await db.shopifyOrderLineItem.create({data:{id:localLine,shopifyOrderId:order.id,sourceLineItemId:sourceLine,sku:sourceLine,quantity:2,unitPrice:'100.00',originalVendorId:vendorId}});await db.vendorAllocationLineItem.create({data:{vendorAllocationId:sale.allocationId,shopifyLineItemId:localLine,quantity:2,lineAmount:'200.00'}});
    const payload={id:refundId,order_id:order.sourceShopifyOrderId,created_at:new Date().toISOString(),refund_line_items:[{id:refundLine,line_item_id:sourceLine,quantity:1,subtotal:'100.00',line_item:{id:sourceLine,sku:sourceLine,title:'Synthetic canonical line'}}]};
    const {ingestVerifiedShopifyRefund}=await import('../backend/src/modules/shopify/refund-ingestion.service.js');
    const invoke=()=>db.$transaction(transactionClient=>ingestVerifiedShopifyRefund({transactionClient,payload,
      monetaryEvidence:{sourceShopifyRefundId:refundId,classification:'MONETARY_REFUND',monetaryRefundAmount:'100.00',currency:'TRY',reasonCode:'monetary_refund_verified',sanitizedWarnings:[]},canonicalFinancialStatus:null,
      canonicalEvidence:{evidenceSource:'mock',sourceShopifyRefundId:refundId,sourceShopifyOrderId:order.sourceShopifyOrderId,monetaryClassification:'MONETARY_REFUND',refundTotalAmount:'100.00',refundCurrency:'TRY',selectedTransactions:[{transactionGid:'gid://shopify/OrderTransaction/'+refundId,kind:'REFUND',status:'SUCCESS',amount:'100.00',currency:'TRY'}],lines:[{sourceRefundLineItemId:refundLine,sourceLineItemId:sourceLine,sku:sourceLine,quantity:1,quantityProvenance:'OBSERVED_VALID',subtotalAmount:'100.00',subtotalAmountProvenance:'OBSERVED',subtotalCurrency:null}]}}));
    expect(await invoke()).toMatchObject({ok:true,refundAllocationCount:1});return {refundId,invoke};
  }

 it('mixed historical and target payments stay separate and historical executor excludes target-finalized debt',async()=>{
  const vendorId=next();await db.vendor.create({data:{id:vendorId,name:'Synthetic'}});const orderId=next();await db.shopifyOrder.create({data:{id:orderId,sourceShopifyOrderId:orderId,sourceShopifyOrderNumber:orderId}});
  const old=await fixture(100000,0,vendorId,true);await addAcceptedRefundObligation(db,{id:next(),vendorId,orderId,netMinor:10000,kind:'debt',at:new Date('2026-01-02')});const target=await fixture(40000,0,vendorId);expect(target.net).toBe(30000);
  const a=await prepare(old),b=await prepare(target);expect(Number(a.batch.netAmount)).toBe(1000);expect(Number(b.batch.netAmount)).toBe(300);const x=await snapshot(vendorId);expect(x.allocations).toHaveLength(2);for(const allocation of x.allocations){const batch=x.payouts.find(b=>b.id===allocation.payoutBatchId)!;expect(batch.lines.every(l=>x.headers.find(h=>h.id===allocation.settlementApprovalId))).toBe(true);}expect((x.apps as any[]).filter(a=>a.status==='FINALIZED').reduce((n,a)=>n+a.amountMinor,0)).toBe(10000);
 });
 for(const phase of ['DRAFT','REVIEW','PAID']as const)it(`actual ordinary refund at target payment ${phase} preserves frozen176 and replays without duplicate liability`,async()=>{
  const f=await fixture(20000,10);expect(f.net).toBe(17600);await bank(f.vendorId);const p=await prepare(f);if(phase!=='DRAFT')await payment.reviewSettlementPayment(p.batch.id,actorId);
  const pay=()=>payment.markSettlementPaymentPaid({payoutBatchId:p.batch.id,actorId,eftAmountMinor:17600,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()});if(phase==='PAID')await pay();
  const before=await snapshot(f.vendorId);const r=await ingestOrdinaryRefund({allocationId:f.id,saleId:f.id+'-sale'},f.vendorId);const after=await snapshot(f.vendorId);expect(after.headers).toEqual(before.headers);expect(after.payouts).toEqual(before.payouts);expect(after.apps).toEqual(before.apps);
  if(phase!=='PAID'){expect(after.sources).toMatchObject([{originalAmountMinor:8800,remainingAmountMinor:8800}]);if(phase==='DRAFT')await payment.reviewSettlementPayment(p.batch.id,actorId);await pay();}
  const settled=await snapshot(f.vendorId);const debts=await db.vendorBalanceEvent.findMany({where:{vendorId:f.vendorId}});expect(await r.invoke()).toMatchObject({ok:true});expect(await snapshot(f.vendorId)).toEqual(settled);expect(await db.vendorBalanceEvent.findMany({where:{vendorId:f.vendorId}})).toEqual(debts);expect(debts.filter(e=>e.type==='VENDOR_DEBT_CREATED')).toHaveLength(phase==='PAID'?1:0);
  const later=await fixture(10000,0,f.vendorId);expect(later.net).toBe(1200);const final=await snapshot(f.vendorId);const apps=final.apps as any[];expect(apps.filter(a=>a.settlementApprovalId===later.settlementId)).toMatchObject([{amountMinor:8800,status:'FINALIZED'}]);
 });

 it('E-G,T actual authenticated HTTP preserves Admin writes, linked Vendor read-only scope and redacted validation failures',async()=>{
  const {default:Fastify}=await import('../backend/node_modules/fastify/fastify.js');const {default:jwt}=await import('../backend/node_modules/jsonwebtoken/index.js');const {registerVendorBillingProfileRoutes}=await import('../backend/src/modules/vendors/vendor-billing-profile.routes.js');const {registerVendorStatusRoutes}=await import('../backend/src/modules/vendors/vendor-status.routes.js');
  const errors:string[]=[];const logger:any={info:()=>{},warn:()=>{},debug:()=>{},fatal:()=>{},trace:()=>{},error:(...a:any[])=>errors.push(JSON.stringify(a)),child:()=>logger};const app=Fastify({loggerInstance:logger});const secret='synthetic-isolated-payment-test-secret';registerVendorBillingProfileRoutes(app,{JWT_SECRET:secret}as any);registerVendorStatusRoutes(app,{JWT_SECRET:secret}as any);
  const a=await fixture(),b=await fixture();await bank(a.vendorId);await bank(b.vendorId,'2');await db.vendor.update({where:{id:a.vendorId},data:{status:'active'}});const uid=next();await db.user.create({data:{id:uid,email:uid+'@example.test',name:'Synthetic Vendor',role:'VENDOR',status:'active',passwordHash:'synthetic-not-a-login',vendorLinks:{create:{vendorId:a.vendorId}}}});
  const auth=(id:string)=>({authorization:'Bearer '+jwt.sign({sub:id,credentialVersion:0},secret)});const endpoint=`/admin/vendors/${a.vendorId}/billing-profile`;const before=await snapshot(a.vendorId);
  try{
   expect((await app.inject({method:'PUT',url:endpoint,payload:{...legal,iban:iban('9')}})).statusCode).toBe(401);
   const denied=await app.inject({method:'PUT',url:endpoint,headers:auth(uid),payload:{...legal,iban:iban('9')}});expect(denied.statusCode).toBe(403);expect(denied.body).not.toContain(iban());
   const other=await app.inject({method:'GET',url:'/vendor/billing-profile',headers:{...auth(uid),'x-vendor-id':b.vendorId}});expect(other.statusCode).toBe(403);expect(other.body).not.toContain(iban('2'));
   const own=await app.inject({method:'GET',url:'/vendor/billing-profile',headers:{...auth(uid),'x-vendor-id':a.vendorId}});expect(own.statusCode).toBe(200);expect(own.json()).toMatchObject({iban:iban(),bankBeneficiaryName:'Synthetic beneficiary'});
   const bad='AT00'+iban().slice(4);const invalid=await app.inject({method:'PUT',url:endpoint,headers:auth(actorId),payload:{...legal,iban:bad,bankBeneficiaryName:'Synthetic'}});expect(invalid.statusCode).toBe(400);expect(invalid.json()).toEqual({message:'BANK_IBAN_INVALID'});expect(invalid.body).not.toContain(bad);
   const missing=next();await db.vendor.create({data:{id:missing,name:'Synthetic',status:'inactive'}});const activate=await app.inject({method:'PUT',url:`/admin/vendors/${missing}/status`,headers:auth(actorId),payload:{status:'active'}});expect(activate.statusCode).toBe(400);expect(activate.json()).toEqual({message:'BANK_IBAN_REQUIRED'});expect((await db.vendor.findUniqueOrThrow({where:{id:missing}})).status).toBe('inactive');expect(await snapshot(a.vendorId)).toEqual(before);
   const bankBefore=await db.vendorBillingProfile.findUniqueOrThrow({where:{vendorId:a.vendorId}});
   await db.$executeRawUnsafe(`CREATE FUNCTION payment_http_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."vendorId"='${a.vendorId}' THEN RAISE EXCEPTION 'synthetic-sensitive-${iban('9')}'; END IF; RETURN NEW; END $$`);await db.$executeRawUnsafe('CREATE TRIGGER payment_http_audit_failure BEFORE INSERT ON "VendorProfileAuditLog" FOR EACH ROW EXECUTE FUNCTION payment_http_audit_failure()');
   try{const failed=await app.inject({method:'PUT',url:endpoint,headers:auth(actorId),payload:{...legal,iban:iban('9'),bankBeneficiaryName:'Synthetic changed'}});expect(failed.statusCode).toBe(400);expect(failed.json()).toEqual({message:'Vendor billing profile could not be saved.'});expect(failed.body+errors.join('')).not.toContain(iban('9'));expect(errors.join('')).not.toContain(iban());expect(await db.vendorBillingProfile.findUniqueOrThrow({where:{vendorId:a.vendorId}})).toEqual(bankBefore);}finally{await db.$executeRawUnsafe('DROP TRIGGER payment_http_audit_failure ON "VendorProfileAuditLog"');await db.$executeRawUnsafe('DROP FUNCTION payment_http_audit_failure()');}
  }finally{await app.close();}
 });
 it('database snapshot and ownership guards reject partial capture, foreign ownership and immutable destination edits',async()=>{
  const f=await fixture(),other=await fixture();await bank(f.vendorId);const p=await prepare(f);const before=await snapshot(f.vendorId);
  await expect(db.settlementPaymentAllocation.update({where:{id:p.payment.id},data:{destinationVersion:1}})).rejects.toThrow();
  await expect(db.settlementPaymentAllocation.create({data:{id:next(),payoutBatchId:(await prepare(other)).batch.id,settlementApprovalId:f.settlementId,vendorId:f.vendorId,currency:'TRY',financialContract:'SETTLEMENT_SOURCES_V1',approvedAmountMinor:f.net,paymentAmountMinor:f.net,status:'ACTIVE',membershipJson:{}}})).rejects.toThrow();
  expect(await snapshot(f.vendorId)).toEqual(before);await payment.reviewSettlementPayment(p.batch.id,actorId);await expect(db.settlementPaymentAllocation.update({where:{id:p.payment.id},data:{destinationIban:iban('2')}})).rejects.toThrow();const {getPayoutBatch}=await import('../backend/src/modules/finance/finance.service.js');expect((await getPayoutBatch(p.batch.id))?.compatiblePayment).toMatchObject({settlementId:f.settlementId,amountMinor:f.net,destination:{iban:iban(),capturedBy:actorId}});await snapshot(f.vendorId);
 });

 it('concurrent legacy and compatible Mark Paid coordinate the same reference without rewriting old contracts',async()=>{
  const target=await fixture(),old=await fixture(10000,0,undefined,true);await bank(target.vendorId);const p=await prepare(target);await payment.reviewSettlementPayment(p.batch.id,actorId);const finance=await import('../backend/src/modules/finance/finance.service.js');const legacy=await finance.preparePayoutBatch({vendorId:old.vendorId},actorId);await finance.markPayoutBatchReview(legacy.id);
  const reference=next();let count=0,pid=0;let ready!:()=>void,release!:()=>void,wrote!:()=>void,commit!:()=>void;const both=new Promise<void>(r=>ready=r),go=new Promise<void>(r=>release=r),completed=new Promise<void>(r=>wrote=r),commitGate=new Promise<void>(r=>commit=r);const original=globalDb.$transaction.bind(globalDb);
  const spy=vi.spyOn(globalDb,'$transaction').mockImplementation(((fn:any,options:any)=>typeof fn!=='function'?original(fn,options):original(async(tx:any)=>{const proxy=new Proxy(tx,{get(t,k){if(k!=='$executeRaw')return Reflect.get(t,k);return async(...args:any[])=>{if(args[0]?.values?.includes(reference)){if(++count===2)ready();await go;}return t.$executeRaw(...args);};}});const result=await fn(proxy);if(['PAID','paid'].includes(result?.status)){[{pid}]=await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;wrote();await commitGate;}return result;},options))as any);
  const evidence={paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:reference};const pending=Promise.allSettled([payment.markSettlementPaymentPaid({...evidence,payoutBatchId:p.batch.id,actorId,eftAmountMinor:target.net}),finance.markPayoutBatchPaid(legacy.id,evidence,actorId)]);let result:Awaited<typeof pending>;
  try{await both;release();await completed;const {waitBlocked}=await import('../tests/support/combined-writer-safety.js');await waitBlocked(db,pid);commit();result=await pending;}finally{release();commit();spy.mockRestore();await pending;}
  expect(result!.filter(r=>r.status==='fulfilled')).toHaveLength(1);const a=await snapshot(target.vendorId),b=await snapshot(old.vendorId);expect([...a.payouts,...b.payouts].filter(p=>p.status==='PAID')).toHaveLength(1);expect(await db.settlementPaymentAllocation.count({where:{payoutBatchId:legacy.id}})).toBe(0);
 });

 for(const stage of ['prepare','review','paid']as const)it(`applicable approved Return hold blocks compatible ${stage} without changing frozen money`,async()=>{
  const f=await fixture();await bank(f.vendorId);const p=stage==='prepare'?null:await prepare(f);if(stage==='paid')await payment.reviewSettlementPayment(p!.batch.id,actorId);
  // Persist the established approved-open-Return contract. Publisher concurrency
  // remains covered by the retained actual ingestion tests; this proves the new consumer.
  await db.returnRecord.create({data:{vendorAllocationId:f.id,ownerVendorId:f.vendorId,sourceShopifyOrderId:f.id,sourceShopifyOrderNumber:f.id,status:'approved',returnLifecycleStatus:'approved'}});
  const before=await snapshot(f.vendorId);const action=stage==='prepare'?prepare(f):stage==='review'?payment.reviewSettlementPayment(p!.batch.id,actorId):payment.markSettlementPaymentPaid({payoutBatchId:p!.batch.id,actorId,eftAmountMinor:f.net,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()});await expect(action).rejects.toThrow('FINANCIAL_HOLD');expect(await snapshot(f.vendorId)).toEqual(before);
 });
 it('actual integrity publisher after REVIEW blocks new compatible payment completion',async()=>{
  const f=await fixture();await bank(f.vendorId);const p=await prepare(f);await payment.reviewSettlementPayment(p.batch.id,actorId);const {createOrUpdateAlert}=await import('../backend/src/modules/finance/finance-integrity-alert.service.js');await createOrUpdateAlert({dedupeKey:next(),vendorAllocationId:f.id,severity:'critical',category:'multiple_active_sale_ledgers',reason:'Synthetic current eligibility restriction'});const before=await snapshot(f.vendorId);await expect(payment.markSettlementPaymentPaid({payoutBatchId:p.batch.id,actorId,eftAmountMinor:f.net,paidAt:new Date().toISOString(),eftDeclaredAt:new Date(Date.now()-1000).toISOString(),paymentReference:next()})).rejects.toThrow();expect(await snapshot(f.vendorId)).toEqual(before);
 });
 async function seedOrderEvidence(proof:typeof import('../backend/src/modules/finance/historical-refund-evidence.js').historicalRefundProof){
    await db.webhookEvent.create({data:{id:proof.orderWebhook,sourceShopDomain:'synthetic.invalid',topic:'orders/create',
      status:'PROCESSED',shopifyOrderId:proof.order,payloadHash:proof.orderDigest,rawPayload:orderEnvelope(evidenceFixture.key)}});
 }
 it('01C verified historical Adjustment protects the original reservation, cutoff, competing sources and exact payment',async()=>{
  for(const scenario of ['positive','partial','exact','adjustment','debt','tie','explicit-try']){
    evidenceFixture.key=scenario;
    const {historicalRefundProof:proof}=await import('../backend/src/modules/finance/historical-refund-evidence.js');
    const {runAutomaticSettlementApprovalWorker}=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
    const {readAvailableMonetarySources,monetarySourceIdentity}=await import('../backend/src/modules/finance/settlement-monetary-application.service.js');
    const {getFinancialSourceHistory}=await import('../backend/src/modules/finance/finance-read-model.service.js');
    const v=proof.vendor;
    const at=new Date(proof.createdAt);
    await db.vendor.create({data:{id:v,name:'Synthetic'}});
    await db.shopifyOrder.create({data:{id:proof.order,sourceShopifyOrderId:proof.externalOrder,sourceShopifyOrderNumber:'synthetic',currency:scenario==='explicit-try'?'TRY':null}});
    if(scenario!=='explicit-try')await seedOrderEvidence(proof);
    await db.vendorAllocation.create({data:{id:proof.allocation,sourceShopifyOrderId:proof.order,sourceShopifyOrderNumber:'synthetic',originalVendorId:v,assignedVendorId:v}});
    await db.financeLedgerEntry.create({data:{id:proof.sale,vendorAllocationId:proof.allocation,vendorId:v,entryType:'sale',amount:3399,commissionPercentSnapshot:10,commissionVatPercentSnapshot:18,payoutStatus:'PENDING',settlementStatus:'ACCRUING'}});
    await db.settlementApproval.create({data:{id:proof.approval,vendorId:v,status:'APPROVED',approvedAt:new Date('2025-01-01'),grossSalesMinor:339900,refundTotalMinor:0,commissionMinor:33990,commissionVatMinor:6118,netPayableMinor:299792,sourceSnapshotJson:{synthetic:true},lines:{create:{id:proof.line,financeLedgerEntryId:proof.sale,lineType:'SALE',amountMinor:339900,commissionMinor:33990,commissionVatMinor:6118,payableImpactMinor:299792,sourceSnapshotJson:{}}}}});
    await db.refundRecord.create({data:{id:proof.refund,vendorAllocationId:proof.allocation,sourceShopifyOrderId:proof.externalOrder,sourceShopifyOrderNumber:'synthetic',sourceShopifyRefundId:proof.externalRefund,amount:3399,status:'processed'}});
    await db.financeLedgerEntry.create({data:{id:proof.ledger,vendorAllocationId:proof.allocation,vendorId:v,entryType:'refund',amount:3399,payoutStatus:'HOLD',settlementStatus:'PENDING'}});
    await db.shopifyOrderLineItem.create({data:{id:next(),shopifyOrderId:proof.order,sourceLineItemId:proof.externalLine}});
    const item=await db.shopifyOrderLineItem.findFirstOrThrow({where:{shopifyOrderId:proof.order}});
    await db.shopifyRefund.create({data:{id:proof.sync,shopifyOrderId:proof.order,sourceShopifyOrderId:proof.externalOrder,sourceShopifyOrderNumber:'synthetic',sourceShopifyRefundId:proof.externalRefund,lineItems:{create:{id:proof.syncLine,refundRecordId:proof.refund,shopifyOrderLineItemId:item.id,sourceLineItemId:item.sourceLineItemId,sourceRefundLineItemId:proof.externalRefundLine,quantity:1,subtotal:3399}}}});
    await db.webhookEvent.create({data:{id:proof.webhook,sourceShopDomain:'synthetic.invalid',topic:'refunds/create',status:'PROCESSED',shopifyOrderId:proof.order,payloadHash:proof.digest,rawPayload:syntheticEnvelope}});
    await db.settlementRefundAdjustment.create({data:{id:proof.adjustment,createdAt:at,createdBy:actorId,refundRecordId:proof.refund,refundFinanceLedgerEntryId:proof.ledger,vendorId:v,originalOrderId:proof.order,originalSettlementApprovalId:proof.approval,originalSettlementApprovalLineId:proof.line,amountMinor:299792,originalAmountMinor:299792,remainingAmountMinor:37392,appliedAmountMinor:262400,status:'PARTIALLY_APPLIED',reason:'Synthetic approved origin'}});
    await db.settlementApproval.create({data:{id:proof.draft,vendorId:v,status:'DRAFT',grossSalesMinor:262400,refundTotalMinor:262400,commissionMinor:0,commissionVatMinor:0,netPayableMinor:0,sourceSnapshotJson:{synthetic:true},lines:{create:{id:proof.draftLine,financeLedgerEntryId:proof.ledger,lineType:'REFUND_ADJUSTMENT',amountMinor:262400,commissionMinor:0,commissionVatMinor:0,payableImpactMinor:-262400,sourceSnapshotJson:{}}}}});
    await db.settlementRefundAdjustmentApplication.create({data:{id:proof.application,settlementApprovalId:proof.draft,settlementApprovalLineId:proof.draftLine,settlementRefundAdjustmentId:proof.adjustment,amountMinor:262400}});
    await db.settlementApprovalLine.update({where:{id:proof.draftLine},data:{settlementRefundAdjustmentApplicationId:proof.application}});
    const ref={type:'REFUND_ADJUSTMENT' as const,id:proof.adjustment};
    const source=(cutoff:Date)=>db.$transaction(tx=>readAvailableMonetarySources(tx,v,cutoff));
    expect(await source(new Date(at.getTime()-1))).toEqual([]);
    expect(await source(at)).toMatchObject([{id:proof.adjustment,available:37392,at}]);
    for(const audience of ['ADMIN','VENDOR'] as const){
     const detail=await getFinancialSourceHistory({audience,vendorId:v},ref);
     expect(detail?.origin).toMatchObject({verification:'VERIFIED',localOrderId:proof.order,refundRecordId:proof.refund});
     expect(detail?.amounts).toMatchObject({legacySettlementProvisionalMinor:'262400',legacySettlementFinalizedMinor:'0',availableMinor:'37392'});
    }
    const rejected=()=>expect(settlement.previewMonetaryDraft(v)).rejects.toThrow('SETTLEMENT_MONETARY_HISTORICAL_AUTHORITY_UNRESOLVED');
    if(scenario==='positive'){
      await db.webhookEvent.delete({where:{id:proof.orderWebhook}});
      await rejected();
      await seedOrderEvidence(proof);
      await db.shopifyOrder.update({where:{id:proof.order},data:{currency:'USD'}});
      await rejected();
      await db.shopifyOrder.update({where:{id:proof.order},data:{currency:null}});
      await db.webhookEvent.update({where:{id:proof.orderWebhook},data:{status:'RECEIVED'}});
      await rejected();
      await db.webhookEvent.update({where:{id:proof.orderWebhook},data:{status:'PROCESSED'}});
      await db.webhookEvent.update({where:{id:proof.orderWebhook},data:{rawPayload:'different'}});
      await rejected();
      const conflict=orderEnvelope(evidenceFixture.key).replace('"currency_code":"TRY"','"currency_code":"USD"');
      await db.webhookEvent.update({where:{id:proof.orderWebhook},data:{rawPayload:conflict,payloadHash:createHash('sha256').update(conflict).digest('hex')}});
      await rejected();
      await db.webhookEvent.update({where:{id:proof.orderWebhook},data:{rawPayload:orderEnvelope(evidenceFixture.key),payloadHash:proof.orderDigest}});
    }
    await db.webhookEvent.update({where:{id:proof.webhook},data:{rawPayload:'different'}});
    await rejected();
    await db.webhookEvent.update({where:{id:proof.webhook},data:{rawPayload:syntheticEnvelope}});
    await db.settlementRefundAdjustment.update({where:{id:proof.adjustment},data:{createdAt:new Date(at.getTime()+1)}});
    await rejected();
    await db.settlementRefundAdjustment.update({where:{id:proof.adjustment},data:{createdAt:at}});
    await db.vendorAllocation.update({where:{id:proof.allocation},data:{assignedVendorId:(await fixture()).vendorId}});
    await rejected();
    await db.vendorAllocation.update({where:{id:proof.allocation},data:{assignedVendorId:v}});
    expect((await settlement.previewMonetaryDraft(v)).monetaryEstimate).toMatchObject({baseNetMinor:0,applications:[]});
    await expect(settlement.createAdminManualDraftApproval({vendorId:v})).rejects.toThrow(/Adjustment-only/);
    await db.financeLedgerEntry.update({where:{id:proof.sale},data:{settlementHoldReason:'Synthetic hold'}});
    await rejected();
    await db.financeLedgerEntry.update({where:{id:proof.sale},data:{settlementHoldReason:null}});
    const earnings=async(amountMinor:number)=>createEligibleTargetCapacity(db,{id:next(),vendorId:v,orderId:proof.order,amountMinor});
    if(scenario!=='positive'&&scenario!=='explicit-try'){
      const mixed=['adjustment','debt','tie'].includes(scenario);
      const capacity=mixed?40000:scenario==='partial'?20000:37392;
      const type=scenario==='debt'?'VENDOR_DEBT':'REFUND_ADJUSTMENT';
      const second=mixed?await addAcceptedRefundObligation(db,{id:next(),vendorId:v,orderId:proof.order,netMinor:10000,
        kind:scenario==='debt'?'debt':'adjustment',at:new Date(at.getTime()+(scenario==='tie'?0:scenario==='debt'?-1:1))}):null;
      const first=scenario==='tie'?monetarySourceIdentity('REFUND_ADJUSTMENT',proof.adjustment).order<monetarySourceIdentity(type,second!.sourceId).order:scenario!=='debt';
      const consumed=mixed?(first?37392:30000):capacity;
      const expected=mixed?(first?[37392,2608]:[10000,30000]):[capacity];
      await earnings(capacity);
      const preview=(await settlement.previewMonetaryDraft(v)).monetaryEstimate;
      expect(preview.applications.map(a=>a.amountMinor)).toEqual(expected);
      const draft=await settlement.createAdminManualDraftApproval({vendorId:v});
      expect(draft.netPayableMinor).toBe(0);
      const before=await snapshot(v);
      expect(before.apps).toHaveLength(expected.length);
      expect(before.apps).toEqual(expect.arrayContaining([expect.objectContaining({status:'PROVISIONAL',amountMinor:consumed,sourceKey:JSON.stringify(['REFUND_ADJUSTMENT',proof.adjustment])})]));
      await runAutomaticSettlementApprovalWorker({vendorId:v});
      const result=await payment.prepareSettlementPayment({vendorId:v,settlementId:draft.id,actorId});
      expect(result.kind).toBe('FINANCIAL_CLOSURE_NO_EFT');
      const after=await snapshot(v);
      expect(after.payouts).toEqual(before.payouts);
      expect(after.apps).toEqual(expect.arrayContaining([expect.objectContaining({status:'FINALIZED',amountMinor:consumed,sourceKey:JSON.stringify(['REFUND_ADJUSTMENT',proof.adjustment])})]));
      const detail=await getFinancialSourceHistory({audience:'ADMIN',vendorId:v},ref);
      expect(detail?.amounts).toMatchObject({availableMinor:String(37392-consumed),legacySettlementProvisionalMinor:'262400',targetFinalizedMinor:String(consumed)});
      expect(after.headers.find(h=>h.id===draft.id)).toMatchObject({status:'APPROVED',netPayableMinor:0});
      if(process.env.PAYMENT_EVIDENCE)appendFileSync(process.env.PAYMENT_EVIDENCE,JSON.stringify({
        scenario,earningsMinor:capacity,finalizedMinor:consumed,remainingMinor:detail?.amounts.availableMinor,
        reservationMinor:detail?.amounts.legacySettlementProvisionalMinor,closure:result.kind,payouts:after.payouts.length,
      })+'\n');
      expect(await db.settlementRefundAdjustmentApplication.findMany({where:{settlementRefundAdjustmentId:proof.adjustment}})).toMatchObject([{id:proof.application,status:'ACTIVE',amountMinor:262400}]);
      expect(await db.refundEvidenceSnapshot.count({where:{refundFinanceLedgerEntryId:proof.ledger}})).toBe(0);
      await earnings(100000);
      const nextPreview=(await settlement.previewMonetaryDraft(v)).monetaryEstimate;
      expect(nextPreview.netPayableMinor).toBe(100000-(37392+(mixed?10000:0)-capacity));
      continue;
    }
    await earnings(100000);
    const high=await settlement.createAdminManualDraftApproval({vendorId:v});
    expect(high.netPayableMinor).toBe(62608);
    expect((await snapshot(v)).apps).toMatchObject([{status:'PROVISIONAL',amountMinor:37392}]);
    await settlement.cancelSettlementApproval(high.id,actorId);
    expect((await source(at))[0].available).toBe(37392);
    const again=await settlement.createAdminManualDraftApproval({vendorId:v});
    await runAutomaticSettlementApprovalWorker({vendorId:v});
    expect((await snapshot(v)).apps).toEqual(expect.arrayContaining([expect.objectContaining({status:'FINALIZED',amountMinor:37392})]));
    expect((await prepare({vendorId:v,settlementId:again.id})).kind).toBe('PAYOUT');
    await expect(prepare({vendorId:v,settlementId:again.id})).rejects.toThrow();
    const state=await snapshot(v);
    expect(state.payouts).toHaveLength(1);
    expect(state.payouts[0].netAmount.toString()).toBe('626.08');
    expect(state.headers.find(h=>h.id===again.id)).toMatchObject({status:'APPROVED',netPayableMinor:62608});
    expect(await source(at)).toEqual([]);
    if(process.env.PAYMENT_EVIDENCE)appendFileSync(process.env.PAYMENT_EVIDENCE,JSON.stringify({
      scenario,earningsMinor:100000,finalizedMinor:37392,remainingMinor:0,reservationMinor:262400,
      approvedMinor:state.headers.find(h=>h.id===again.id)?.netPayableMinor,prepared:state.payouts[0].netAmount,
    })+'\n');
    expect(state.sources).toMatchObject([{originalAmountMinor:299792,appliedAmountMinor:262400,remainingAmountMinor:37392}]);
    expect(await db.settlementRefundAdjustmentApplication.findMany({where:{settlementRefundAdjustmentId:proof.adjustment}})).toMatchObject([{id:proof.application,status:'ACTIVE',amountMinor:262400}]);
    expect(await db.refundEvidenceSnapshot.count({where:{historicalEconomicVendorId:v}})).toBe(0);
    expect(await db.vendorBalanceEvent.count({where:{vendorId:v}})).toBe(0);
    expect(await db.settlementApproval.findUniqueOrThrow({where:{id:proof.draft}})).toMatchObject({status:'DRAFT'});
  }
 });
 it('01C test Order 1001 retires both pairs atomically, preserves 43 memberships and prevents replay',async()=>{
   const {seedOrder1001}=await import('../tests/support/order-1001-fixture.js');
   const {pairs,settlementTotals,payoutTotals}=await import('../backend/src/modules/finance/order-1001-scope.js');
   const {inspectOrder1001,retireOrder1001}=await import('../backend/src/modules/finance/order-1001-correction.js');
   const {classifySaleLedgerRepairReadiness}=await import('../backend/src/modules/reconciliation/reconciliation-transfer-policy.service.js');
   const {getFinanceEventBackfillPlan}=await import('../backend/src/modules/finance/finance-event-backfill-planner.service.js');
   const {upsertSaleLedgerForAllocation}=await import('../backend/src/modules/finance/sale-ledger.service.js');
   const {ingestShopifyRefundWebhook}=await import('../backend/src/modules/shopify/refund-ingestion.service.js');
   const {backfillExactRefundAdjustment}=await import('../backend/src/modules/finance/settlement-refund-adjustment-eligibility-diagnostics.service.js');
   const {getFinancialSourceHistory,getFinancePosition}=await import('../backend/src/modules/finance/finance-read-model.service.js');
   const {runAutomaticSettlementApprovalWorker}=await import('../backend/src/modules/finance/settlement-auto-approval-worker.service.js');
   evidenceFixture.key='order-1001';
   const {historicalRefundProof:proof}=await import('../backend/src/modules/finance/historical-refund-evidence.js');
   await seedOrder1001(db,actorId,proof,syntheticEnvelope);
   await seedOrderEvidence(proof);
   const initial=await inspectOrder1001(db);
   expect(initial.stateHash).toMatch(/^[a-f0-9]{64}$/);
   const testRefunds=await db.refundRecord.findMany({where:{id:{in:pairs.map(p=>p.refundRecord)}},orderBy:{id:'asc'}});
   expect(testRefunds.map(r=>r.status)).toEqual(['pending','processed']);
   const auth={actorId,expectedStateHash:initial.stateHash,noEft:initial.payoutIds.map(payoutId=>({
     payoutId,confirmed:true as const,reviewerId:'independent-synthetic-reviewer',evidenceReference:'synthetic-'+payoutId,
   }))};
   const execute=()=>retireOrder1001(db,auth);
   const lines=async()=>[
     ...await db.settlementApprovalLine.findMany({where:{settlementApprovalId:{in:settlementTotals.map(x=>x[0])}},orderBy:{id:'asc'}}),
     ...await db.payoutBatchLine.findMany({where:{payoutBatchId:{in:payoutTotals.map(x=>x[0])}},orderBy:{id:'asc'}}),
   ];
   const unaffected=(await lines()).filter(x=>!pairs.some(p=>x.financeLedgerEntryId===p.sale||x.financeLedgerEntryId===p.refund));
   expect(unaffected).toHaveLength(43);
   const related=await db.settlementRefundAdjustment.findUniqueOrThrow({where:{id:'cmql9ifbu0009bd3nzwqti3z3'},include:{applications:true}});
   expect(related.applications.map(x=>x.amountMinor).sort()).toEqual([302738,67530]);
   await expect(retireOrder1001(db,{...auth,noEft:[]})).rejects.toThrow('no-EFT');
   await expect(retireOrder1001(db,{...auth,noEft:[auth.noEft[0]]})).rejects.toThrow('no-EFT');
   await expect(retireOrder1001(db,{...auth,noEft:auth.noEft.map(e=>({...e,reviewerId:actorId}))})).rejects.toThrow('no-EFT');
   const unexpectedWebhook=next();
   await db.webhookEvent.create({data:{id:unexpectedWebhook,sourceShopDomain:'synthetic.invalid',topic:'refunds/create',
     shopifyOrderId:'shopify-order-internal-1001',status:'RECEIVED'}});
   await expect(inspectOrder1001(db)).rejects.toThrow('unexpected authority');
   await db.webhookEvent.delete({where:{id:unexpectedWebhook}});
   await db.refundRecord.update({where:{id:'refund-sporjinal-1001'},data:{status:'processed'}});
   await expect(inspectOrder1001(db)).rejects.toThrow('allocation');
   await db.refundRecord.update({where:{id:'refund-sporjinal-1001'},data:{status:'pending'}});
   await db.refundRecord.update({where:{id:'refund-yalispor-1001'},data:{status:'pending'}});
   await expect(inspectOrder1001(db)).rejects.toThrow('allocation');
   await db.refundRecord.update({where:{id:'refund-yalispor-1001'},data:{status:'processed'}});
   await expect(execute()).rejects.toThrow('stale preflight');
   await expect(retireOrder1001(db,{...auth,actorId:'unverified'})).rejects.toThrow('actor');
   await expect(retireOrder1001(db,{...auth,expectedStateHash:'incorrect'})).rejects.toThrow('stale preflight');
   await db.payoutBatch.update({where:{id:pairs[0].payout},data:{paymentReference:'unexpected'}});
   await expect(execute()).rejects.toThrow('ORDER_1001_STATE_MISMATCH');
   await db.payoutBatch.update({where:{id:pairs[0].payout},data:{paymentReference:null}});
   await db.settlementApprovalLine.update({where:{id:pairs[0].saleLine},data:{payableImpactMinor:10801}});
   await expect(execute()).rejects.toThrow('membership');
   await db.settlementApprovalLine.update({where:{id:pairs[0].saleLine},data:{payableImpactMinor:10800}});
   auth.expectedStateHash=(await inspectOrder1001(db)).stateHash;
   await db.$executeRawUnsafe(`CREATE FUNCTION order_1001_abort() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."vendorId"='sporjinal' AND NEW."voidedAt" IS NOT NULL THEN RAISE EXCEPTION 'synthetic rollback'; END IF; RETURN NEW; END $$`);
   await db.$executeRawUnsafe('CREATE TRIGGER order_1001_abort BEFORE UPDATE ON "FinanceLedgerEntry" FOR EACH ROW EXECUTE FUNCTION order_1001_abort()');
   try{
     await expect(execute()).rejects.toThrow('synthetic rollback');
     expect((await inspectOrder1001(db)).stateHash).toBe(auth.expectedStateHash);
   }finally{
     await db.$executeRawUnsafe('DROP TRIGGER order_1001_abort ON "FinanceLedgerEntry"');
     await db.$executeRawUnsafe('DROP FUNCTION order_1001_abort()');
   }
   const attempts=await Promise.allSettled([execute(),execute()]);
   expect(attempts.filter(x=>x.status==='fulfilled'&&x.value.outcome==='APPLIED')).toHaveLength(1);
   const after=await inspectOrder1001(db);
   expect(after).toMatchObject({applied:true,unaffectedHash:initial.unaffectedHash});
   expect(await execute()).toEqual({outcome:'ALREADY_APPLIED',stateHash:after.stateHash});
   expect(await lines()).toEqual(unaffected);
   expect(await db.refundRecord.findMany({where:{id:{in:pairs.map(p=>p.refundRecord)}},orderBy:{id:'asc'}}))
     .toEqual(testRefunds.map(r=>({...r,updatedAt:expect.any(Date)})));
   expect(await db.outboundShopifyRefundAttempt.count({where:{vendorAllocationId:{in:pairs.map(p=>p.allocation)}}})).toBe(0);
   const audit=await db.settlementRefundAdjustmentEvent.findMany({where:{eventType:'ADJUSTMENT_CANCELLED',settlementRefundAdjustmentId:{in:pairs.map(p=>p.adjustment)}}});
   for(const event of audit){
     const pair=pairs.find(p=>p.adjustment===event.settlementRefundAdjustmentId)!;
     expect(event.metadataJson).toMatchObject({originalRefund:{id:pair.refundRecord,status:pair.vendor==='sporjinal'?'pending':'processed'}});
   }
   expect(await db.shopifyOrder.findUniqueOrThrow({where:{id:proof.order}})).toMatchObject({currency:null});
   if(process.env.PAYMENT_EVIDENCE)appendFileSync(process.env.PAYMENT_EVIDENCE,JSON.stringify({
     scenario:'order-1001',initial,after,unrelated:unaffected.length,
     headers:await db.settlementApproval.findMany({where:{id:{in:settlementTotals.map(x=>x[0])}},select:{id:true,netPayableMinor:true}}),
     payouts:await db.payoutBatch.findMany({where:{id:{in:payoutTotals.map(x=>x[0])}},select:{id:true,netAmount:true}}),
   })+'\n');
   expect(await db.settlementRefundAdjustment.findUniqueOrThrow({where:{id:related.id},include:{applications:true}})).toEqual(related);
   expect(await db.settlementRefundAdjustmentEvent.count({where:{eventType:'ADJUSTMENT_CANCELLED',settlementRefundAdjustmentId:{in:pairs.map(p=>p.adjustment)}}})).toBe(2);
   const plan=await getFinanceEventBackfillPlan();
   expect(plan.samples.voidedLedgerDiagnostics.map(x=>x.financeLedgerEntryId)).toEqual(expect.arrayContaining(pairs.flatMap(p=>[p.sale,p.refund])));
   for(const p of pairs){
     const financeEntries=await db.financeLedgerEntry.findMany({where:{vendorAllocationId:p.allocation}});
     expect(classifySaleLedgerRepairReadiness({financeEntries}).status).toBe('voided_sale_ledger_ignored');
     const key=p.vendor==='yalispor'?'a':'b';
     await expect(db.$transaction(tx=>upsertSaleLedgerForAllocation(tx,p.allocation))).rejects.toThrow('ORDER_1001_FINANCIAL_AUTHORITY_RETIRED');
     const replay=await db.$transaction(tx=>ingestShopifyRefundWebhook({transactionClient:tx,payload:{
       id:p.externalRefund,order_id:'1001',refund_line_items:[{id:'synthetic-'+key,line_item_id:'1001-li-'+key,
         quantity:1,subtotal:p.gross/100,line_item:{id:'1001-li-'+key,sku:'synthetic-'+key,quantity:1}}],
     }}));
     expect(replay.ok).toBe(false);
     expect((await backfillExactRefundAdjustment({vendorId:p.vendor,refundFinanceLedgerEntryId:p.refund,createdBy:actorId})).summary.created).toBe(0);
     expect(await db.financeLedgerEntry.count({where:{vendorAllocationId:p.allocation,voidedAt:null}})).toBe(0);
     expect(await db.financeLedgerEntry.count({where:{vendorAllocationId:p.allocation}})).toBe(2);
     expect(await db.settlementRefundAdjustment.count({where:{refundRecordId:p.refundRecord}})).toBe(1);
     for(const audience of ['ADMIN','VENDOR'] as const){
       const ref={type:'REFUND_ADJUSTMENT' as const,id:p.adjustment};
       expect(await getFinancialSourceHistory({audience,vendorId:p.vendor},ref)).toMatchObject({lifecycle:'CANCELLED',outstandingMinor:'0',amounts:{availableMinor:'0'}});
       expect(await getFinancialSourceHistory({audience,vendorId:'independent-order-test'},ref)).toBeNull();
       const position=await getFinancePosition({audience,vendorId:p.vendor});
       expect(position.pipeline.some(x=>x.ledgerId===p.sale||x.ledgerId===p.refund)).toBe(false);
       expect(position.sources.some(x=>x.reference.id===p.adjustment)).toBe(false);
     }
   }
   const genuineId='genuine-same-display-number';
   await db.shopifyOrder.create({data:{id:genuineId,sourceShopifyOrderId:genuineId,sourceShopifyOrderNumber:'#1001',currency:'TRY'}});
   await db.vendorAllocation.create({data:{id:genuineId,sourceShopifyOrderId:genuineId,sourceShopifyOrderNumber:'#1001',originalVendorId:'independent-order-test',assignedVendorId:'independent-order-test'}});
   const line=await db.shopifyOrderLineItem.create({data:{shopifyOrderId:genuineId,sourceLineItemId:genuineId}});
   await db.vendorAllocationLineItem.create({data:{vendorAllocationId:genuineId,shopifyLineItemId:line.id,quantity:1,lineAmount:100}});
   const sale=await db.$transaction(tx=>upsertSaleLedgerForAllocation(tx,genuineId));
   expect(sale.voidedAt).toBeNull();
   expect(sale.amount.toString()).toBe('100');
   for(const vendorId of ['sporjinal','yalispor','independent-order-test']){
     const draft=await settlement.createAdminManualDraftApproval({vendorId});
     const expected=vendorId==='sporjinal'?62608:100000;
     expect(draft.netPayableMinor).toBe(expected);
     await runAutomaticSettlementApprovalWorker({vendorId});
     const prepared=await prepare({vendorId,settlementId:draft.id});
     expect(Number(prepared.batch.netAmount)).toBe(expected/100);
     await expect(prepare({vendorId,settlementId:draft.id})).rejects.toThrow();
   }
   expect(await db.settlementMonetaryApplication.count({where:{refundAdjustmentId:{in:pairs.map(p=>p.adjustment)}}})).toBe(0);
   expect(await db.payoutBatchLine.count({where:{financeLedgerEntryId:{in:pairs.map(p=>p.sale)}}})).toBe(0);
   expect(await db.settlementRefundAdjustmentApplication.findUniqueOrThrow({where:{id:proof.application}})).toMatchObject({status:'ACTIVE',amountMinor:262400});
   expect(await db.settlementMonetaryApplication.findMany({where:{refundAdjustmentId:proof.adjustment}})).toMatchObject([{status:'FINALIZED',amountMinor:37392}]);
   expect(await inspectOrder1001(db)).toEqual(after);
 });

});
