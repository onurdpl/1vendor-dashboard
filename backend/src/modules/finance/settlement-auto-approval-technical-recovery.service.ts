import {assertPresentServerOwner,withExecutionOwner,rejectStaleExecutionOwner,requireExecutionOwner,managedOwnerEvent} from './settlement-execution-ownership.js';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { assessSettlementApprovalReadiness } from './settlement-approval.service.js';
import { C5C13_POLICY, executeExistingAutomaticAttempt, reconcileAutomaticApprovalAttempt } from './settlement-auto-approval.service.js';
const ACTOR = 'system:settlement_auto_approval';
const digest = (id: string) => createHash('sha256').update(id).digest('hex');
export const technicalSuccessorId = (id: string) => `technical-recovery:${digest(id)}`;
export function technicalDueAt(parent: {id:string;completedAt:Date}, generation:number) {
  const jitter = parseInt(digest(parent.id).slice(0,8),16) % (C5C13_POLICY.jitterMs+1);
  return new Date(parent.completedAt.getTime()+C5C13_POLICY.firstDelayMs*Math.pow(C5C13_POLICY.multiplier,generation-1)+jitter);
}
function json(value:string|null) { try { return value ? JSON.parse(value) : null; } catch { return null; } }
/** V1 raw-only compatibility; V2 is newly produced, not a historical upgrade. */
export function isSupportedExhaustion(row:any): boolean {
  const e=json(row.reasonDetail);
  const base=row.outcome==='TECHNICAL_FAILURE' && row.reasonCode==='CONFIRMED_SERIALIZABLE_RETRY_EXHAUSTED_V1' &&
    row.actorId===ACTOR && !!row.completedAt && e?.attemptId===row.id &&
    e.settlementApprovalId===row.settlementApprovalId && e.expectedVendorId===row.vendorId &&
    e.phase==='COMPLETE_CANONICAL_TRANSACTION_REJECTED' && e.canonicalExecutions===3 &&
    JSON.stringify(e.recoveryPolicy)===JSON.stringify(C5C13_POLICY) &&
    Array.isArray(e.confirmedAborts) && e.confirmedAborts.length===3 &&
    row.events.some((x:any)=>x.outcome==='TECHNICAL_FAILURE'&&x.reasonCode===row.reasonCode&&x.reasonDetail===row.reasonDetail);
  if(!base)return false;
  if(e.kind==='C5C1_3_CONFIRMED_EXHAUSTION_V1')return e.confirmedAborts.every((x:any,index:number)=>{
    const execution=index+1;
    return x==='P2010/40001' && row.events.some((v:any)=>v.id===`c5c13:slot:${row.id}:${execution}`&&
      v.outcome==='STARTED'&&v.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&
      json(v.reasonDetail)?.execution===execution&&json(v.reasonDetail)?.policyId===C5C13_POLICY.id) &&
      (execution===3||row.events.some((v:any)=>v.outcome==='STARTED'&&v.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'&&
        json(v.reasonDetail)?.kind==='C5C1_3_CONFIRMED_CANONICAL_ABORT_V1'&&
        json(v.reasonDetail)?.representation==='P2010/40001'&&json(v.reasonDetail)?.execution===execution&&
        json(v.reasonDetail)?.phase==='COMPLETE_CANONICAL_TRANSACTION_REJECTED'));
  });
  if(e.kind==='C5C13217_CONFIRMED_EXHAUSTION_V4') {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    const helpers=e.confirmedAborts.filter((x:any)=>x?.category==='APPLICATION_POSTGRES_HELPER_ABORT_V4');
    if(e.confirmedAborts.some((x:any)=>!x||typeof x!=='object')||!helpers.length||new Set(e.confirmedAborts.map((x:any)=>x.executionId)).size!==3||
      new Set([...e.confirmedAborts.map((x:any)=>x.transactionId),...helpers.map((x:any)=>x.helper?.outerTransactionId)]).size!==3+helpers.length||
      new Set(helpers.map((x:any)=>x.helper?.id)).size!==helpers.length)return false;
    return e.confirmedAborts.every((x:any,index:number)=>{
      const execution=index+1, helper=x?.category==='APPLICATION_POSTGRES_HELPER_ABORT_V4';
      if(x?.errorClass!=='APPLICATION_POSTGRES_TRANSACTION_ABORT'||!['APPLICATION_POSTGRES_ABORT_V3','APPLICATION_POSTGRES_HELPER_ABORT_V4'].includes(x.category)||
        x.clientVersion!=='7.10.1'||x.runtime?.client!=='7.10.1'||x.runtime?.adapter!=='7.10.1'||x.runtime?.pg!=='8.16.3'||
        x.operationId!==row.settlementApprovalId||x.vendorId!==row.vendorId||x.attemptId!==row.id||x.execution!==execution||
        x.phase!=='COMPLETE_CANONICAL_TRANSACTION_REJECTED'||!['40001','40P01'].includes(x.sqlState)||
        !uuid.test(x.executionId)||!uuid.test(x.transactionId)||!uuid.test(x.connectionId)||
        !((x.databasePhase==='STATEMENT'&&x.closure==='ROLLED_BACK')||(x.databasePhase==='COMMIT'&&x.closure==='COMMIT_ABORTED')))return false;
      if(helper){
        const h=x.helper;
        if(x.sqlState!=='40001'||x.databasePhase!=='STATEMENT'||x.closure!=='ROLLED_BACK'||!h||h.name!=='replacement-late-refund-fresh-bridge'||!uuid.test(h.id)||h.executionId!==x.executionId||
          !uuid.test(h.outerTransactionId)||!uuid.test(h.outerConnectionId)||h.outerConnectionId===x.connectionId||
          h.outerClosure!=='ROLLED_BACK'||h.causalAssociation!=='EXACT_HELPER_REJECTION_OBJECT'||h.durableEffects!=='READ_ONLY_EXISTING_BRIDGE')return false;
        const receipt=row.events.find((v:any)=>v.id===`c5c13217:helper-abort:${row.id}:${execution}`&&v.outcome==='STARTED'&&v.reasonCode==='CANONICAL_HELPER_ABORT_PROVEN_V4');
        const proof=json(receipt?.reasonDetail??null);
        if(proof?.kind!=='C5C13217_HELPER_ABORT_RECEIPT_V4'||proof.replayPermission!==false||JSON.stringify(proof.evidence)!==JSON.stringify(x))return false;
      }else if(x.helper!==undefined)return false;
      const expected=helper?'C5C13217_CONFIRMED_CANONICAL_ABORT_V4':'C5C13216_CONFIRMED_CANONICAL_ABORT_V3';
      return row.events.some((v:any)=>v.id===`c5c13:slot:${row.id}:${execution}`&&v.outcome==='STARTED'&&v.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&
        json(v.reasonDetail)?.execution===execution&&json(v.reasonDetail)?.policyId===C5C13_POLICY.id) &&
        (execution===3||row.events.some((v:any)=>v.outcome==='STARTED'&&v.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'&&
          json(v.reasonDetail)?.kind===expected&&JSON.stringify(json(v.reasonDetail)?.evidence)===JSON.stringify(x)));
    });
  }
  if(e.kind==='C5C13216_CONFIRMED_EXHAUSTION_V3') {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    if(new Set(e.confirmedAborts.map((x:any)=>x.executionId)).size!==3 || new Set(e.confirmedAborts.map((x:any)=>x.transactionId)).size!==3)return false;
    return e.confirmedAborts.every((x:any,index:number)=>{
      const execution=index+1;
      if(x?.errorClass!=='APPLICATION_POSTGRES_TRANSACTION_ABORT'||x.category!=='APPLICATION_POSTGRES_ABORT_V3'||
        x.clientVersion!=='7.10.1'||x.runtime?.client!=='7.10.1'||x.runtime?.adapter!=='7.10.1'||x.runtime?.pg!=='8.16.3'||
        x.operationId!==row.settlementApprovalId||x.vendorId!==row.vendorId||x.attemptId!==row.id||x.execution!==execution||
        x.phase!=='COMPLETE_CANONICAL_TRANSACTION_REJECTED'||!['40001','40P01'].includes(x.sqlState)||
        !uuid.test(x.executionId)||!uuid.test(x.transactionId)||!uuid.test(x.connectionId)||
        !((x.databasePhase==='STATEMENT'&&x.closure==='ROLLED_BACK')||(x.databasePhase==='COMMIT'&&x.closure==='COMMIT_ABORTED')))return false;
      return row.events.some((v:any)=>v.id===`c5c13:slot:${row.id}:${execution}`&&v.outcome==='STARTED'&&v.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&
        json(v.reasonDetail)?.execution===execution&&json(v.reasonDetail)?.policyId===C5C13_POLICY.id) &&
        (execution===3||row.events.some((v:any)=>v.outcome==='STARTED'&&v.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'&&
          json(v.reasonDetail)?.kind==='C5C13216_CONFIRMED_CANONICAL_ABORT_V3'&&JSON.stringify(json(v.reasonDetail)?.evidence)===JSON.stringify(x)));
    });
  }
  if(e.kind!=='C5C1_3_1_CONFIRMED_EXHAUSTION_V2')return false;
  return e.confirmedAborts.every((x:any,index:number)=>{
    const execution=index+1;
    if(x?.errorClass!=='PrismaClientKnownRequestError'||x.clientVersion!=='6.19.3'||
      x.engineVersion!=='c2990dca591cba766e3b7ef5d9e8a84796e47ab7'||x.execution!==execution||
      x.phase!=='COMPLETE_CANONICAL_TRANSACTION_REJECTED')return false;
    if(!((x.prismaCode==='P2034'&&x.sqlState===null&&x.category==='PRISMA_P2034_TRANSACTION_ABORT')||
      (x.prismaCode==='P2010'&&x.sqlState==='40001'&&x.category==='RAW_POSTGRES_SERIALIZATION_ABORT')))return false;
    const slot=row.events.some((v:any)=>v.id===`c5c13:slot:${row.id}:${execution}`&&
      v.outcome==='STARTED'&&v.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1'&&
      json(v.reasonDetail)?.execution===execution&&json(v.reasonDetail)?.policyId===C5C13_POLICY.id);
    const retry=execution===3||row.events.some((v:any)=>v.outcome==='STARTED'&&v.reasonCode==='SERIALIZABLE_TRANSACTION_ROLLED_BACK'&&
      json(v.reasonDetail)?.kind==='C5C1_3_1_CONFIRMED_CANONICAL_ABORT_V2'&&
      JSON.stringify(json(v.reasonDetail)?.evidence)===JSON.stringify(x));
    return slot&&retry;
  });
}
/** Shared pure interpretation of the existing technical claim history; never grants authority. */
export function readTechnicalRecoveryChain(rows:any[],input:{vendorId:string;parentId:string;settlementApprovalId:string}) {
    if(!rows.length||rows.some(r=>r.vendorId!==input.vendorId||r.outcome==='STARTED'||r.outcome==='UNKNOWN'||r.outcome==='APPROVED'))return null;
    // Validate the entire automatic technical chain, never just TECHNICAL_FAILURE or latest timestamps.
    let parent=rows.find(r=>!r.events.some((e:any)=>['C5C13_DEFERRED_CLAIM_V1','INTERRUPTION_CONTINUATION_V1','MANAGED_HOLD_SUCCESSOR_V1'].includes(e.reasonCode??'')));
    if(!parent||rows.filter(r=>!r.events.some((e:any)=>['C5C13_DEFERRED_CLAIM_V1','INTERRUPTION_CONTINUATION_V1','MANAGED_HOLD_SUCCESSOR_V1'].includes(e.reasonCode??''))).length!==1)return null;
    const root=parent;let generation=0;const visited=new Set<string>();
    while(parent){
      if(visited.has(parent.id)||!(isSupportedExhaustion(parent)||(parent.id!==input.parentId&&isRetiredManagedInterruption(parent))))return null;
      visited.add(parent.id);
      if(parent.id===input.parentId)break;
      const next=rows.find(r=>r.id===technicalSuccessorId(parent!.id));if(!next)return null;
      const metadata=json(next.events.find((e:any)=>e.reasonCode==='C5C13_DEFERRED_CLAIM_V1')?.reasonDetail??null);
      generation++;
      const interruption=json(next.events.find((e:any)=>e.reasonCode==='INTERRUPTION_CONTINUATION_V1')?.reasonDetail??null);
      if(interruption){if(!isRetiredManagedInterruption(parent)||interruption.parentId!==parent.id||interruption.rootId!==root.id||interruption.attemptId!==next.id||interruption.vendorId!==input.vendorId||interruption.settlementApprovalId!==input.settlementApprovalId||interruption.allocatedSlots!==(generation+1)*3||interruption.replayPermission!==true)return null;}else if(metadata?.kind!=='C5C13_DEFERRED_CLAIM_V1'||metadata.parentId!==parent.id||metadata.rootId!==root.id||
        metadata.generation!==generation||metadata.vendorId!==input.vendorId||metadata.settlementApprovalId!==input.settlementApprovalId||
        metadata.reservedBudget!==3||JSON.stringify(metadata.policy)!==JSON.stringify(C5C13_POLICY))return null;
      parent=next;
    }
    if(!parent||parent.id!==input.parentId||visited.size!==rows.length)return null;
    return {root,parent,generation,ordered:[...visited].map(id=>rows.find(row=>row.id===id)!)};
}
/** Owner-approved numeric policy; historical protocol identities remain unchanged. */
async function recoverManagedExhaustion(input:{vendorId:string;settlementApprovalId:string;parentId:string}) {
  const claim=await prisma.$transaction(async tx=>{
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Vendor" WHERE "id"=${input.vendorId} FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SettlementApproval" WHERE "id"=${input.settlementApprovalId} FOR UPDATE`);
    const settlement=await tx.settlementApproval.findUnique({where:{id:input.settlementApprovalId}});
    if(!settlement||settlement.vendorId!==input.vendorId||settlement.status!=='DRAFT'||settlement.successfulAutoApprovalAttemptId)return null;
    const rows=await tx.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:input.settlementApprovalId},include:{events:true},orderBy:[{createdAt:'asc'},{id:'asc'}]});
    const interpreted=readTechnicalRecoveryChain(rows,input);if(!interpreted)return null;
    const {root,parent}=interpreted;let {generation}=interpreted;
    generation++;
    if(generation>C5C13_POLICY.maxDeferred||rows.length*3+3>C5C13_POLICY.totalBudget)return null;
    const due=technicalDueAt(parent as {id:string;completedAt:Date},generation);
    if(Date.now()<due.getTime()||Date.now()-root.completedAt!.getTime()>C5C13_POLICY.maxAgeMs)return null;
    // Readiness is an additional probe. Canonical S checks remain the actual financial authority.
    const ready=await assessSettlementApprovalReadiness(input.settlementApprovalId);
    if(ready?.vendorId!==input.vendorId||ready.status!=='DRAFT'||!ready.sourceValidation.evaluated||!ready.sourceValidation.ok)return null;
    const id=technicalSuccessorId(parent.id);
    const detail=JSON.stringify({kind:'C5C13_DEFERRED_CLAIM_V1',parentId:parent.id,rootId:root.id,generation,
      vendorId:input.vendorId,settlementApprovalId:input.settlementApprovalId,reservedBudget:3,dueAt:due.toISOString(),policy:C5C13_POLICY});
    await tx.settlementAutoApprovalAttempt.create({data:{id,settlementApprovalId:input.settlementApprovalId,vendorId:input.vendorId,actorId:ACTOR,
      events:{create:[{id:`c5c13:claim:${digest(id)}`,outcome:'STARTED',reasonCode:'C5C13_DEFERRED_CLAIM_V1',reasonDetail:detail}, (( {attemptId:_attempt,...event})=>event)(managedOwnerEvent(id,input.vendorId))]}}});
    requireExecutionOwner(input.vendorId);
    await assertPresentServerOwner(tx);
    return {attemptId:id,settlementApprovalId:input.settlementApprovalId,expectedVendorId:input.vendorId};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  if(!claim)return null;
  // Financial row locks are released; scoped session ownership continues through execution.
  try { await executeExistingAutomaticAttempt(claim); } catch { /* Reconcile exact durable outcome below; never manufacture success. */ }
  return reconcileAutomaticApprovalAttempt(claim);
}

/** Do not multiply the technical chain budget through existing hold successors. */
export async function technicalBudgetAllowsHoldSuccessor(settlementApprovalId: string): Promise<boolean> {
  const attempts = await prisma.settlementAutoApprovalAttempt.findMany({ where: { settlementApprovalId },
    select: { id: true, events: { select: { reasonCode: true } } } });
  if (!attempts.some(a => a.events.some(e => ['C5C13_DEFERRED_CLAIM_V1','INTERRUPTION_CONTINUATION_V1'].includes(e.reasonCode??'')))) return true;
  return (attempts.length + 1) * C5C13_POLICY.immediate <= C5C13_POLICY.totalBudget;
}

// C5C1.3.2.1.1 isolated experiment: outcome fencing only; never retry eligibility.
export type ExactAttemptRetirementResult = {
  classification: 'VERIFIED_SUCCESS' | 'INDEPENDENTLY_COMPLETED' | 'CANCELLED' | 'RETIRED' | 'UNRESOLVED';
  attemptId: string; markerId?: string; reason?: string;
};
export const exactAttemptRetirementMarkerId = (id: string) => `c5c13211:retire:${digest(id)}`;
const retirementFingerprint = (row: {
  id: string; settlementApprovalId: string; vendorId: string; actorId: string;
  outcome: string; reasonCode: string | null; reasonDetail: string | null;
  createdAt: Date; completedAt: Date | null;
}) => digest(JSON.stringify([row.id, row.settlementApprovalId, row.vendorId, row.actorId,
  row.outcome, row.reasonCode, row.reasonDetail, row.createdAt.toISOString(), row.completedAt?.toISOString() ?? null]));

/** Shared exact marker read; retirement never grants replay. */
export function isExactAttemptRetirement(old:any):boolean{
 const marker=old.events.find((e:any)=>e.id===exactAttemptRetirementMarkerId(old.id));if(!marker)return false;const m=json(marker.reasonDetail);
 return marker.reasonCode === 'EXACT_ATTEMPT_AUTHORITY_RETIRED_V1' && marker.outcome === 'TECHNICAL_FAILURE' &&
          m?.kind === 'C5C13211_EXACT_ATTEMPT_RETIRED_V1' && m.attemptId === old.id &&
          m.vendorId === old.vendorId && m.settlementApprovalId === old.settlementApprovalId &&
          m.terminalFingerprint === retirementFingerprint(old) && old.outcome === 'TECHNICAL_FAILURE' && m.replayPermission === false;
}

/** A successful return proves only committed exact-attempt retirement, not a retry grant. */
export async function retireExactAutomaticApprovalAttempt(input: {
  attemptId: string; settlementApprovalId: string; expectedVendorId: string;
}): Promise<ExactAttemptRetirementResult> {
  rejectStaleExecutionOwner();
  const unresolved = (reason: string): ExactAttemptRetirementResult => ({
    classification: 'UNRESOLVED', attemptId: input.attemptId, reason,
  });
  if ([input.attemptId, input.settlementApprovalId, input.expectedVendorId].some(v => !v?.trim() || v.length > 200)) {
    return unresolved('INVALID_EXACT_IDENTITY');
  }
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "Vendor" WHERE "id"=${input.expectedVendorId} FOR UPDATE`);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SettlementApproval" WHERE "id"=${input.settlementApprovalId} FOR UPDATE`);
      await tx.$queryRaw(Prisma.sql`SELECT "id" FROM "SettlementAutoApprovalAttempt" WHERE "id"=${input.attemptId} FOR UPDATE`);
      const header = await tx.settlementApproval.findUnique({where:{id:input.settlementApprovalId},include:{lines:true}});
      const old = await tx.settlementAutoApprovalAttempt.findUnique({where:{id:input.attemptId},include:{events:true}});
      if (!header || !old || header.vendorId !== input.expectedVendorId || old.vendorId !== input.expectedVendorId ||
          old.settlementApprovalId !== header.id || old.actorId !== ACTOR) return unresolved('EXACT_IDENTITY_MISMATCH');
      const historicallyApproved = header.status === 'APPROVED' || header.status === 'CANCELLED' && header.cancelledFromStatus === 'APPROVED';
      if (header.successfulAutoApprovalAttemptId === old.id) {
        if (!historicallyApproved || header.approvedBy !== ACTOR || !header.approvedAt || old.outcome !== 'APPROVED' ||
            old.events.filter(e => e.outcome === 'APPROVED' && e.reasonCode === 'CANONICAL_APPROVAL_COMMITTED').length !== 1) {
          return unresolved('SUCCESS_EVIDENCE_CONFLICT');
        }
        const ledgerIds = header.lines.map(l => l.financeLedgerEntryId);
        const ledgers = await tx.financeLedgerEntry.findMany({where:{id:{in:ledgerIds}},select:{id:true,vendorId:true}});
        if (ledgers.length !== new Set(ledgerIds).size || ledgers.some(l => l.vendorId !== header.vendorId)) return unresolved('SUCCESS_LINE_OWNERSHIP_CONFLICT');
        if (header.replacesSettlementApprovalId) {
          const frozen = (header.sourceSnapshotJson as {lateRefundLedgerIds?:unknown} | null)?.lateRefundLedgerIds;
          if (!Array.isArray(frozen) || !frozen.every(x => typeof x === 'string') || new Set(frozen).size !== frozen.length) return unresolved('REPLACEMENT_EVIDENCE_CONFLICT');
          const sources = await tx.settlementRefundAdjustment.findMany({where:{originalSettlementApprovalId:header.id,refundFinanceLedgerEntryId:{in:frozen}}});
          const evidence = await tx.refundEvidenceSnapshot.findMany({where:{refundFinanceLedgerEntryId:{in:frozen}}});
          if (sources.length !== frozen.length || sources.some(s => s.vendorId !== header.vendorId || s.originalAmountMinor <= 0 ||
              !evidence.some(e => e.refundFinanceLedgerEntryId === s.refundFinanceLedgerEntryId && e.refundRecordId === s.refundRecordId && e.historicalEconomicVendorId === s.vendorId))) return unresolved('REPLACEMENT_OBLIGATION_CONFLICT');
        }
        return {classification:'VERIFIED_SUCCESS',attemptId:old.id};
      }
      if (old.outcome === 'APPROVED') return unresolved('APPROVED_ATTEMPT_WITHOUT_EXACT_LINK');
      if (historicallyApproved) return {classification:'INDEPENDENTLY_COMPLETED',attemptId:old.id};
      if (header.status === 'CANCELLED') return {classification:'CANCELLED',attemptId:old.id};
      if (header.status !== 'DRAFT') return unresolved('UNSUPPORTED_SETTLEMENT_STATE');
      const markerId = exactAttemptRetirementMarkerId(old.id);
      const marker = old.events.find(e => e.id === markerId);
      if (marker) {
        return isExactAttemptRetirement(old)
          ? {classification:'RETIRED',attemptId:old.id,markerId} : unresolved('RETIREMENT_MARKER_CONFLICT');
      }
      if (!['STARTED','UNKNOWN','TECHNICAL_FAILURE'].includes(old.outcome)) return unresolved('UNSUPPORTED_ATTEMPT_STATE');
      const attempts = await tx.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:header.id},select:{id:true,vendorId:true}});
      if (attempts.some(a => a.vendorId !== header.vendorId)) return unresolved('CHAIN_IDENTITY_CONFLICT');
      // Even the terminal-history branch deliberately issues a real same-row UPDATE.
      // It preserves original terminal fields; a label/read alone is not the fence.
      const terminal = await tx.settlementAutoApprovalAttempt.update({where:{id:old.id},data: old.outcome === 'TECHNICAL_FAILURE'
        ? {outcome:'TECHNICAL_FAILURE'} : {outcome:'TECHNICAL_FAILURE',completedAt:new Date()}});
      await tx.settlementAutoApprovalAttemptEvent.create({data:{id:markerId,attemptId:old.id,outcome:'TECHNICAL_FAILURE',
        reasonCode:'EXACT_ATTEMPT_AUTHORITY_RETIRED_V1',reasonDetail:JSON.stringify({kind:'C5C13211_EXACT_ATTEMPT_RETIRED_V1',
          attemptId:old.id,settlementApprovalId:old.settlementApprovalId,vendorId:old.vendorId,
          rootId:json(old.events.find(e=>e.reasonCode==='C5C13_DEFERRED_CLAIM_V1'||e.reasonCode==='C5C13211_TEST_ONLY_SUCCESSOR_AUTHORITY')?.reasonDetail??null)?.rootId??old.id,
          parentId:json(old.events.find(e=>e.reasonCode==='C5C13_DEFERRED_CLAIM_V1'||e.reasonCode==='C5C13211_TEST_ONLY_SUCCESSOR_AUTHORITY')?.reasonDetail??null)?.parentId??null,
          managedOwnerDetailSHA256:old.events.find(e=>e.id==='c5c1331:managed:'+old.id)?.reasonDetail?digest(old.events.find(e=>e.id==='c5c1331:managed:'+old.id)!.reasonDetail!):null,
          priorOutcome:old.outcome,priorFingerprint:retirementFingerprint(old),terminalFingerprint:retirementFingerprint(terminal),
          knownAttemptIds:attempts.map(a=>a.id).sort(),allocatedSlotsAtObservation:attempts.length*C5C13_POLICY.immediate,
          authorizationEventIds:old.events.filter(e=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1').map(e=>e.id).sort(),
          replayPermission:false,meaning:'EXACT_OLD_AUTHORITY_RETIRED_NOT_ERROR_CLASSIFICATION'})}});
      rejectStaleExecutionOwner();
      await assertPresentServerOwner(tx);
      return {classification:'RETIRED',attemptId:old.id,markerId};
    },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
  } catch (error) {
    // Any rejection (including uncertain persistence) grants nothing. Exact marker
    // reconciliation requires a separately successful fresh barrier invocation.
    return unresolved(error instanceof Prisma.PrismaClientKnownRequestError ? `BARRIER_REJECTED_${error.code}` : 'BARRIER_OUTCOME_UNCONFIRMED');
  }
}

