import { FinanceEventType, type FinanceEvent, type Prisma } from '@prisma/client';

export const SALE_QUANTITY_NAMESPACE = 'saleQuantityEvidenceV1';
export const SALE_QUANTITY_PRODUCERS = ['LOCAL_SALE_AUTHORITY','ORDER_INGESTION','CANONICAL_ORDER_REPAIR','MISSING_SALE_RECONCILIATION','SPLIT_REMAINING','SPLIT_CHILD','ECONOMIC_TRANSFER','ECONOMIC_TRANSFER_RETRY'] as const;
export type SaleQuantityProducer = typeof SALE_QUANTITY_PRODUCERS[number];
export type SaleQuantityIdentity = {financeLedgerEntryId:string;economicVendorId:string;localOrderId:string;sourceShopifyOrderId:string;vendorAllocationId:string;currency:string;frozenGrossMinor:string};
export type SaleQuantityItem = {allocationItemId:string;localOrderItemId:string;quantity:number};
export type SaleQuantityEvidence = SaleQuantityIdentity & {version:1;producer:SaleQuantityProducer;capturedAt:string;items:SaleQuantityItem[];lineage:{predecessorLedgerId:string;splitEventId?:string;transferId?:string}|null};
type ItemRow = {id:string;shopifyLineItemId:string;quantity:number;shopifyOrderLineItem?:{shopifyOrderId:string}};
const record=(x:unknown):Record<string,unknown>|null=>x!==null&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:null;
const text=(x:unknown):x is string=>typeof x==='string'&&x.trim().length>0&&x.trim()===x;
function validItems(value:unknown):value is SaleQuantityItem[]{
 if(!Array.isArray(value)||!value.length)return false;
 let sum=0;const ids=new Set<string>(),orderItems=new Set<string>();
 for(const row of value){const i=record(row);if(!i||!text(i.allocationItemId)||!text(i.localOrderItemId)||!Number.isSafeInteger(i.quantity)||Number(i.quantity)<=0||ids.has(i.allocationItemId)||orderItems.has(i.localOrderItemId))return false;ids.add(i.allocationItemId);orderItems.add(i.localOrderItemId);sum+=Number(i.quantity);if(!Number.isSafeInteger(sum))return false;}
 return true;
}
/** Quantity uncertainty never becomes a financial rejection or a monetary repair. */
export function validateSaleQuantityEvidence(value:unknown,expected:SaleQuantityIdentity):SaleQuantityEvidence|null{
 const v=record(value);if(!v||v.version!==1||!SALE_QUANTITY_PRODUCERS.includes(v.producer as SaleQuantityProducer)||!text(v.capturedAt)||!Number.isFinite(Date.parse(v.capturedAt))||!validItems(v.items))return null;
 for(const key of Object.keys(expected) as Array<keyof SaleQuantityIdentity>)if(!text(expected[key])||v[key]!==expected[key])return null;
 if(!/^-?\d+$/.test(expected.frozenGrossMinor))return null;
 const lineage=v.lineage===null?null:record(v.lineage);
 if(v.lineage!==null&&(!lineage||!text(lineage.predecessorLedgerId)||lineage.predecessorLedgerId===expected.financeLedgerEntryId))return null;
 if(String(v.producer).startsWith('SPLIT_')&&(!lineage||!text(lineage.splitEventId)))return null;
 if(String(v.producer).startsWith('ECONOMIC_TRANSFER')&&(!lineage||!text(lineage.transferId)||lineage.splitEventId!==undefined))return null;
 if(String(v.producer).startsWith('SPLIT_')&&lineage?.transferId!==undefined)return null;
 if(!String(v.producer).startsWith('SPLIT_')&&!String(v.producer).startsWith('ECONOMIC_TRANSFER')&&lineage!==null)return null;
 // Return only the quantity allowlist; never forward descriptive metadata.
 return {...expected,version:1,producer:v.producer as SaleQuantityProducer,capturedAt:v.capturedAt,items:v.items.map(i=>({allocationItemId:i.allocationItemId,localOrderItemId:i.localOrderItemId,quantity:i.quantity})).sort((a,b)=>a.allocationItemId.localeCompare(b.allocationItemId)),lineage:lineage?{predecessorLedgerId:String(lineage.predecessorLedgerId),...(text(lineage.splitEventId)?{splitEventId:lineage.splitEventId}:{}),...(text(lineage.transferId)?{transferId:lineage.transferId}:{})}:null};
}
export function captureSaleQuantityEvidence(identity:SaleQuantityIdentity,producer:SaleQuantityProducer,rows:readonly ItemRow[],lineage:SaleQuantityEvidence['lineage']=null):SaleQuantityEvidence|null{
 if(rows.some(row=>row.shopifyOrderLineItem?.shopifyOrderId!==identity.localOrderId))return null;
 return validateSaleQuantityEvidence({...identity,version:1,producer,capturedAt:new Date().toISOString(),items:rows.map(row=>({allocationItemId:row.id,localOrderItemId:row.shopifyLineItemId,quantity:row.quantity})),lineage},identity);
}
export function quantityMetadata(evidence:SaleQuantityEvidence|null):Prisma.InputJsonObject{
 return evidence?{[SALE_QUANTITY_NAMESPACE]:evidence as unknown as Prisma.InputJsonObject}:{};
}
export function sameQuantityMembership(evidence:SaleQuantityEvidence,rows:readonly ItemRow[]){
 const items=rows.map(row=>({allocationItemId:row.id,localOrderItemId:row.shopifyLineItemId,quantity:row.quantity})).sort((a,b)=>a.allocationItemId.localeCompare(b.allocationItemId));return JSON.stringify(items)===JSON.stringify(evidence.items);
}
export function quantityFromSnapshot(snapshot:unknown,expected:SaleQuantityIdentity){return validateSaleQuantityEvidence(record(snapshot)?.[SALE_QUANTITY_NAMESPACE],expected);}
export function quantityFromEvents(events:ReadonlyArray<FinanceEvent>,expected:SaleQuantityIdentity){
 const present=events.some(e=>record(e.metadataJson)?.[SALE_QUANTITY_NAMESPACE]!==undefined);
 if(events.length!==1)return {evidence:null,present};
 const e=events[0];
 if(e.eventType!==FinanceEventType.SALE_RECORDED||e.financeLedgerEntryId!==expected.financeLedgerEntryId||e.vendorId!==expected.economicVendorId||e.shopifyOrderId!==expected.localOrderId||e.currency!==expected.currency||String(e.amountMinor)!==expected.frozenGrossMinor||e.idempotencyKey!==`${expected.financeLedgerEntryId}:SALE_RECORDED`)return {evidence:null,present};
 const evidence=quantityFromSnapshot(e.metadataJson,expected);
 const reference=evidence?.producer.startsWith('SPLIT_')?['allocation_split',evidence.lineage?.splitEventId]:evidence?.producer.startsWith('ECONOMIC_TRANSFER')?['allocation_economic_transfer',evidence.lineage?.transferId]:['shopify_order_allocation',expected.vendorAllocationId];
 return {evidence:e.referenceType===reference[0]&&e.referenceId===reference[1]?evidence:null,present};
}

