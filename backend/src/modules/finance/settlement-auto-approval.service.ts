import {assertPresentServerOwner,withExecutionOwner,rejectStaleExecutionOwner,requireExecutionOwner,managedOwnerEvent,appendManagedEvent} from './settlement-execution-ownership.js';
import { confirmedPostgresAbort, POSTGRES_AUTHORITY_RUNTIME } from '../../db/postgres-operation.js';
import { randomUUID } from 'node:crypto';
import { Prisma, SettlementAutoApprovalAttemptOutcome } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { approveSettlementApprovalAsTrustedSystem, getSettlementApproval,
  SettlementApprovalRevalidationError } from './settlement-approval.service.js';

const ACTOR = 'system:settlement_auto_approval';
type AttemptIdentity = { attemptId: string; settlementApprovalId: string; expectedVendorId: string };
export type AutoApprovalReconciliation = {
  attemptId: string;
  settlementApprovalId: string;
  vendorId: string;
  attemptOutcome: SettlementAutoApprovalAttemptOutcome;
  classification: 'VERIFIED_COMPLETED' | 'BLOCKED' | 'TECHNICAL_FAILURE' | 'UNKNOWN' | 'EVIDENCE_CONFLICT';
  reasonCode: string;
  settlementStatus: 'DRAFT' | 'APPROVED' | 'CANCELLED';
};

// Owner approved retention in C5C1_ADMIN_RECOVERY_HISTORY; deployment activation remains gated.
// Keep the historical wire ID and numeric values unchanged for evidence compatibility.
export const C5C13_POLICY = Object.freeze({ id: 'C5C1_3_EXPERIMENT_V1', immediate: 3,
  maxDeferred: 2, totalBudget: 9, firstDelayMs: 60000, multiplier: 2, jitterMs: 10000, maxAgeMs: 3600000 });

function assertIdentity(input: AttemptIdentity) {
  if (!input.attemptId?.trim() || !input.settlementApprovalId?.trim() || !input.expectedVendorId?.trim() ||
      input.attemptId.length > 128) {
    throw new Error('Automatic approval requires bounded exact attempt, settlement and vendor identities.');
  }
}

