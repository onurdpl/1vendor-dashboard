import {appendFileSync} from 'node:fs';
import {afterAll,describe,expect,it} from 'vitest';
import {PrismaClient} from '../backend/node_modules/@prisma/client/index.js';
import {PrismaPg} from '../backend/node_modules/@prisma/adapter-pg/dist/index.mjs';
const url=process.env.TEST_DATABASE_URL;
const suite=url?describe:describe.skip;
suite('01B3.4 migrated historical source compatibility',()=>{
 let db:PrismaClient;
 afterAll(async()=>{await db?.$disconnect();const {prisma}=await import('../backend/src/db/prisma.js');await prisma.$disconnect();});
 async function independent(label:string){
  const reader=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  try{const rows=await reader.$transaction(async tx=>{
   await tx.$executeRaw`SET TRANSACTION READ ONLY`;
   const names=await tx.$queryRaw<Array<{tablename:string}>>`SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'_prisma_migrations' ORDER BY tablename`;
   const data:Record<string,unknown[]>={};for(const {tablename}of names){const [row]=await tx.$queryRawUnsafe<Array<{rows:unknown[]}>>(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS rows FROM "${tablename.replaceAll('"','""')}" t`);data[tablename]=row.rows;}return data;
  },{isolationLevel:'RepeatableRead',timeout:20000});appendFileSync(process.env.COMPATIBILITY_MIGRATION_EVIDENCE!,JSON.stringify({label,rows})+'\n');return rows;}finally{await reader.$disconnect();}
 }
 it('01B3.4 migrated137 history preserves every original logical row while exact Correction17.60 funds new88 net70.40',async()=>{
  const expected=JSON.parse(process.env.C5C1332_DATABASE_IDENTITY!);const target=new URL(url!);
  expect(process.env.COMPATIBILITY_MIGRATION_ISOLATED).toBe('1');expect(target.hostname).toBe('127.0.0.1');expect(target.pathname).toBe('/fin_compatibility_populated_v2');expect(expected.name).toBe('fin_compatibility_populated_v2');
  process.env.DATABASE_URL=url;db=new PrismaClient({adapter:new PrismaPg({connectionString:url})});
  const [identity]=await db.$queryRaw`SELECT current_database() AS name,current_user AS owner,inet_server_port() AS port,current_setting('data_directory') AS directory,system_identifier::text AS systemid FROM pg_control_system()`;expect(identity).toEqual(expected);
  const {createHash}=await import('node:crypto');const {readFileSync,readdirSync}=await import('node:fs');const {resolve,join}=await import('node:path');const migrationRoot=resolve('backend/prisma/migrations');const expectedMigrations=readdirSync(migrationRoot,{withFileTypes:true}).filter(x=>x.isDirectory()).map(x=>({migration_name:x.name,checksum:createHash('sha256').update(readFileSync(join(migrationRoot,x.name,'migration.sql'))).digest('hex')})).sort((a,b)=>a.migration_name.localeCompare(b.migration_name));
  expect(expectedMigrations).toHaveLength(142);expect(await db.$queryRaw`SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`).toEqual(expectedMigrations);
  const candidates=await db.vendorBalanceEvent.findMany({where:{type:'VENDOR_DEBT_CREATED',financialCorrectionAuthorityId:{not:null}},include:{financialCorrectionAuthority:true}});const {reconcilePayoutOffsetAuthorityInTransaction}=await import('../backend/src/modules/finance/payout-offset-authority-diagnostics.service.js');const eligible=[];for(const c of candidates){const d=await db.$transaction(tx=>reconcilePayoutOffsetAuthorityInTransaction(tx,{vendorId:c.vendorId,currency:'TRY'}));if(d.status==='VERIFIED'&&d.sources.some(s=>s.sourceId===c.id&&s.unreservedAmountMinor===1760))eligible.push(c);}expect(eligible).toHaveLength(1);const source=eligible[0];expect(source.amountMinor).toBe(-1760);
  const {resolveSettlementFinancialContract}=await import('../backend/src/modules/finance/settlement-financial-contract.service.js');const oldSettlements=await db.settlementApproval.findMany({where:{vendorId:source.vendorId}});for(const h of oldSettlements)expect(await db.$transaction(tx=>resolveSettlementFinancialContract(tx,h.id))).toMatchObject({contract:'HISTORICAL',requiresHistoricalPayoutCalculation:true});
  const before=await independent('before target use against migrated history');const originalOrder=await db.shopifyOrder.findFirstOrThrow({where:{allocations:{some:{financeEntries:{some:{vendorId:source.vendorId}}}}}});
  const {createEligibleTargetCapacity}=await import('../tests/support/settlement-monetary-evidence.js');const id=`migrated-compat-${process.pid}-${Date.now()}`;await createEligibleTargetCapacity(db,{id,vendorId:source.vendorId,orderId:originalOrder.id,amountMinor:8800});
  const api=await import('../backend/src/modules/finance/settlement-approval.service.js');const draft=await api.createSettlementMonetaryDraft({vendorId:source.vendorId});expect(draft.netPayableMinor).toBe(7040);await api.approveSettlementApproval(draft.id,'synthetic-compatibility-admin');
  const after=await independent('after target use against migrated history');for(const [table,rows]of Object.entries(before)){const exact=new Set(after[table].map(row=>JSON.stringify(row)));for(const row of rows)expect(exact.has(JSON.stringify(row)),`Original logical ${table} row changed`).toBe(true);}
  expect(await db.$queryRaw`SELECT "debtEventId","amountMinor","status" FROM "SettlementMonetaryApplication" WHERE "settlementApprovalId"=${draft.id}`).toEqual([{debtEventId:source.id,amountMinor:1760,status:'FINALIZED'}]);
 });
 it('01B3.4 migrated aggregate offset history remains UNKNOWN with no guessed replay authority',async()=>{
  const {reconcilePayoutOffsetAuthorityInTransaction}=await import('../backend/src/modules/finance/payout-offset-authority-diagnostics.service.js');
  const event=await db.vendorBalanceEvent.findFirstOrThrow({where:{type:'VENDOR_DEBT_OFFSET',sourceType:'payout_batch'}});const d=await db.$transaction(tx=>reconcilePayoutOffsetAuthorityInTransaction(tx,{vendorId:event.vendorId,currency:'TRY'}));expect(d.status).toBe('UNKNOWN');expect(d.reasons).toContain('AGGREGATE_DEBT_OFFSETS_NOT_SOURCE_ATTRIBUTED');
  const {createEligibleTargetCapacity}=await import('../tests/support/settlement-monetary-evidence.js');
  const order=await db.shopifyOrder.findFirstOrThrow({where:{allocations:{some:{financeEntries:{some:{vendorId:event.vendorId}}}}}});
  await createEligibleTargetCapacity(db,{id:'unknown-history-'+process.pid,vendorId:event.vendorId,orderId:order.id,amountMinor:8800});
  const before=await independent('before excluded aggregate ownership');const api=await import('../backend/src/modules/finance/settlement-approval.service.js');await expect(api.createSettlementMonetaryDraft({vendorId:event.vendorId})).rejects.toThrow('SETTLEMENT_MONETARY_HISTORICAL_AUTHORITY_UNRESOLVED');const after=await independent('after excluded aggregate ownership');expect(after).toEqual(before);
 });

});