export async function readSaleQuantityEvidence(tx:Pick<Prisma.TransactionClient,'financeEvent'>,expected:SaleQuantityIdentity){
 return quantityFromEvents(await tx.financeEvent.findMany({where:{financeLedgerEntryId:expected.financeLedgerEntryId,eventType:FinanceEventType.SALE_RECORDED}}),expected);
}
/** Add only validated exact-source quantity to selected lines inside the caller transaction. */
export async function copyDraftSaleQuantities<T extends {financeLedgerEntryId:string;lineType:string;amountMinor:number;commissionMinor:number;commissionVatMinor:number;payableImpactMinor:number;sourceSnapshotJson:Prisma.InputJsonValue}>(tx:Prisma.TransactionClient,lines:T[],vendorId:string,currency:string,predecessorId?:string):Promise<T[]>{
 const ids=lines.filter(line=>line.lineType==='SALE').map(line=>line.financeLedgerEntryId);
 if(!ids.length)return lines;
 const ledgers=await tx.financeLedgerEntry.findMany({where:{id:{in:ids}},include:{vendorAllocation:{include:{order:true}}}});
 const events=predecessorId?[]:await tx.financeEvent.findMany({where:{financeLedgerEntryId:{in:ids},eventType:FinanceEventType.SALE_RECORDED}});
 const previous=predecessorId?await tx.settlementApprovalLine.findMany({where:{settlementApprovalId:predecessorId,lineType:'SALE',financeLedgerEntryId:{in:ids}}}):[];
 return lines.map(line=>{
  if(line.lineType!=='SALE')return line;
  const ledger=ledgers.find(row=>row.id===line.financeLedgerEntryId),allocation=ledger?.vendorAllocation;
  if(!ledger||ledger.vendorId!==vendorId||!allocation||allocation.order.id!==allocation.sourceShopifyOrderId)return line;
  const identity:SaleQuantityIdentity={financeLedgerEntryId:ledger.id,economicVendorId:vendorId,localOrderId:allocation.order.id,sourceShopifyOrderId:allocation.order.sourceShopifyOrderId,vendorAllocationId:allocation.id,currency,frozenGrossMinor:String(line.amountMinor)};
  let evidence:SaleQuantityEvidence|null=null;
  if(predecessorId){
   const matches=previous.filter(old=>old.financeLedgerEntryId===line.financeLedgerEntryId&&old.amountMinor===line.amountMinor&&old.commissionMinor===line.commissionMinor&&old.commissionVatMinor===line.commissionVatMinor&&old.payableImpactMinor===line.payableImpactMinor);
   if(matches.length===1)evidence=quantityFromSnapshot(matches[0].sourceSnapshotJson,identity);
  }else evidence=quantityFromEvents(events.filter(e=>e.financeLedgerEntryId===ledger.id),identity).evidence;
  return evidence?{...line,sourceSnapshotJson:{...record(line.sourceSnapshotJson),...quantityMetadata(evidence)}}:line;
 });
}