export async function recoverConfirmedExhaustion(input:{vendorId:string;settlementApprovalId:string;parentId:string}){return withExecutionOwner(input.vendorId,()=>recoverManagedExhaustion(input));}

/** Interruption is a separate owner-authorized continuation category, not a SQLSTATE. */
export async function recoverInterruptedManagedAttempt(input:{vendorId:string;settlementApprovalId:string;attemptId:string}){
 return withExecutionOwner(input.vendorId,async()=>{
 const old=await prisma.settlementAutoApprovalAttempt.findUnique({where:{id:input.attemptId},include:{events:true}});
 if(!old||old.vendorId!==input.vendorId||old.settlementApprovalId!==input.settlementApprovalId)return null;
 const managed=old.events.find(e=>e.id==='c5c1331:managed:'+old.id&&e.reasonCode==='MANAGED_EXECUTION_V1');
 const m=json(managed?.reasonDetail??null);
 if(!m||typeof m.ownerId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(m.ownerId)||!Number.isInteger(m.backendPid)||m.backendPid<=0||managed?.outcome!=='STARTED'||m?.kind!=='MANAGED_EXECUTION_V1'||m.attemptId!==old.id||m.vendorId!==input.vendorId||m.runtime!=='7.10.1/8.16.3')return null;
 // A mutable UNKNOWN row cannot erase an immutable known terminal failure.
 if(old.events.some(e=>['APPROVED','BLOCKED','TECHNICAL_FAILURE'].includes(e.outcome)&&e.reasonCode!=='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1'))return null;
 const marker=old.events.find(e=>e.id===exactAttemptRetirementMarkerId(old.id));
 if(!['STARTED','UNKNOWN'].includes(old.outcome)&&!(marker&&old.outcome==='TECHNICAL_FAILURE'&&['STARTED','UNKNOWN'].includes(json(marker.reasonDetail)?.priorOutcome)))return null;
 const retired=await retireExactAutomaticApprovalAttempt({attemptId:old.id,settlementApprovalId:input.settlementApprovalId,expectedVendorId:input.vendorId});
 if(retired.classification!=='RETIRED')return retired;
 const claim=await prisma.$transaction(async tx=>{
 await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${input.vendorId} FOR UPDATE`;
 await tx.$queryRaw`SELECT "id" FROM "SettlementApproval" WHERE "id"=${input.settlementApprovalId} FOR UPDATE`;
 requireExecutionOwner(input.vendorId);
 const header=await tx.settlementApproval.findUnique({where:{id:input.settlementApprovalId}});
 const unordered=await tx.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:input.settlementApprovalId},include:{events:true}});
 const rows=validateManagedInterruptionChain(unordered,input.vendorId,input.settlementApprovalId);
 if(!header||header.status!=='DRAFT'||header.vendorId!==input.vendorId||header.successfulAutoApprovalAttemptId||!rows||rows.length>=3||rows.some(r=>['STARTED','UNKNOWN','APPROVED'].includes(r.outcome)||(r.outcome==='BLOCKED'&&(r.id===old.id||!knownVendorHold(r)))))return null;
 const parent=rows.find(r=>r.id===old.id);if(!parent||!isRetiredManagedInterruption(parent)||!parent.events.some((e:any)=>e.id===retired.markerId))return null;
 if(rows[rows.length-1].id!==old.id)return null;
 const id=technicalSuccessorId(old.id),detail=JSON.stringify({kind:'INTERRUPTION_CONTINUATION_V1',rootId:rows[0].id,parentId:old.id,attemptId:id,vendorId:input.vendorId,settlementApprovalId:header.id,retirementMarkerId:retired.markerId,priorOwnerId:m.ownerId,allocatedSlots:(rows.length+1)*3,originalError:'UNAVAILABLE_NOT_CLASSIFIED',replayPermission:true});
 await tx.settlementAutoApprovalAttempt.create({data:{id,settlementApprovalId:header.id,vendorId:input.vendorId,actorId:ACTOR,events:{create:[(( {attemptId:_attempt,...event})=>event)(managedOwnerEvent(id,input.vendorId)),{id:'c5c1331:continuation:'+id,outcome:'STARTED',reasonCode:'INTERRUPTION_CONTINUATION_V1',reasonDetail:detail}]}}});
 requireExecutionOwner(input.vendorId);
 await assertPresentServerOwner(tx);
 return {attemptId:id,settlementApprovalId:header.id,expectedVendorId:input.vendorId};
 },{isolationLevel:'Serializable'});
 if(!claim)return null;try{await executeExistingAutomaticAttempt(claim);}catch{}return reconcileAutomaticApprovalAttempt(claim);
 });
}

export function isRetiredManagedInterruption(row:any):boolean{
 const managed=json(row.events.find((e:any)=>e.id==='c5c1331:managed:'+row.id&&e.reasonCode==='MANAGED_EXECUTION_V1')?.reasonDetail??null);
 const marker=row.events.find((e:any)=>e.id===exactAttemptRetirementMarkerId(row.id)&&e.reasonCode==='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1');const m=json(marker?.reasonDetail??null);
 if(managed?.protocol==='C5C1332_MANAGED_V2'&&m?.managedOwnerDetailSHA256!==digest(row.events.find((e:any)=>e.id==='c5c1331:managed:'+row.id)?.reasonDetail??''))return false;
 return !row.events.some((e:any)=>['APPROVED','BLOCKED','TECHNICAL_FAILURE'].includes(e.outcome)&&e.reasonCode!=='EXACT_ATTEMPT_AUTHORITY_RETIRED_V1')&&row.outcome==='TECHNICAL_FAILURE'&&managed?.kind==='MANAGED_EXECUTION_V1'&&managed.attemptId===row.id&&managed.vendorId===row.vendorId&&managed.runtime==='7.10.1/8.16.3'&&m?.kind==='C5C13211_EXACT_ATTEMPT_RETIRED_V1'&&m.attemptId===row.id&&m.vendorId===row.vendorId&&m.settlementApprovalId===row.settlementApprovalId&&m.replayPermission===false&&['STARTED','UNKNOWN'].includes(m.priorOutcome)&&m.terminalFingerprint===retirementFingerprint(row);
}

const managedHoldSuccessorId=(parentId:string)=>`recovery:${digest(parentId)}`;
export function knownVendorHold(row:any){
 const d=json(row.reasonDetail);return row.outcome==='BLOCKED'&&row.reasonCode?.split(',').includes('vendor_blocked_finance_hold_active')&&d?.kind==='VENDOR_BLOCKED_ALLOCATION_V1'&&Array.isArray(d.lines)&&d.lines.length>0&&row.events.some((e:any)=>e.outcome==='BLOCKED'&&e.reasonCode===row.reasonCode&&e.reasonDetail===row.reasonDetail);
}
export async function managedHoldClaim(tx:any,input:{attemptId:string;settlementApprovalId:string;expectedVendorId:string;parentId:string}){
 const rows=await tx.settlementAutoApprovalAttempt.findMany({where:{settlementApprovalId:input.settlementApprovalId},include:{events:true}});const prior=rows.filter((r:any)=>r.id!==input.attemptId),parent=prior.find((r:any)=>r.id===input.parentId);
 if(input.attemptId!==managedHoldSuccessorId(input.parentId)||!parent||!knownVendorHold(parent)||prior.some((r:any)=>r.vendorId!==input.expectedVendorId||['STARTED','UNKNOWN','APPROVED'].includes(r.outcome)))throw new Error('MANAGED_HOLD_CLAIM_CONFLICT');
 const roots=prior.filter((r:any)=>!r.events.some((e:any)=>['MANAGED_HOLD_SUCCESSOR_V1','INTERRUPTION_CONTINUATION_V1','C5C13_DEFERRED_CLAIM_V1'].includes(e.reasonCode)));
 const technicalChain=prior.some((r:any)=>r.events.some((e:any)=>['INTERRUPTION_CONTINUATION_V1','C5C13_DEFERRED_CLAIM_V1'].includes(e.reasonCode)));
 if(roots.length!==1||(technicalChain&&rows.length>3))throw new Error('MANAGED_HOLD_BUDGET_CONFLICT');
 return JSON.stringify({kind:'MANAGED_HOLD_SUCCESSOR_V1',parentId:parent.id,rootId:roots[0].id,attemptId:input.attemptId,vendorId:input.expectedVendorId,settlementApprovalId:input.settlementApprovalId,allocatedSlots:rows.length*3,replayPermission:true});
}

/** The claim uses this same reader; exported only for targeted evidence-corruption verification. */
export function validateManagedInterruptionChain(unordered:any[],vendorId:string,settlementId:string):any[]|null{
 if(!Array.isArray(unordered)||!unordered.length||unordered.length>3)return null;
 const kinds=['INTERRUPTION_CONTINUATION_V1','C5C13_DEFERRED_CLAIM_V1','MANAGED_HOLD_SUCCESSOR_V1'];
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
 for(const row of unordered){
  if(row.vendorId!==vendorId||row.settlementApprovalId!==settlementId||row.actorId!==ACTOR||!Array.isArray(row.events)||new Set(row.events.map((e:any)=>e.id)).size!==row.events.length)return null;
  if(row.events.some((e:any)=>e.attemptId!==row.id))return null;
  const managed=row.events.filter((e:any)=>e.id==='c5c1331:managed:'+row.id&&e.reasonCode==='MANAGED_EXECUTION_V1');if(managed.length!==1||managed[0].outcome!=='STARTED')return null;
  const m=json(managed[0].reasonDetail);if(m?.kind!=='MANAGED_EXECUTION_V1'||!uuid.test(m.ownerId)||!Number.isInteger(m.backendPid)||m.backendPid<=0||m.attemptId!==row.id||m.vendorId!==vendorId||m.runtime!=='7.10.1/8.16.3')return null;
  const slots=row.events.filter((e:any)=>e.reasonCode==='CANONICAL_EXECUTION_AUTHORIZED_V1');if(slots.length>3)return null;
  if(slots.some((e:any)=>{const a=json(e.reasonDetail);return e.outcome!=='STARTED'||!Number.isInteger(a?.execution)||a.execution<1||a.execution>3||a.policyId!==C5C13_POLICY.id||e.id!==`c5c13:slot:${row.id}:${a.execution}`;}))return null;
  if(row.outcome==='UNKNOWN'||row.outcome==='STARTED'){if(row.events.some((e:any)=>['TECHNICAL_FAILURE','BLOCKED','APPROVED'].includes(e.outcome)))return null;}
 }
 const roots=unordered.filter(r=>!r.events.some((e:any)=>kinds.includes(e.reasonCode)));if(roots.length!==1)return null;
 const rows=[roots[0]];
 while(rows.length<unordered.length){const parent=rows.at(-1),matches=unordered.filter(r=>r.id===technicalSuccessorId(parent.id)||r.id===managedHoldSuccessorId(parent.id));if(matches.length!==1||rows.includes(matches[0]))return null;rows.push(matches[0]);}
 for(let i=1;i<rows.length;i++){
  const row=rows[i],parent=rows[i-1],events=row.events.filter((e:any)=>kinds.includes(e.reasonCode));if(events.length!==1)return null;
  const event=events[0],c=json(event.reasonDetail);if(event.outcome!=='STARTED'||c?.kind!==event.reasonCode||c.parentId!==parent.id||c.rootId!==rows[0].id||c.vendorId!==vendorId||c.settlementApprovalId!==settlementId)return null;
  if(c.kind==='INTERRUPTION_CONTINUATION_V1'){
   const markerId=exactAttemptRetirementMarkerId(parent.id),m=json(parent.events.find((e:any)=>e.id==='c5c1331:managed:'+parent.id)?.reasonDetail??null);
   if(!isRetiredManagedInterruption(parent)||row.id!==technicalSuccessorId(parent.id)||event.id!=='c5c1331:continuation:'+row.id||c.attemptId!==row.id||c.retirementMarkerId!==markerId||c.priorOwnerId!==m?.ownerId||c.replayPermission!==true||c.allocatedSlots!==(i+1)*3||c.originalError!=='UNAVAILABLE_NOT_CLASSIFIED')return null;
  }else if(c.kind==='MANAGED_HOLD_SUCCESSOR_V1'){
   if(!knownVendorHold(parent)||row.id!==managedHoldSuccessorId(parent.id)||event.id!=='c5c1332:hold:'+row.id||c.attemptId!==row.id||c.replayPermission!==true||c.allocatedSlots!==(i+1)*3)return null;
  }else if(!isSupportedExhaustion(parent)||row.id!==technicalSuccessorId(parent.id)||c.generation!==i||c.reservedBudget!==3||JSON.stringify(c.policy)!==JSON.stringify(C5C13_POLICY))return null;
 }
 return rows;
}
