import {createHash} from 'node:crypto';
import {C5C13_POLICY} from './settlement-auto-approval.service.js';
import {knownVendorHold,isExactAttemptRetirement,isRetiredManagedInterruption,isSupportedExhaustion,readTechnicalRecoveryChain,technicalDueAt,technicalSuccessorId,validateManagedInterruptionChain} from './settlement-auto-approval-technical-recovery.service.js';
const actor='system:settlement_auto_approval';
const parse=(s:any)=>{try{return typeof s==='string'&&s.length<=100000?JSON.parse(s):null;}catch{return null;}};
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(s:any):s is string=>typeof s==='string'&&s.length>0&&s.length<=200;
const codes=new Set(['40001','40P01']);
export type RecoveryProjection={
 financialStatus:string;financialResult:'CONFIRMED_AUTOMATIC_SUCCESS'|'COMPLETED_INDEPENDENTLY'|'CANCELLED'|'UNRESOLVED';
 evidenceStatus:'COMPLETE'|'UNSUPPORTED'|'INCOMPLETE'|'CONTRADICTORY';chainStatus:string;
 rootId:string|null;parentId:string|null;successorId:string|null;position:number|null;
 eligibility:string;nextEligibleAt:string|null;technicalExpiresAt:string|null;executionTimeKnown:false;
 allocation:{maximum:number|null;allocated:number|null;remaining:number|null;authorized:number|null;observed:null;successful:number};
 evidenceCoverage?:{complete:boolean;attempts:number;events:number;frozenReferences:number;adjustments:number;refundEvidenceSnapshots:number};
 errors:Array<{category:string;sqlState:string|null;phase:string|null}>;
 retired:boolean;continuationGranted:boolean;originalCauseAvailable:boolean;asOf:string;
};