async function appendOutcome(input: AttemptIdentity, outcome: SettlementAutoApprovalAttemptOutcome,
  reasonCode: string, reasonDetail?: string) {
  await prisma.$transaction(async (tx) => {
    rejectStaleExecutionOwner();
    await assertPresentServerOwner(tx);
    const attempt = await tx.settlementAutoApprovalAttempt.findUnique({ where: { id: input.attemptId } });
    if (!attempt || attempt.settlementApprovalId !== input.settlementApprovalId ||
        attempt.vendorId !== input.expectedVendorId || attempt.actorId !== ACTOR) {
      throw new Error('Automatic approval attempt identity does not match.');
    }
    if (attempt.outcome === outcome && attempt.reasonCode === reasonCode) return;
    if (!['STARTED', 'UNKNOWN'].includes(attempt.outcome) || outcome === 'APPROVED') {
      throw new Error('Automatic approval attempt outcome transition is not permitted.');
    }
    await tx.settlementAutoApprovalAttempt.update({
      where: { id: input.attemptId },
      data: { outcome, reasonCode, reasonDetail: reasonDetail ?? null,
        completedAt: outcome === 'UNKNOWN' ? null : new Date() },
    });
    await tx.settlementAutoApprovalAttemptEvent.create({
      data: { attemptId: input.attemptId, outcome, reasonCode, reasonDetail: reasonDetail ?? null },
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

function vendorHoldBlockerEvidence(error: SettlementApprovalRevalidationError): string | undefined {
  const holds = error.reasons.filter((reason) => reason.code === 'vendor_blocked_finance_hold_active');
  if (!holds.length || holds.some((reason) => reason.details?.allocationStatus !== 'VENDOR_BLOCKED' ||
      typeof reason.details?.vendorAllocationId !== 'string' || !reason.details.vendorAllocationId)) return;
  const heldLines = new Set(holds.map((reason) => reason.settlementApprovalLineId));
  if (error.reasons.some((reason) => reason.code !== 'vendor_blocked_finance_hold_active' &&
      (reason.code !== 'settlement_row_not_eligible' || !heldLines.has(reason.settlementApprovalLineId)))) return;
  return JSON.stringify({ kind: 'VENDOR_BLOCKED_ALLOCATION_V1',
    lines: holds.map((reason) => ({ lineId: reason.settlementApprovalLineId,
      ledgerId: reason.financeLedgerEntryId, allocationId: reason.details!.vendorAllocationId }))
      .sort((a, b) => a.lineId.localeCompare(b.lineId)) });
}

/** Reconcile persisted authority; never authorizes or retries a financial approval. */
export async function reconcileAutomaticApprovalAttempt(input: AttemptIdentity): Promise<AutoApprovalReconciliation> {
  assertIdentity(input);
  const attempt = await prisma.settlementAutoApprovalAttempt.findUnique({ where: { id: input.attemptId } });
  if (!attempt || attempt.settlementApprovalId !== input.settlementApprovalId ||
      attempt.vendorId !== input.expectedVendorId || attempt.actorId !== ACTOR) {
    throw new Error('Automatic approval attempt identity does not match.');
  }
  const settlement = await prisma.settlementApproval.findUnique({
    where: { id: input.settlementApprovalId },
    select: { id: true, vendorId: true, status: true, cancelledFromStatus: true,
      approvedBy: true, approvedAt: true, successfulAutoApprovalAttemptId: true,
      replacesSettlementApprovalId: true, sourceSnapshotJson: true },
  });
  if (!settlement || settlement.vendorId !== input.expectedVendorId) {
    throw new Error('Automatic approval settlement ownership is unavailable.');
  }
  const result = (classification: AutoApprovalReconciliation['classification'], reasonCode: string): AutoApprovalReconciliation => ({
    attemptId: input.attemptId, settlementApprovalId: input.settlementApprovalId,
    vendorId: input.expectedVendorId, attemptOutcome: attempt.outcome,
    classification, reasonCode, settlementStatus: settlement.status,
  });
  const historicallyApproved = settlement.status === 'APPROVED' ||
    settlement.status === 'CANCELLED' && settlement.cancelledFromStatus === 'APPROVED';
  if (settlement.successfulAutoApprovalAttemptId === input.attemptId) {
    if (!historicallyApproved || settlement.approvedBy !== ACTOR || !settlement.approvedAt ||
        attempt.outcome !== 'APPROVED') return result('EVIDENCE_CONFLICT', 'SUCCESS_EVIDENCE_MISMATCH');
    if (settlement.replacesSettlementApprovalId) {
      const frozen = (settlement.sourceSnapshotJson as Record<string, unknown> | null)?.lateRefundLedgerIds;
      if (frozen !== undefined && (!Array.isArray(frozen) || !frozen.every((id) => typeof id === 'string'))) {
        return result('EVIDENCE_CONFLICT', 'REPLACEMENT_REFUND_EVIDENCE_MISSING');
      }
      const frozenIds = Array.isArray(frozen) ? frozen as string[] : [];
      const adjustments = await prisma.settlementRefundAdjustment.findMany({
        where: { originalSettlementApprovalId: settlement.id,
          refundFinanceLedgerEntryId: { in: frozenIds } },
        select: { refundFinanceLedgerEntryId: true, refundRecordId: true, vendorId: true,
          originalAmountMinor: true },
      });
      const snapshots = await prisma.refundEvidenceSnapshot.findMany({
        where: { refundFinanceLedgerEntryId: { in: frozenIds } },
        select: { refundFinanceLedgerEntryId: true, refundRecordId: true, historicalEconomicVendorId: true },
      });
      const evidence = new Map(snapshots.map((row) => [row.refundFinanceLedgerEntryId, row]));
      if (adjustments.length !== frozenIds.length || adjustments.some((row) =>
        row.vendorId !== settlement.vendorId || row.originalAmountMinor <= 0 ||
        evidence.get(row.refundFinanceLedgerEntryId)?.refundRecordId !== row.refundRecordId ||
        evidence.get(row.refundFinanceLedgerEntryId)?.historicalEconomicVendorId !== row.vendorId) ||
        new Set(adjustments.map((row) => row.refundFinanceLedgerEntryId)).size !== frozenIds.length) {
        return result('EVIDENCE_CONFLICT', 'REPLACEMENT_REFUND_OBLIGATION_MISMATCH');
      }
    }
    return result('VERIFIED_COMPLETED', settlement.status === 'CANCELLED' ?
      'APPROVED_THEN_CANCELLED' : 'EXACT_ATTEMPT_APPROVED');
  }
  if (attempt.outcome === 'APPROVED') return result('EVIDENCE_CONFLICT', 'APPROVED_ATTEMPT_LINK_MISSING');
  if (settlement.status === 'APPROVED' || settlement.status === 'CANCELLED') {
    const reasonCode = settlement.status === 'CANCELLED' ? 'SETTLEMENT_CANCELLED' :
      settlement.approvedBy === ACTOR ? 'APPROVED_BY_OTHER_SYSTEM_ATTEMPT' : 'APPROVED_BY_OTHER_ACTOR';
    if (attempt.outcome === 'STARTED' || attempt.outcome === 'UNKNOWN') {
      await appendOutcome(input, 'BLOCKED', reasonCode);
      return { ...result('BLOCKED', reasonCode), attemptOutcome: 'BLOCKED' };
    }
    return result('BLOCKED', reasonCode);
  }
  if (attempt.outcome === 'BLOCKED') return result('BLOCKED', attempt.reasonCode ?? 'CANONICAL_APPROVAL_BLOCKED');
  if (attempt.outcome === 'TECHNICAL_FAILURE') return result('TECHNICAL_FAILURE', attempt.reasonCode ?? 'TECHNICAL_FAILURE');
  return result('UNKNOWN', 'STARTED_OR_COMMIT_OUTCOME_UNCONFIRMED');
}

/** Only a rejection of the complete canonical transaction is eligible here. */
type NativeConfirmedCanonicalAbort = {
  errorClass: 'PrismaClientKnownRequestError'; prismaCode: 'P2034' | 'P2010';
  sqlState: '40001' | null; category: 'PRISMA_P2034_TRANSACTION_ABORT' | 'RAW_POSTGRES_SERIALIZATION_ABORT';
  clientVersion: string; engineVersion: string; phase: 'COMPLETE_CANONICAL_TRANSACTION_REJECTED';
  execution: number;
};
type DriverConfirmedCanonicalAbort = {
  errorClass: 'APPLICATION_POSTGRES_TRANSACTION_ABORT'; category: 'APPLICATION_POSTGRES_ABORT_V3' | 'APPLICATION_POSTGRES_HELPER_ABORT_V4';
  sqlState: string; clientVersion: string; runtime: typeof POSTGRES_AUTHORITY_RUNTIME;
  operationId: string; vendorId: string; attemptId: string; executionId: string;
  transactionId: string; connectionId: string; databasePhase: string; closure: string;
  phase: 'COMPLETE_CANONICAL_TRANSACTION_REJECTED'; execution: number;
  helper?: NonNullable<ReturnType<typeof confirmedPostgresAbort>>['helper'];
};
type ConfirmedCanonicalAbort = NativeConfirmedCanonicalAbort | DriverConfirmedCanonicalAbort;
function confirmedCanonicalAbort(error: unknown, execution: number, identity: AttemptIdentity): ConfirmedCanonicalAbort | null {
  const observed = confirmedPostgresAbort(error, 'settlement-approval');
  if (observed && observed.identity.operationId === identity.settlementApprovalId && observed.identity.attemptId === identity.attemptId &&
      observed.identity.vendorId === identity.expectedVendorId &&
      !(observed.sqlState === '40P01' && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2010')) {
    return { errorClass: 'APPLICATION_POSTGRES_TRANSACTION_ABORT',
      category: observed.helper ? 'APPLICATION_POSTGRES_HELPER_ABORT_V4' : 'APPLICATION_POSTGRES_ABORT_V3',
      sqlState: observed.sqlState!, clientVersion: POSTGRES_AUTHORITY_RUNTIME.client, runtime: POSTGRES_AUTHORITY_RUNTIME,
      operationId: identity.settlementApprovalId, vendorId: identity.expectedVendorId, attemptId: identity.attemptId,
      executionId: observed.executionId, transactionId: observed.transactionId, connectionId: observed.connectionId,
      databasePhase: observed.phase, closure: observed.closure,
      phase: 'COMPLETE_CANONICAL_TRANSACTION_REJECTED', execution, ...(observed.helper ? { helper: observed.helper } : {}) };
  }
  if (POSTGRES_AUTHORITY_RUNTIME.client !== '6.19.3' || !(error instanceof Prisma.PrismaClientKnownRequestError) || error.clientVersion !== '6.19.3') return null;
  if (error.code !== 'P2034' && !(error.code === 'P2010' && error.meta?.code === '40001')) return null;
  return { errorClass: 'PrismaClientKnownRequestError', prismaCode: error.code,
    sqlState: error.code === 'P2010' ? '40001' : null,
    category: error.code === 'P2034' ? 'PRISMA_P2034_TRANSACTION_ABORT' : 'RAW_POSTGRES_SERIALIZATION_ABORT',
    clientVersion: error.clientVersion, engineVersion: 'c2990dca591cba766e3b7ef5d9e8a84796e47ab7', // Verified experimental producer contract; not an error SQLSTATE.
    phase: 'COMPLETE_CANONICAL_TRANSACTION_REJECTED', execution };
}

/** Trusted backend-only entry point. No HTTP route or scheduler calls this service. */
async function approveSettlementDraftManaged(input: {
  settlementApprovalId: string;
  expectedVendorId: string;
  attemptId?: string;
  holdParentId?: string;
}) {
  const identity = { settlementApprovalId: input.settlementApprovalId,
    expectedVendorId: input.expectedVendorId, attemptId: input.attemptId ?? randomUUID() };
  assertIdentity(identity);
  requireExecutionOwner(identity.expectedVendorId);
  const settlement = await prisma.settlementApproval.findUnique({
    where: { id: identity.settlementApprovalId }, select: { vendorId: true },
  });
  if (!settlement || settlement.vendorId !== identity.expectedVendorId) {
    throw new Error('System settlement approval vendor identity does not match.');
  }
  try {
    await prisma.$transaction(async (tx) => {
      {await tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "id"=${identity.expectedVendorId} FOR UPDATE`;await tx.$queryRaw`SELECT "id" FROM "SettlementApproval" WHERE "id"=${identity.settlementApprovalId} FOR UPDATE`;}
      await assertPresentServerOwner(tx);
      await tx.settlementAutoApprovalAttempt.create({ data: {
        id: identity.attemptId, settlementApprovalId: identity.settlementApprovalId,
        vendorId: identity.expectedVendorId, actorId: ACTOR,
      } });
      if(input.holdParentId){
        const {managedHoldClaim}=await import('./settlement-auto-approval-technical-recovery.service.js');
        const detail=await managedHoldClaim(tx,{...identity,parentId:input.holdParentId});
        await tx.settlementAutoApprovalAttemptEvent.create({data:{id:'c5c1332:hold:'+identity.attemptId,attemptId:identity.attemptId,outcome:'STARTED',reasonCode:'MANAGED_HOLD_SUCCESSOR_V1',reasonDetail:detail}});
      }
      await tx.settlementAutoApprovalAttemptEvent.create({data:managedOwnerEvent(identity.attemptId,identity.expectedVendorId)});
      requireExecutionOwner(identity.expectedVendorId);
      await tx.settlementAutoApprovalAttemptEvent.create({ data: {
        attemptId: identity.attemptId, outcome: 'STARTED', reasonCode: 'ATTEMPT_CREATED',
      } });
      requireExecutionOwner(identity.expectedVendorId);
      await assertPresentServerOwner(tx);
    });
  } catch (error) {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    const previous = await reconcileAutomaticApprovalAttempt(identity);
    if (previous.classification === 'VERIFIED_COMPLETED' && previous.settlementStatus === 'APPROVED') {
      const approved = await getSettlementApproval(identity.settlementApprovalId);
      if (approved?.status === 'approved' && approved.approvedBy === ACTOR) return approved;
    }
    throw new Error(`Automatic approval attempt already exists: ${previous.classification}/${previous.reasonCode}.`);
  }
  return executeExistingAutomaticAttempt(identity);
}

/** Internal claim winner only. A durable execution-slot PK fences duplicate use. */
async function executeManagedAutomaticAttempt(identity: AttemptIdentity) {
  assertIdentity(identity);
  requireExecutionOwner(identity.expectedVendorId);
  const confirmedAborts: ConfirmedCanonicalAbort[] = [];
  let lastCanonicalFailure: unknown;
  try {
    // P2034 is PostgreSQL's rolled-back write conflict/deadlock outcome, not an
    // ambiguous commit acknowledgement. Revalidate in a fresh canonical
    // Serializable transaction under the same durable attempt identity.
    for (let retry = 0; ; retry += 1) {
        // A crash after authorization burns this slot. STARTED is never resumed blindly.
        try {
          await appendManagedEvent(identity, {
            id: `c5c13:slot:${identity.attemptId}:${retry + 1}`,
            attemptId: identity.attemptId, outcome: 'STARTED', reasonCode: 'CANONICAL_EXECUTION_AUTHORIZED_V1',
            reasonDetail: JSON.stringify({ execution: retry + 1, policyId: C5C13_POLICY.id }),
          });
        } catch (authorizationError) {
          if (authorizationError instanceof Prisma.PrismaClientKnownRequestError && authorizationError.code === 'P2002') {
            throw new Error('C5C13_EXECUTION_SLOT_ALREADY_OWNED');
          }
          throw authorizationError;
        }
      try {
        requireExecutionOwner(identity.expectedVendorId);
        return await approveSettlementApprovalAsTrustedSystem(identity);
      } catch (error) {
        lastCanonicalFailure = error;
        const abort = confirmedCanonicalAbort(error, retry + 1, identity);
        if (!abort) throw error;
        confirmedAborts.push(abort);
        // Reconcile before any retry; a persisted canonical success is never rerun.
        const persisted = await reconcileAutomaticApprovalAttempt(identity);
        if (persisted.classification === 'VERIFIED_COMPLETED' && persisted.settlementStatus === 'APPROVED') {
          const approved = await getSettlementApproval(identity.settlementApprovalId);
          if (approved?.status === 'approved' && approved.approvedBy === ACTOR) return approved;
        }
        if (abort.category === 'APPLICATION_POSTGRES_HELPER_ABORT_V4') {
          // A separate immutable receipt binds both observed transaction identities.
          // It records proof only; it is not another slot or replay authorization.
          await appendManagedEvent(identity, {
            id: `c5c13217:helper-abort:${identity.attemptId}:${retry + 1}`,
            attemptId: identity.attemptId, outcome: 'STARTED', reasonCode: 'CANONICAL_HELPER_ABORT_PROVEN_V4',
            reasonDetail: JSON.stringify({ kind: 'C5C13217_HELPER_ABORT_RECEIPT_V4', evidence: abort, replayPermission: false }),
          });
        }
        if (retry >= 2 || persisted.settlementStatus !== 'DRAFT' || persisted.attemptOutcome !== 'STARTED') throw error;
        const attempt = await prisma.settlementAutoApprovalAttempt.findUnique({
          where: { id: identity.attemptId }, select: { outcome: true, vendorId: true,
            settlementApprovalId: true, actorId: true },
        });
        if (attempt?.outcome !== 'STARTED' || attempt.vendorId !== identity.expectedVendorId ||
            attempt.settlementApprovalId !== identity.settlementApprovalId || attempt.actorId !== ACTOR) {
          throw error;
        }
        await appendManagedEvent(identity, {
          attemptId: identity.attemptId, outcome: 'STARTED',
          reasonCode: 'SERIALIZABLE_TRANSACTION_ROLLED_BACK',
          reasonDetail: JSON.stringify({ kind: abort.category === 'APPLICATION_POSTGRES_HELPER_ABORT_V4' ? 'C5C13217_CONFIRMED_CANONICAL_ABORT_V4' : abort.category === 'APPLICATION_POSTGRES_ABORT_V3' ? 'C5C13216_CONFIRMED_CANONICAL_ABORT_V3' : 'C5C1_3_1_CONFIRMED_CANONICAL_ABORT_V2', evidence: abort,
            phase: 'COMPLETE_CANONICAL_TRANSACTION_REJECTED', execution: retry + 1 }),
        });
      }
    }
  } catch (error) {
    // An ambiguous commit response cannot be treated as success without persisted evidence.
    try {
      const persisted = await reconcileAutomaticApprovalAttempt(identity);
      if (persisted.classification === 'VERIFIED_COMPLETED' && persisted.settlementStatus === 'APPROVED') {
        const approved = await getSettlementApproval(identity.settlementApprovalId);
        if (approved?.status === 'approved' && approved.approvedBy === ACTOR) return approved;
      }
      if (persisted.attemptOutcome === 'STARTED') {
        const technical = confirmedPostgresAbort(error, 'settlement-approval') !== null || error instanceof Prisma.PrismaClientKnownRequestError ||
          error instanceof Prisma.PrismaClientUnknownRequestError ||
          error instanceof Prisma.PrismaClientInitializationError;
        const blocked = !technical && (error instanceof SettlementApprovalRevalidationError ||
          error instanceof Error && /^(Only draft|Settlement approval monetary totals are inconsistent|Financial Correction|Replacement |System settlement approval)/.test(error.message));
        const outcome: SettlementAutoApprovalAttemptOutcome = technical ? 'TECHNICAL_FAILURE' :
          blocked ? 'BLOCKED' : 'UNKNOWN';
        const reasonCode = error instanceof SettlementApprovalRevalidationError ?
          error.reasons.map((reason) => reason.code).join(',').slice(0, 512) :
          technical ? 'DATABASE_TRANSACTION_FAILED' : blocked ? 'CANONICAL_APPROVAL_BLOCKED' : 'UNCLASSIFIED_FAILURE';
        const exhausted = technical && confirmedAborts.length === 3 && error === lastCanonicalFailure;
        await appendOutcome(identity, outcome, exhausted ? 'CONFIRMED_SERIALIZABLE_RETRY_EXHAUSTED_V1' : reasonCode,
          exhausted ? JSON.stringify({ kind: confirmedAborts.some(a => a.category === 'APPLICATION_POSTGRES_HELPER_ABORT_V4') ? 'C5C13217_CONFIRMED_EXHAUSTION_V4' : confirmedAborts.every(a => a.category === 'APPLICATION_POSTGRES_ABORT_V3') ? 'C5C13216_CONFIRMED_EXHAUSTION_V3' : 'C5C1_3_1_CONFIRMED_EXHAUSTION_V2', ...identity,
            recoveryPolicy: C5C13_POLICY, canonicalExecutions: 3, confirmedAborts, phase: 'COMPLETE_CANONICAL_TRANSACTION_REJECTED' }) :
          error instanceof SettlementApprovalRevalidationError ? vendorHoldBlockerEvidence(error) : undefined);
      }
    } catch {
      // Outage or conflict leaves STARTED for later explicit reconciliation.
    }
    throw error;
  }
}

export async function approveSettlementDraftInternally(input:{settlementApprovalId:string;expectedVendorId:string;attemptId?:string;holdParentId?:string}){return withExecutionOwner(input.expectedVendorId,()=>approveSettlementDraftManaged(input));}
export async function executeExistingAutomaticAttempt(identity:AttemptIdentity){return withExecutionOwner(identity.expectedVendorId,()=>executeManagedAutomaticAttempt(identity));}