function validatedRetry(row:any,event:any){
 const d=parse(event.reasonDetail),a=d?.evidence,uuid=(s:any)=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
 if(event.outcome!=='STARTED'||d?.phase!=='COMPLETE_CANONICAL_TRANSACTION_REJECTED'||!a||![1,2].includes(d.execution)||a.execution!==d.execution||a.phase!==d.phase)return null;
 if(!row.events.some((e:any)=>e.id===`c5c13:slot:${row.id}:${a.execution}`&&e.outcome==='STARTED'&&e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&parse(e.reasonDetail)?.execution===a.execution&&parse(e.reasonDetail)?.policyId===C5C13_POLICY.id))return null;
 if(d.kind==='C5C1_3_1_CONFIRMED_CANONICAL_ABORT_V2')return a.errorClass==='PrismaClientKnownRequestError'&&a.clientVersion==='6.19.3'&&a.engineVersion==='c2990dca591cba766e3b7ef5d9e8a84796e47ab7'&&((a.prismaCode==='P2034'&&a.sqlState===null&&a.category==='PRISMA_P2034_TRANSACTION_ABORT')||(a.prismaCode==='P2010'&&a.sqlState==='40001'&&a.category==='RAW_POSTGRES_SERIALIZATION_ABORT'))?a:null;
 const helper=d.kind==='C5C13217_CONFIRMED_CANONICAL_ABORT_V4';
 if(!helper&&d.kind!=='C5C13216_CONFIRMED_CANONICAL_ABORT_V3')return null;
 if(a.errorClass!=='APPLICATION_POSTGRES_TRANSACTION_ABORT'||a.category!==(helper?'APPLICATION_POSTGRES_HELPER_ABORT_V4':'APPLICATION_POSTGRES_ABORT_V3')||a.clientVersion!=='7.10.1'||a.runtime?.client!=='7.10.1'||a.runtime?.adapter!=='7.10.1'||a.runtime?.pg!=='8.16.3'||a.operationId!==row.settlementApprovalId||a.vendorId!==row.vendorId||a.attemptId!==row.id||!codes.has(a.sqlState)||![a.executionId,a.transactionId,a.connectionId].every(uuid)||!((a.databasePhase==='STATEMENT'&&a.closure==='ROLLED_BACK')||(a.databasePhase==='COMMIT'&&a.closure==='COMMIT_ABORTED')))return null;
 if(helper){const h=a.helper;const receipt=row.events.find((e:any)=>e.id===`c5c13217:helper-abort:${row.id}:${a.execution}`&&e.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4'&&e.outcome==='STARTED');const proof=parse(receipt?.reasonDetail);if(a.sqlState!=='40001'||a.databasePhase!=='STATEMENT'||a.closure!=='ROLLED_BACK'||!h||h.name!=='replacement-late-refund-fresh-bridge'||!uuid(h.id)||h.executionId!==a.executionId||![h.outerTransactionId,h.outerConnectionId].every(uuid)||h.outerConnectionId===a.connectionId||h.outerClosure!=='ROLLED_BACK'||h.causalAssociation!=='EXACT_HELPER_REJECTION_OBJECT'||h.durableEffects!=='READ_ONLY_EXISTING_BRIDGE'||proof?.kind!=='C5C13217_HELPER_ABORT_RECEIPT_V4'||proof.replayPermission!==false||JSON.stringify(proof.evidence)!==JSON.stringify(a))return null;}else if(a.helper!==undefined)return null;
 return a;
}
function addError(p:RecoveryProjection,a:any){if(a==='P2010/40001'){p.errors.push({category:'Serialization conflict',sqlState:'40001',phase:null});return;}const code=codes.has(a.sqlState)?a.sqlState:null;p.errors.push({category:a.category==='APPLICATION_POSTGRES_HELPER_ABORT_V4'?'Supported helper abort':a.databasePhase==='COMMIT'?'Confirmed COMMIT abort':code==='40P01'?'Deadlock':code==='40001'?'Serialization conflict':'Supported transaction conflict; subtype unavailable',sqlState:code,phase:['STATEMENT','COMMIT'].includes(a.databasePhase)?a.databasePhase:null});}

/** Information only. No reconciliation, lock query, mutation or recovery execution. */
export function projectRecoveryHistory(header:any,attempt:any,unordered:any[],complete:boolean,now=new Date(),replacementVerified=true):RecoveryProjection{
 const p:RecoveryProjection={financialStatus:header?.status??'UNKNOWN',financialResult:'UNRESOLVED',evidenceStatus:complete?'UNSUPPORTED':'INCOMPLETE',chainStatus:'History unavailable',rootId:null,parentId:null,successorId:null,position:null,eligibility:'UNSUPPORTED_HISTORY',nextEligibleAt:null,technicalExpiresAt:null,executionTimeKnown:false,allocation:{maximum:null,allocated:null,remaining:null,authorized:null,observed:null,successful:0},errors:[],retired:false,continuationGranted:false,originalCauseAvailable:false,asOf:now.toISOString()};
 if(!complete)return p;
 const rows=[...unordered].sort((a,b)=>a.createdAt.getTime()-b.createdAt.getTime()||a.id.localeCompare(b.id));
 if(!header||!attempt||attempt.vendorId!==header.vendorId||attempt.settlementApprovalId!==header.id||rows.some(r=>r.vendorId!==header.vendorId||r.settlementApprovalId!==header.id||r.actorId!==actor||!Array.isArray(r.events)||r.events.some((e:any)=>e.attemptId!==r.id))){p.evidenceStatus='CONTRADICTORY';return p;}
 const historicallyApproved=header.status==='APPROVED'||header.status==='CANCELLED'&&header.cancelledFromStatus==='APPROVED';
 const success=rows.filter(r=>r.outcome==='APPROVED'&&header.successfulAutoApprovalAttemptId===r.id&&header.approvedBy===actor&&header.approvedAt&&historicallyApproved&&r.events.filter((e:any)=>e.outcome==='APPROVED'&&e.reasonCode==='CANONICAL_APPROVAL_COMMITTED').length===1);
 const contradictorySuccess=rows.some(r=>r.outcome==='APPROVED'&&!success.includes(r))||Boolean(header.successfulAutoApprovalAttemptId&&!success.length);
 if(contradictorySuccess||success.length>1||!replacementVerified){p.evidenceStatus='CONTRADICTORY';p.chainStatus='Success evidence requires review';return p;}
 p.allocation.successful=success.length;
 if(success.length)p.financialResult='CONFIRMED_AUTOMATIC_SUCCESS';else if(header.status==='APPROVED'&&!header.successfulAutoApprovalAttemptId&&header.approvedBy!==actor)p.financialResult='COMPLETED_INDEPENDENTLY';else if(header.status==='CANCELLED')p.financialResult='CANCELLED';
 const safeSupported=(r:any)=>{try{return isSupportedExhaustion(r);}catch{return false;}};
 const links=['C5C13_DEFERRED_CLAIM_V1','INTERRUPTION_CONTINUATION_V1','MANAGED_HOLD_SUCCESSOR_V1'];
 let ordered:any[]|null=null;
 try{ordered=validateManagedInterruptionChain(rows,header.vendorId,header.id);}catch{}
 // Legacy V1/V2 technical histories may predate managed ownership. Reuse the actual claim reader.
 if(!ordered){
  const leaf=rows.find(r=>!rows.some(x=>x.events.some((e:any)=>links.includes(e.reasonCode)&&parse(e.reasonDetail)?.parentId===r.id)));
  if(leaf){try{const read=readTechnicalRecoveryChain(rows,{vendorId:header.vendorId,parentId:leaf.id,settlementApprovalId:header.id});if(read)ordered=read.ordered;}catch{}}
 }
 // Completed legacy successor: validate its entire parent prefix with the same authority reader.
 if(!ordered&&rows.length>1){
  const last=rows.find(r=>!rows.some(x=>x.events.some((e:any)=>links.includes(e.reasonCode)&&parse(e.reasonDetail)?.parentId===r.id)));const prefix=rows.filter(r=>r!==last),parentId=parse(last?.events.find((e:any)=>e.reasonCode==='C5C13_DEFERRED_CLAIM_V1')?.reasonDetail)?.parentId,par=prefix.find(r=>r.id===parentId);try{const read=readTechnicalRecoveryChain(prefix,{vendorId:header.vendorId,parentId:par.id,settlementApprovalId:header.id});const ev=last.events.filter((e:any)=>e.reasonCode==='C5C13_DEFERRED_CLAIM_V1');const c=parse(ev[0]?.reasonDetail);if(read&&ev.length===1&&last.id===technicalSuccessorId(par.id)&&c?.kind==='C5C13_DEFERRED_CLAIM_V1'&&c.parentId===par.id&&c.rootId===read.root.id&&c.vendorId===header.vendorId&&c.settlementApprovalId===header.id&&c.generation===read.generation+1&&c.reservedBudget===3&&JSON.stringify(c.policy)===JSON.stringify(C5C13_POLICY)&&ev[0].outcome==='STARTED'&&['APPROVED','BLOCKED'].includes(last.outcome))ordered=[...read.ordered,last];}catch{}
 }
 // Preserve unrelated hold-only interpretation without imposing a technical chain budget.
 const hold=(r:any)=>knownVendorHold(r);
 let holdOnly=false;
 if(!ordered&&rows.length&&rows.every(r=>!r.events.some((e:any)=>['INTERRUPTION_CONTINUATION_V1','C5C13_DEFERRED_CLAIM_V1'].includes(e.reasonCode)))){
  const roots=rows.filter(r=>!rows.some(p=>r.id==='recovery:'+digest(p.id)));if(roots.length===1){const chain=[roots[0]];let valid=true;while(chain.length<rows.length){const par=chain.at(-1),children=rows.filter(r=>r.id==='recovery:'+digest(par.id));if(children.length!==1||!hold(par)||chain.includes(children[0])){valid=false;break;}const child=children[0],links=child.events.filter((e:any)=>e.reasonCode==='MANAGED_HOLD_SUCCESSOR_V1');if(links.length){const c=parse(links[0].reasonDetail);if(links.length!==1||c?.kind!=='MANAGED_HOLD_SUCCESSOR_V1'||c.rootId!==chain[0].id||c.parentId!==par.id||c.attemptId!==child.id||c.vendorId!==header.vendorId||c.settlementApprovalId!==header.id||c.replayPermission!==true||c.allocatedSlots!==(chain.length+1)*3){valid=false;break;}}else if(!child.events.some((e:any)=>e.reasonCode==='ATTEMPT_CREATED'&&e.outcome==='STARTED')){valid=false;break;}chain.push(child);}if(valid&&(chain.length>1||hold(chain[0]))){ordered=chain;holdOnly=true;}}
 }
 if(!ordered){p.evidenceStatus=rows.some(r=>r.events.some((e:any)=>links.includes(e.reasonCode)))?'CONTRADICTORY':'UNSUPPORTED';p.chainStatus=p.financialResult==='CONFIRMED_AUTOMATIC_SUCCESS'?'Financial success confirmed; chain unavailable':'Unsupported or incomplete history';return p;}
 if(new Set(ordered.map(r=>r.id)).size!==ordered.length){p.evidenceStatus='CONTRADICTORY';return p;}
 const index=ordered.findIndex(r=>r.id===attempt.id);if(index<0){p.evidenceStatus='CONTRADICTORY';return p;}
 const root=ordered[0],leaf=ordered.at(-1);p.evidenceStatus='COMPLETE';p.rootId=root.id;p.position=index+1;p.parentId=index?ordered[index-1].id:null;p.successorId=ordered[index+1]?.id??null;
 const technical=ordered.some(r=>safeSupported(r)||r.events.some((e:any)=>['C5C13_DEFERRED_CLAIM_V1','INTERRUPTION_CONTINUATION_V1'].includes(e.reasonCode)));
 const managed=ordered.every(r=>r.events.some((e:any)=>e.reasonCode==='MANAGED_EXECUTION_V1'));
 if(!holdOnly&&(technical||managed&&!hold(root))){const allocated=ordered.length*3;p.allocation.maximum=9;p.allocation.allocated=allocated;p.allocation.remaining=Math.max(0,9-allocated);}
 let authorized=0;for(const r of ordered){for(const e of r.events.filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1')){const a=parse(e.reasonDetail);if(e.outcome!=='STARTED'||!Number.isInteger(a?.execution)||a.execution<1||a.execution>3||a.policyId!==C5C13_POLICY.id||e.id!==`c5c13:slot:${r.id}:${a.execution}`){p.evidenceStatus='CONTRADICTORY';p.allocation.authorized=null;p.eligibility='UNSUPPORTED_HISTORY';return p;}authorized++;}}
 p.allocation.authorized=authorized;
 try{p.retired=isExactAttemptRetirement(attempt);}catch{};
 if(attempt.events.some((e:any)=>e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')&&!p.retired){p.evidenceStatus='CONTRADICTORY';p.chainStatus='Retirement evidence requires review';p.eligibility='UNSUPPORTED_HISTORY';return p;}
 p.continuationGranted=attempt.events.some((e:any)=>e.reasonCode==='INTERRUPTION_CONTINUATION_V1');
 for(const row of ordered){
  if(safeSupported(row)){for(const a of parse(row.reasonDetail).confirmedAborts)addError(p,a);}
  else for(const event of row.events.filter((e:any)=>e.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK')){const a=validatedRetry(row,event);if(a)addError(p,a);}
 }
 p.errors=p.errors.filter((x,i,a)=>a.findIndex(y=>JSON.stringify(y)===JSON.stringify(x))===i);p.originalCauseAvailable=safeSupported(attempt)||attempt.outcome==='APPROVED'&&attempt.events.some((e:any)=>e.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'&&validatedRetry(attempt,e));
 if(p.financialResult!=='UNRESOLVED'){p.chainStatus=p.financialResult==='CANCELLED'?'Settlement cancelled':'Financial operation completed';p.eligibility='NO_FURTHER_APPROVAL';return p;}
 if(leaf.outcome==='BLOCKED'){p.chainStatus='Financial restriction recorded';p.eligibility='CURRENT_CHECKS_REQUIRED';return p;}
 if(safeSupported(leaf)&&root.completedAt){
 let technicalRead:any=null;try{technicalRead=readTechnicalRecoveryChain(ordered,{vendorId:header.vendorId,settlementApprovalId:header.id,parentId:leaf.id});}catch{}
 if(!technicalRead){p.chainStatus='Technical continuation history unsupported';p.eligibility='UNSUPPORTED_HISTORY';return p;}
 const gen=technicalRead.generation+1,expires=technicalRead.root.completedAt.getTime()+C5C13_POLICY.maxAgeMs;p.technicalExpiresAt=new Date(expires).toISOString();
 if(ordered.length>=3){p.chainStatus='Recovery allocation exhausted';p.eligibility='ALLOCATION_EXHAUSTED';return p;}
 if(now.getTime()>expires){p.chainStatus='Technical recovery window expired';p.eligibility='TECHNICAL_AGE_EXPIRED';return p;}
 p.nextEligibleAt=technicalDueAt(leaf,gen).toISOString();p.chainStatus='Supported technical recovery';p.eligibility=now.getTime()<Date.parse(p.nextEligibleAt)?'NOT_DUE':'TIME_REACHED_LIVE_CHECKS_REQUIRED';return p;
 }
 if(!safeSupported(leaf)&&leaf.events.some((e:any)=>['TECHNICAL_FAILURE','BLOCKED'].includes(e.outcome)&&e.reasonCode!=='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')){p.chainStatus='Unsupported or unclassified failure';p.eligibility='UNSUPPORTED_HISTORY';return p;}
 if(['STARTED','UNKNOWN'].includes(leaf.outcome)||leaf.events.some((e:any)=>e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')){p.chainStatus=p.allocation.remaining===0?'Recovery allocation exhausted':'Managed execution outcome requires reconciliation';p.eligibility=p.allocation.remaining===0?'ALLOCATION_EXHAUSTED':'OUTCOME_AND_OWNERSHIP_CHECKS_REQUIRED';return p;}
 p.chainStatus='Unsupported or unclassified failure';p.eligibility='UNSUPPORTED_HISTORY';return p;
}

/** Complete persisted evidence in the caller's read-only snapshot; public pages remain bounded. */
export async function loadRecoveryProjections(tx:any,settlementIds:string[],now=new Date(),requestedAttemptIds?:readonly string[]){
 const ids=[...new Set(settlementIds)];const out=new Map<string,RecoveryProjection>();if(!ids.length)return out;
 const headers=await tx.settlementApproval.findMany({where:{id:{in:ids}},select:{id:true,vendorId:true,status:true,cancelledFromStatus:true,approvedBy:true,approvedAt:true,successfulAutoApprovalAttemptId:true,replacesSettlementApprovalId:true,sourceSnapshotJson:true}});
 const attempts=await tx.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:{in:ids}},orderBy:[{createdAt:'asc'},{id:'asc'}],select:{id:true,settlementApprovalId:true,vendorId:true,actorId:true,outcome:true,reasonCode:true,reasonDetail:true,createdAt:true,completedAt:true}});
 const events=attempts.length?await tx.settlementAutoApprovalAttemptEvent.findMany({where:{attemptId:{in:attempts.map((a:any)=>a.id)}},orderBy:[{createdAt:'asc'},{id:'asc'}],select:{id:true,attemptId:true,outcome:true,reasonCode:true,reasonDetail:true,createdAt:true}}):[];
 // Query exact corroborating identities once; validate completeness independently for each header.
 const frozen=[...new Set<string>(headers.flatMap((h:any)=>Array.isArray(h.sourceSnapshotJson?.lateRefundLedgerIds)?h.sourceSnapshotJson.lateRefundLedgerIds.filter(id):[]))];
 const adjustments=frozen.length?await tx.settlementRefundAdjustment.findMany({where:{originalSettlementApprovalId:{in:ids},refundFinanceLedgerEntryId:{in:frozen}},select:{originalSettlementApprovalId:true,refundFinanceLedgerEntryId:true,refundRecordId:true,vendorId:true,originalAmountMinor:true}}):[];
 const evidence=frozen.length?await tx.refundEvidenceSnapshot.findMany({where:{refundFinanceLedgerEntryId:{in:frozen}},select:{refundFinanceLedgerEntryId:true,refundRecordId:true,historicalEconomicVendorId:true}}):[];
 const eventsByAttempt=new Map<string,any[]>(),rowsByHeader=new Map<string,any[]>(),adjustmentsByHeader=new Map<string,any[]>();
 for(const e of events){const list=eventsByAttempt.get(e.attemptId)??[];list.push(e);eventsByAttempt.set(e.attemptId,list);}
 for(const a of attempts){const list=rowsByHeader.get(a.settlementApprovalId)??[];list.push({...a,events:eventsByAttempt.get(a.id)??[]});rowsByHeader.set(a.settlementApprovalId,list);}
 for(const a of adjustments){const list=adjustmentsByHeader.get(a.originalSettlementApprovalId)??[];list.push(a);adjustmentsByHeader.set(a.originalSettlementApprovalId,list);}
 const evidenceByLedger=new Map<string,any>(evidence.map((e:any)=>[e.refundFinanceLedgerEntryId,e]));
 const requested=requestedAttemptIds?new Set(requestedAttemptIds):null;
 for(const h of headers){
  const rs=rowsByHeader.get(h.id)??[],raw=h.sourceSnapshotJson?.lateRefundLedgerIds,own=Array.isArray(raw)?raw:[],ownValid=own.every(id),aa=adjustmentsByHeader.get(h.id)??[];
  const replacementVerified=!h.replacesSettlementApprovalId||(ownValid&&(raw===undefined||Array.isArray(raw))&&own.length===new Set(own).size&&aa.length===own.length&&aa.every((a:any)=>{const e=evidenceByLedger.get(a.refundFinanceLedgerEntryId);return a.vendorId===h.vendorId&&a.originalAmountMinor>0&&e?.refundRecordId===a.refundRecordId&&e?.historicalEconomicVendorId===a.vendorId;}));
  const evidenceCoverage={complete:true,attempts:rs.length,events:rs.reduce((n:number,r:any)=>n+r.events.length,0),frozenReferences:own.length,adjustments:aa.length,refundEvidenceSnapshots:own.filter((key:any)=>evidenceByLedger.has(key)).length};
  // Every assessment receives its complete chain; only requested page rows need a DTO.
  for(const a of rs)if(!requested||requested.has(a.id))out.set(a.id,{...projectRecoveryHistory(h,a,rs,true,now,replacementVerified),evidenceCoverage});
 }
 return out;
}

export function projectHistoryEvent(e:any){
 const d=parse(e.reasonDetail);const authorization=e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&e.outcome==='STARTED'&&[1,2,3].includes(d?.execution)&&d.policyId===C5C13_POLICY.id&&e.id===`c5c13:slot:${e.attemptId}:${d.execution}`?d.execution:null;
 return {id:e.id,outcome:e.outcome,reasonCode:e.reasonCode,createdAt:e.createdAt,...(authorization?{authorizationNumber:authorization}:{})};
}
