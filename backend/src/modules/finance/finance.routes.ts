import {prepareSettlementPayment, reviewSettlementPayment, cancelSettlementPayment, markSettlementPaymentPaid} from './settlement-payment.service.js';
import {FinanceHistoryQueryError} from './finance-history-pagination.service.js';
import {getPayoutHistoryPage} from './finance.service.js';
import {getRefundAdjustmentHistoryPage} from './settlement-refund-adjustment.service.js';
import {getDebtHistoryPage,getDebtHistoryEvent} from './vendor-balance.service.js';
import {getFinancePosition} from './finance-read-model.service.js';
import { recordPayoutPreparationFailure, parsePayoutFailureQuery, listPayoutPreparationFailures,
  getPayoutPreparationFailure, PayoutFailureQueryError, parsePayoutFailureResolution, resolvePayoutPreparationFailure } from './payout-preparation-failure.service.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  LegacyRefundFinanceArtifactType,
  LegacyRefundFinanceAttribution,
  LegacyRefundFinanceResolutionOutcome,
  LegacyRefundFinanceReviewStatus,
  RefundTerminalEvidenceResolutionOutcome,
  RefundTerminalEvidenceReviewStatus,
  SettlementCommissionInvoiceProvider,
  Prisma,
} from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import type { AppEnv } from '../../config/env.js';
import { createAuthMiddleware } from '../auth/auth.middleware.js';
import { createAuthService } from '../auth/auth.service.js';
import { requireVendorAccess } from '../vendor-access/vendor-access.middleware.js';
import { readAdminVendorTargetHeader, resolveAdminVendorTarget } from '../vendor-access/admin-vendor-target.service.js';
import {
  cancelPayoutBatch,
  getPayoutBatch,
  getPayoutOffsetObligationSummary,
  adminVendorFinancialProfileTargetExists,
  getAdminVendorFinancialProfile,
  getVendorFinanceDashboard,
  getVendorFinanceTransactionsPage,
  getVendorFinanceRecordById,
  FinanceTransactionsCursorError,
  type FinanceTransactionsReference,
  getVendorFinanceSummary,
  getVendorFinancialProfile,
  getVendorReturnFinanceRecords,
  listPayoutBatches,
  markPayoutBatchPaid,
  markPayoutBatchReview,
  markR1PayoutBatchPaid,
  markR1PayoutBatchReview,
  completeR1CashlessPayout,
  cancelR1ReviewPayoutBeforeEft,
  PayoutBatchTransitionRevalidationError,
  PayoutPreparationExhaustedError,
  upsertShipmentShippingCost,
  upsertVendorFinancialProfile,
} from './finance.service.js';
import { getVendorDebtHistory } from './vendor-balance.service.js';
import {
  applyBeforeSettlementFinancialCorrectionCredit,
  BeforeSettlementFinancialCorrectionError,
  getBeforeSettlementFinancialCorrectionCreditState,
} from './financial-correction-before-settlement-credit.service.js';
import {
  applyApprovedSettlementFinancialCorrectionCredit,
  ApprovedSettlementFinancialCorrectionCreditError,
  getApprovedSettlementFinancialCorrectionCreditState,
} from './financial-correction-approved-settlement-credit.service.js';
import {
  applyApprovedSettlementFinancialCorrectionDeduction,
  ApprovedSettlementFinancialCorrectionDeductionError,
  getApprovedSettlementFinancialCorrectionDeductionState,
} from './financial-correction-approved-settlement-deduction.service.js';
import {
  applyDraftPayoutFinancialCorrection,
  DraftPayoutFinancialCorrectionError,
  getDraftPayoutFinancialCorrectionState,
} from './financial-correction-draft-payout.service.js';
import {
  applyReviewPayoutFinancialCorrection,
  ReviewPayoutFinancialCorrectionError,
  getReviewPayoutFinancialCorrectionState,
} from './financial-correction-review-payout.service.js';
import {
  applyBeforeSettlementFinancialCorrectionDeduction,
  BeforeSettlementFinancialCorrectionError as BeforeSettlementDeductionError,
  getBeforeSettlementFinancialCorrectionDeductionState,
} from './financial-correction-before-settlement-deduction.service.js';
import { getFinanceEventBackfillPlan } from './finance-event-backfill-planner.service.js';
import { getFinanceEventRelinkPlan, relinkExistingFinanceEvents } from './finance-event-relink.service.js';
import {
  assessSettlementCancellationEligibility,
  assessSettlementApprovalReadiness,
  approveSettlementApproval,
  cancelSettlementApproval,
  createAdminManualDraftApproval,
  getSettlementApproval,
  getSettlementApprovalAudit,
  listSettlementApprovalsForVendor,
  listSettlementPeriodMetadata,
  getSettlementWorkflowCounts,
  previewMonetaryDraft,
  SettlementApprovalRevalidationError,
} from './settlement-approval.service.js';
import {
  AutoApprovalReviewQueryError,
  listAutoApprovalAttemptsForAdmin,
  listAutoApprovalAttemptEventsForAdmin,
  listAutoApprovalOperationalErrorsForAdmin,
} from './settlement-auto-approval-review.service.js';
import { previewSettlementLogoCommissionInvoice } from './settlement-commission-invoice-preview.service.js';
import {
  createPendingRecordFromImmutableRequestSnapshot,
  findBySettlementApproval as findSettlementCommissionInvoiceRecords,
  getSettlementCommissionInvoiceDiagnostics,
} from './settlement-commission-invoice-record.service.js';
import { executeSettlementLogoCommissionInvoiceCreate } from './settlement-logo-commission-invoice-create.service.js';
import {
  persistSettlementLogoSalesInvoiceSync,
  previewSettlementLogoOutgoingInvoiceSync,
} from './settlement-logo-outgoing-invoice-sync-preview.service.js';
import {
  backfillPendingRefundAdjustments,
  backfillExactRefundAdjustment,
  ExactRefundAdjustmentBackfillError,
  discoverRefundAdjustmentEligibility,
  previewCompleteRefundAdjustmentDiagnostics,
  RefundAdjustmentDiagnosticQueryError,
  previewPendingRefundAdjustmentApplication,
  previewRefundAdjustmentEligibility,
  type RefundAdjustmentRecommendedAction,
} from './settlement-refund-adjustment-eligibility-diagnostics.service.js';
import {
  getSettlementRefundAdjustmentDetail,
  listSettlementRefundAdjustments,
} from './settlement-refund-adjustment.service.js';
import {
  createAdminSettlementScheduleDrafts,
  getSettlementScheduleDryRun,
} from './settlement-schedule.service.js';
import {
  getSettlementScheduleAutoDraftJobStatus,
  listSettlementScheduleJobRuns, getSettlementScheduleJobRun, getSettlementScheduleJobEvidence, SettlementJobHistoryQueryError,
  runAdminSettlementScheduleAutoDraftJob,
  SettlementJobReportingPersistenceError,
} from './settlement-schedule-job.service.js';
import { assessCancelledScheduledSettlementReplacement } from './settlement-replacement-assessment.service.js';
import {
  createControlledSettlementReplacementDraft,
  SettlementReplacementNotEligibleError,
} from './settlement-replacement-writer.service.js';
import {
  acknowledgeFinanceIntegrityAlert,
  FinanceIntegrityAlertLifecycleError,
  type FinanceIntegrityAlertActionResult,
} from './finance-integrity-alert.service.js';
import {
  FinanceIntegrityScannerValidationError,
  rescanFinanceIntegrityAlert,
  resolveFinanceIntegrityAlertWithScannerValidation,
  runFinanceIntegrityScannerDiagnostics,
} from './finance-integrity-scanner.service.js';
import {
  getTransferRecoveryDiagnostics,
  TransferRecoveryDiagnosticsError,
} from './transfer-recovery-diagnostics.service.js';
import {
  retryFailedEconomicTransfer,
  EconomicTransferValidationError,
} from './economic-transfer.service.js';
import { resolvePagination } from '../../lib/pagination.js';
import { listAdminRefundReviews } from './admin-refund-review-projection.service.js';
import {
  FinancialCorrectionPreviewError,
  previewTerminalFinancialCorrection,
} from './financial-correction-preview.service.js';
import {
  acknowledgeZeroNetReconciliation,
  getZeroNetAcknowledgement,
  ZeroNetAcknowledgementError,
} from './financial-correction-zero-net-acknowledgement.service.js';
import {
  applyPaidFinancialCorrectionDebt,
  getPaidFinancialCorrectionState,
  PaidFinancialCorrectionError,
} from './financial-correction-paid-debt.service.js';
import {
  applyPaidFinancialCorrectionCredit,
  getPaidFinancialCorrectionCreditState,
} from './financial-correction-paid-credit.service.js';
import {
  acknowledgeAdminRefundReview,
  AdminRefundReviewLifecycleError,
  getAdminRefundReviewDetail,
  reopenAdminRefundReview,
  resolveAdminRefundReview,
} from './admin-refund-review-lifecycle.service.js';
import {
  acknowledgeAdminLegacyRefundReview,
  AdminLegacyRefundReviewError,
  getAdminLegacyRefundReviewDetail,
  reopenAdminLegacyRefundReview,
  resolveAdminLegacyRefundReview,
  syncLegacyRefundFinanceReviews,
} from './admin-legacy-refund-review.service.js';
import { withSlowEndpointTiming } from '../../lib/performance.js';
import { withDashboardRouteTiming } from '../../lib/dashboard-timing.js';
import type {
  MarkPayoutBatchPaidDto,
  ShippingCostInputDto,
  VendorFinancialProfileUpdateDto,
} from './finance.types.js';

const SUPPORTED_VENDOR_FINANCIAL_SHIPPING_MODES = new Set(['disabled', 'fixed', 'external_provider']);
const SUPPORTED_REFUND_ADJUSTMENT_RECOMMENDED_ACTIONS = new Set<RefundAdjustmentRecommendedAction>([
  'CREATE_PENDING_ADJUSTMENT',
  'ALREADY_HAS_ADJUSTMENT',
  'VENDOR_DEBT_REQUIRED',
  'NOT_AFTER_APPROVED_OR_INVOICED_SETTLEMENT',
  'MISSING_RELATED_SALE_LEDGER',
  'MISSING_APPROVED_SETTLEMENT_LINE',
  'MISSING_VENDOR_ALLOCATION',
  'ZERO_OR_INVALID_AMOUNT',
  'UNKNOWN',
]);
const REFUND_REVIEW_STATUSES = new Set(Object.values(RefundTerminalEvidenceReviewStatus));
const REFUND_REVIEW_RESOLUTION_OUTCOMES = new Set(Object.values(RefundTerminalEvidenceResolutionOutcome));
const LEGACY_REVIEW_STATUSES = new Set(Object.values(LegacyRefundFinanceReviewStatus));
const LEGACY_REVIEW_RESOLUTION_OUTCOMES = new Set(Object.values(LegacyRefundFinanceResolutionOutcome));
const LEGACY_REVIEW_ATTRIBUTIONS = new Set(Object.values(LegacyRefundFinanceAttribution));
const LEGACY_REVIEW_ARTIFACT_TYPES = new Set(Object.values(LegacyRefundFinanceArtifactType));

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateVendorFinancialShippingMode(body: unknown) {
  if (!isRecord(body) || !Object.prototype.hasOwnProperty.call(body, 'shippingMode')) {
    return { ok: true as const };
  }

  if (
    typeof body.shippingMode !== 'string' ||
    !SUPPORTED_VENDOR_FINANCIAL_SHIPPING_MODES.has(body.shippingMode)
  ) {
    return {
      ok: false as const,
      message: 'shippingMode must be disabled, fixed, or external_provider.',
    };
  }

  return { ok: true as const };
}

function readOptionalQueryString(query: unknown, key: string) {
  if (!isRecord(query)) {
    return null;
  }

  const value = query[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function readOptionalQueryNumber(query: unknown, key: string) {
  const value = readOptionalQueryString(query, key);
  if (!value) {
    return null;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error(`${key} must be a valid number.`);
  }
  return numeric;
}

function readOptionalBodyString(body: unknown, key: string) {
  if (!isRecord(body)) {
    return null;
  }

  const value = body[key];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function toFinanceIntegrityAlertActionDto(alert: FinanceIntegrityAlertActionResult) {
  return {
    id: alert.id,
    dedupeKey: alert.dedupeKey,
    severity: alert.severity,
    category: alert.category,
    reason: alert.reason,
    status: alert.status,
    vendorAllocationId: alert.vendorAllocationId,
    allocationEconomicTransferId: alert.allocationEconomicTransferId,
    acknowledgedAt: alert.acknowledgedAt?.toISOString() ?? null,
    acknowledgedByUserId: alert.acknowledgedByUserId,
    acknowledgmentNote: alert.acknowledgmentNote,
    resolvedAt: alert.resolvedAt?.toISOString() ?? null,
    resolvedByUserId: alert.resolvedByUserId,
    resolutionNote: alert.resolutionNote,
    resolutionValidationJson: alert.resolutionValidationJson ?? null,
    resolutionType: alert.resolutionType ?? null,
    detectedAt: alert.detectedAt.toISOString(),
    updatedAt: alert.updatedAt.toISOString(),
  };
}

function readOptionalBodyBoolean(body: unknown, key: string) {
  if (!isRecord(body)) {
    return null;
  }

  const value = body[key];
  return typeof value === 'boolean' ? value : null;
}

function readOptionalBodyNumber(body: unknown, key: string) {
  if (!isRecord(body) || !Object.prototype.hasOwnProperty.call(body, key)) {
    return null;
  }
  const value = body[key];
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    throw new Error(`${key} must be a valid number.`);
  }
  return numeric;
}

function readRefundReviewFreshness(body: unknown) {
  const expectedStatus = readOptionalBodyString(body, 'expectedStatus');
  const expectedUpdatedAt = readOptionalBodyString(body, 'expectedUpdatedAt');
  const expectedOccurrenceCount = readOptionalBodyNumber(body, 'expectedOccurrenceCount');
  if (!expectedStatus || !REFUND_REVIEW_STATUSES.has(expectedStatus as RefundTerminalEvidenceReviewStatus)) {
    throw new AdminRefundReviewLifecycleError('A valid expectedStatus value is required.', 400);
  }
  if (!expectedUpdatedAt || expectedOccurrenceCount === null) {
    throw new AdminRefundReviewLifecycleError('expectedUpdatedAt and expectedOccurrenceCount are required.', 400);
  }
  return {
    expectedStatus: expectedStatus as RefundTerminalEvidenceReviewStatus,
    expectedUpdatedAt,
    expectedOccurrenceCount,
  };
}

function readLegacyReviewFreshness(body: unknown) {
  const expectedStatus = readOptionalBodyString(body, 'expectedStatus');
  const expectedUpdatedAt = readOptionalBodyString(body, 'expectedUpdatedAt');
  const expectedOccurrenceCount = readOptionalBodyNumber(body, 'expectedOccurrenceCount');
  if (!expectedStatus || !LEGACY_REVIEW_STATUSES.has(expectedStatus as LegacyRefundFinanceReviewStatus)) {
    throw new AdminLegacyRefundReviewError('A valid expectedStatus value is required.', 400);
  }
  if (!expectedUpdatedAt || expectedOccurrenceCount === null) {
    throw new AdminLegacyRefundReviewError('expectedUpdatedAt and expectedOccurrenceCount are required.', 400);
  }
  return { expectedStatus: expectedStatus as LegacyRefundFinanceReviewStatus, expectedUpdatedAt, expectedOccurrenceCount };
}

function readOptionalBodyStringArray(body: unknown, key: string) {
  if (!isRecord(body)) {
    return [];
  }

  const value = body[key];
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(new Set(value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)));
}

function readOptionalBodyDate(body: unknown, key: string) {
  const value = readOptionalBodyString(body, key);
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`${key} must be a valid date.`);
  }
  return parsed;
}

function readOptionalCandidateScope(body: unknown) {
  const value = readOptionalBodyString(body, 'candidateScope');
  if (!value) {
    return null;
  }
  if (
    value !== 'vendor_wide' &&
    value !== 'date_range' &&
    value !== 'selected_orders' &&
    value !== 'selected_allocations'
  ) {
    throw new Error('candidateScope must be vendor_wide, date_range, selected_orders, or selected_allocations.');
  }
  return value;
}

async function committedPayment(id: string) {
  const batch = await getPayoutBatch(id);
  if (!batch?.compatiblePayment) throw new Error('Refresh the exact payment before taking another action.');
  return batch;
}

export function registerFinanceRoutes(app: FastifyInstance, env: AppEnv) {
  const authService = createAuthService(env);
  const authMiddleware = createAuthMiddleware(authService);

  const resolveFinanceReadVendor = async (request: Parameters<typeof requireVendorAccess>[0], reply: FastifyReply) => {
    if (request.authUser?.role !== 'admin') return requireVendorAccess(request, reply);

    const result = await resolveAdminVendorTarget(request, readAdminVendorTargetHeader(request));
    if (!result.ok) return reply.code(result.code).send({ message: result.message });
    request.vendorContext = {
      vendorId: result.vendor.id,
      vendorName: result.vendor.name,
      vendorStatus: result.vendor.status,
      role: result.actor.role,
      accessScope: 'admin',
    };
  };

  // WP5 observations only; never payment execution authority.
  for (const path of ['/finance/payments', '/finance/payments/:id']) app.get(path, {
    preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor],
  }, async (request, reply) => {
    const vendorId = request.vendorContext?.vendorId;
    if (!vendorId) return reply.code(400).send({message:'Vendor context required.'});
    const scope = {vendorId, audience:request.authUser!.role==='admin'?'ADMIN' as const:'VENDOR' as const};
    const id = (request.params as {id?:string}).id;
    const readers = await import('./finance-read-model.service.js');
    try {
      if (id) {
        if (Object.keys(request.query as object).length) return reply.code(400).send({message:'Payment detail accepts no query override.'});
        const detail = await readers.getPaymentEvidence(scope,id);
        return detail ?? reply.code(404).send({message:'Payment not found.'});
      }
      return await readers.getPaymentRegistry(scope,request.authUser!.id,request.query);
    } catch (error) {
      if (error instanceof FinanceHistoryQueryError) return reply.code(400).send({message:error.message});
      if (error instanceof Error && error.message.startsWith('PAYMENT_EVIDENCE_')) return reply.code(409).send({message:'Related payment evidence ownership, membership or amount is inconsistent.'});
      throw error;
    }
  });

  // WP1 GET observations only. Target payment mutations remain unregistered.
  app.get('/finance/position', {
    preHandler:[authMiddleware.authenticateRequest,resolveFinanceReadVendor],
  }, async(request,reply)=>{
    const query=request.query as Record<string,unknown>;
    if(Object.keys(query).length) return reply.code(400).send({message:'Current position accepts no activity filters or Vendor override.'});
    const vendorId=request.vendorContext?.vendorId;
    if(!vendorId)return reply.code(400).send({message:'Vendor context could not be resolved.'});
    return getFinancePosition({audience:request.authUser?.role==='admin'?'ADMIN':'VENDOR',vendorId});
  });
  for(const path of ['/finance/obligations','/finance/obligations/:type/:id'])app.get(path,{preHandler:[authMiddleware.authenticateRequest,resolveFinanceReadVendor]},async(request,reply)=>{
    if((request.params as {type?:string}).type&&Object.keys(request.query as object).length)return reply.code(400).send({message:'Source detail accepts no query override.'});
    const vendorId=request.vendorContext?.vendorId;if(!vendorId)return reply.code(400).send({message:'Vendor context required.'});
    const {getFinancialSourceHistory,isFinancialSourceType,FinanceRegistryQueryError}=await import('./finance-read-model.service.js');const params=request.params as {type?:string;id?:string};
    if(params.type&&!isFinancialSourceType(params.type))return reply.code(400).send({message:'Unsupported financial source type.'});
    try{const data=await getFinancialSourceHistory({audience:request.authUser?.role==='admin'?'ADMIN':'VENDOR',vendorId},params.type&&params.id?{type:params.type as import('./finance.types.js').FinancialSourceType,id:params.id}:undefined,{query:request.query,actorId:request.authUser!.id});if(!data)return reply.code(404).send({message:'Financial source not found.'});return data;}
    catch(e){if(e instanceof FinanceRegistryQueryError)return reply.code(400).send({message:e.message});if(e instanceof Error&&e.message.startsWith('FINANCIAL_SOURCE_RELATED_'))return reply.code(409).send({message:'Related financial evidence ownership or identity is inconsistent.'});throw e;}
  });
  app.get('/finance/settlements', {preHandler:[authMiddleware.authenticateRequest,resolveFinanceReadVendor]},async(request,reply)=>{
    const vendorId=request.vendorContext?.vendorId;if(!vendorId)return reply.code(400).send({message:'Vendor context required.'});
    const {getSettlementRegistry,FinanceRegistryQueryError}=await import('./finance-read-model.service.js');try{return await getSettlementRegistry({audience:request.authUser?.role==='admin'?'ADMIN':'VENDOR',vendorId},{query:request.query,actorId:request.authUser!.id});}catch(e){if(e instanceof FinanceRegistryQueryError)return reply.code(400).send({message:e.message});throw e;}
  });
  app.get('/finance/settlements/:id', {preHandler:[authMiddleware.authenticateRequest,resolveFinanceReadVendor]},async(request,reply)=>{
    if(Object.keys(request.query as object).length)return reply.code(400).send({message:'Settlement detail accepts no Vendor override.'});
    const vendorId=request.vendorContext?.vendorId;if(!vendorId)return reply.code(400).send({message:'Vendor context required.'});
    const {getSettlementOrderDetail}=await import('./finance-read-model.service.js');const detail=await getSettlementOrderDetail({audience:request.authUser?.role==='admin'?'ADMIN':'VENDOR',vendorId},(request.params as {id:string}).id);
    if(!detail)return reply.code(404).send({message:'Settlement not found.'});return detail;
  });
  app.get('/admin/finance/position', {preHandler:[authMiddleware.authenticateRequest]},async(request,reply)=>{
    if(request.authUser?.role!=='admin')return reply.code(403).send({message:'Admin access required.'});
    const query=request.query as Record<string,unknown>;
    if(Object.keys(query).some(k=>k!=='vendorId') || (query.vendorId!==undefined&&(typeof query.vendorId!=='string'||!query.vendorId.trim())))
      return reply.code(400).send({message:'Only an optional explicit vendorId is supported.'});
    const vendorId=typeof query.vendorId==='string'?query.vendorId:null;
    if(vendorId&&!await prisma.vendor.findUnique({where:{id:vendorId},select:{id:true}}))return reply.code(404).send({message:'Vendor not found.'});
    return getFinancePosition({audience:'ADMIN',vendorId});
  });

  app.get(
    '/finance/summary',
    {
      preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor],
    },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) {
        return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      }

      return withDashboardRouteTiming('GET /finance/summary', () =>
        withSlowEndpointTiming('GET /finance/summary', () => getVendorFinanceSummary(vendorId)),
      );
    },
  );

  app.get(
    '/finance/profile',
    {
      preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor],
    },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) {
        return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      }

      return withDashboardRouteTiming('GET /finance/profile', () =>
        withSlowEndpointTiming('GET /finance/profile', () => getVendorFinancialProfile(vendorId)),
      );
    },
  );

  app.get(
    '/finance/return-records',
    {
      preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor],
    },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) {
        return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      }

      const shopifyRefundId = readOptionalQueryString(request.query, 'shopifyRefundId');
      const shopifyOrderNumber = readOptionalQueryString(request.query, 'shopifyOrderNumber');

      return withDashboardRouteTiming('GET /finance/return-records', () =>
        withSlowEndpointTiming('GET /finance/return-records', () =>
          getVendorReturnFinanceRecords(vendorId, { shopifyRefundId, shopifyOrderNumber }),
        ),
      );
    },
  );

  app.get('/finance/vendor-debt-history/:id',{preHandler:[authMiddleware.authenticateRequest,resolveFinanceReadVendor]},async(request,reply)=>{
    const vendorId=request.vendorContext?.vendorId;if(!vendorId)return reply.code(400).send({message:'Vendor context required.'});if(Object.keys((request.query??{})as object).length)return reply.code(400).send({message:'Exact event query is not supported.'});const data=await getDebtHistoryEvent({actorId:request.authUser!.id,audience:request.authUser!.role==='admin'?'ADMIN':'VENDOR',vendorId},(request.params as {id:string}).id);return data??reply.code(404).send({message:'Debt event not found.'});
  });

  app.get(
    '/finance/vendor-debt-history',
    {
      preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor],
    },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) {
        return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      }

      if((request.query as Record<string,unknown>)?.pagination!==undefined){const view=(request.query as Record<string,unknown>).view;if(view!=='events'&&view!=='offsets')return reply.code(400).send({message:'Invalid history view.'});try{return await getDebtHistoryPage({actorId:request.authUser!.id,audience:request.authUser!.role==='admin'?'ADMIN':'VENDOR',vendorId},request.query,view);}catch(e){if(e instanceof FinanceHistoryQueryError)return reply.code(400).send({message:e.message});throw e;}}
      return withDashboardRouteTiming('GET /finance/vendor-debt-history', () =>
        withSlowEndpointTiming('GET /finance/vendor-debt-history', () => getVendorDebtHistory(vendorId, 'TRY')),
      );
    },
  );

  app.get(
    '/finance/payout-offset-obligations',
    { preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor] },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      return getPayoutOffsetObligationSummary(vendorId);
    },
  );

  app.get(
    '/finance/transactions',
    { preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor] },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      const query = request.query;
      if (!isRecord(query) || Object.values(query).some((value) => typeof value !== 'string' || value.length > 4096)) {
        return reply.code(400).send({ message: 'Invalid Finance Transactions query.' });
      }
      const search = readOptionalQueryString(query, 'search') ?? '';
      const status = readOptionalQueryString(query, 'status') ?? 'all';
      const category = readOptionalQueryString(query, 'category') ?? 'all';
      const workflow = readOptionalQueryString(query, 'workflow') ?? 'all';
      const cursor = readOptionalQueryString(query, 'cursor') ?? undefined;
      const referenceKeys = ['localOrderId', 'sourceShopifyOrderId', 'refundRecordId', 'sourceShopifyRefundId'] as const;
      const suppliedReferences = referenceKeys.filter((key) => Object.prototype.hasOwnProperty.call(query, key));
      if (suppliedReferences.length > 1) {
        return reply.code(400).send({ message: 'Specify one Finance reference type.' });
      }
      const referenceKey = suppliedReferences[0];
      const referenceId = referenceKey ? readOptionalQueryString(query, referenceKey) : null;
      if (referenceKey && (!referenceId || referenceId.length > 200)) {
        return reply.code(400).send({ message: 'Invalid Finance reference.' });
      }
      const reference: FinanceTransactionsReference | undefined = referenceKey && referenceId
        ? { type: referenceKey, id: referenceId } : undefined;
      let legacyReferences: import('./financePresentation.js').FinanceLegacyReference[] | undefined;
      if (Object.prototype.hasOwnProperty.call(query, 'legacyReferences')) {
        try {
          const parsed: unknown = JSON.parse(String(query.legacyReferences));
          if (reference || !Array.isArray(parsed) || !parsed.length || parsed.some((item) =>
            !isRecord(item) || Object.keys(item).some(key => !['type', 'value'].includes(key)) ||
            !['ledger', 'refund', 'order', 'shopifyOrder'].includes(String(item.type)) ||
            typeof item.value !== 'string' || !item.value.trim() || item.value.length > 200)) throw new Error('Invalid aliases');
          legacyReferences = parsed;
        } catch { return reply.code(400).send({ message: 'Invalid legacy Finance references.' }); }
      }
      if (search.length > 200 || status.length > 100 || !['all', 'Payout', 'Refund', 'Invoice', 'Adjustment'].includes(category) ||
          !['all', 'settlement-review'].includes(workflow)) {
        return reply.code(400).send({ message: 'Invalid Finance Transactions filters.' });
      }
      try {
        return await getVendorFinanceTransactionsPage(vendorId, {
          search, status, category, workflow, cursor, reference, legacyReferences,
          createdFrom: readOptionalQueryString(query, 'createdFrom') ?? undefined, createdBefore: readOptionalQueryString(query, 'createdBefore') ?? undefined,
          audience: request.authUser?.role === 'admin' ? 'admin' : 'vendor',
          vendorName: request.vendorContext?.vendorName ?? vendorId,
        });
      } catch (error) {
        if (error instanceof FinanceTransactionsCursorError) return reply.code(400).send({ message: error.message });
        throw error;
      }
    },
  );

  app.get<{ Params: { ledgerId: string } }>(
    '/finance/transactions/:ledgerId',
    { preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor] },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      const ledgerId = request.params.ledgerId;
      if (!ledgerId || ledgerId.length > 200) return reply.code(400).send({ message: 'Invalid Finance ledger ID.' });
      const record = await getVendorFinanceRecordById(vendorId, ledgerId);
      if (!record) return reply.code(404).send({ message: 'Finance transaction not found.' });
      return { vendorId, record };
    },
  );

  app.get(
    '/finance',
    {
      preHandler: [authMiddleware.authenticateRequest, resolveFinanceReadVendor],
    },
    async (request, reply) => {
      const vendorId = request.vendorContext?.vendorId;
      if (!vendorId) {
        return reply.code(400).send({ message: 'Vendor context could not be resolved.' });
      }

      return withDashboardRouteTiming('GET /finance', () =>
        withSlowEndpointTiming('GET /finance', () => getVendorFinanceDashboard(vendorId, resolvePagination(request.query))),
      );
    },
  );

  app.get(
    '/admin/finance/events/backfill-plan',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      return getFinanceEventBackfillPlan();
    },
  );

  app.get(
    '/admin/finance/events/relink-plan',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      return getFinanceEventRelinkPlan();
    },
  );

  app.post(
    '/admin/finance-integrity/scan',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const vendorAllocationId = readOptionalBodyString(request.body, 'vendorAllocationId');
      const allocationEconomicTransferId = readOptionalBodyString(request.body, 'allocationEconomicTransferId');
      const dryRun = readOptionalBodyBoolean(request.body, 'dryRun') ?? true;

      try {
        return await runFinanceIntegrityScannerDiagnostics({
          vendorAllocationId,
          allocationEconomicTransferId,
          dryRun,
        });
      } catch (error) {
        const statusCode = error instanceof FinanceIntegrityScannerValidationError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : 'Finance integrity scan could not be completed.';
        return reply.code(statusCode).send({
          ok: false,
          dryRun,
          writesPerformed: false,
          message,
        });
      }
    },
  );

  app.get(
    '/admin/finance-integrity/transfers/:transferId/diagnostics',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { transferId } = request.params as { transferId?: string };
      const normalizedTransferId = transferId?.trim();
      if (!normalizedTransferId) {
        return reply.code(400).send({
          ok: false,
          message: 'Economic transfer id is required.',
        });
      }

      try {
        return await getTransferRecoveryDiagnostics({
          allocationEconomicTransferId: normalizedTransferId,
        });
      } catch (error) {
        const statusCode = error instanceof TransferRecoveryDiagnosticsError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : 'Transfer recovery diagnostics could not be loaded.';
        return reply.code(statusCode).send({
          ok: false,
          message,
        });
      }
    },
  );

  app.post(
    '/admin/finance-integrity/transfers/:transferId/retry',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { transferId } = request.params as { transferId?: string };
      const normalizedTransferId = transferId?.trim();
      if (!normalizedTransferId) {
        return reply.code(400).send({
          ok: false,
          message: 'Economic transfer id is required.',
        });
      }
      if (!isRecord(request.body) || request.body.confirmRetry !== true) {
        return reply.code(400).send({
          ok: false,
          message: 'confirmRetry must be true to retry economic transfers.',
        });
      }

      const note = readOptionalBodyString(request.body, 'note');
      if (!note) {
        return reply.code(400).send({
          ok: false,
          message: 'Retry note is required.',
        });
      }
      if (note.length > 1000) {
        return reply.code(400).send({
          ok: false,
          message: 'Retry note must be 1000 characters or fewer.',
        });
      }

      try {
        const result = await retryFailedEconomicTransfer({
          transferId: normalizedTransferId,
          note,
          confirmRetry: true,
          adminUserId: request.authUser?.id ?? null,
        });
        return {
          ok: true,
          ...result,
        };
      } catch (error) {
        const statusCode = error instanceof EconomicTransferValidationError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : 'Economic transfer retry could not be completed.';
        return reply.code(statusCode).send({
          ok: false,
          message,
        });
      }
    },
  );

  app.post(
    '/admin/finance-integrity/alerts/:alertId/acknowledge',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { alertId } = request.params as { alertId: string };
      const note = readOptionalBodyString(request.body, 'note');
      if (!note) {
        return reply.code(400).send({
          ok: false,
          message: 'Acknowledgment note is required.',
        });
      }
      if (note.length > 500) {
        return reply.code(400).send({
          ok: false,
          message: 'Acknowledgment note must be 500 characters or fewer.',
        });
      }

      try {
        const alert = await acknowledgeFinanceIntegrityAlert({
          alertId,
          note,
          acknowledgedByUserId: request.authUser?.id ?? null,
        });
        return {
          ok: true,
          alert: toFinanceIntegrityAlertActionDto(alert),
        };
      } catch (error) {
        const statusCode = error instanceof FinanceIntegrityAlertLifecycleError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : 'Finance integrity alert could not be acknowledged.';
        return reply.code(statusCode).send({
          ok: false,
          message,
        });
      }
    },
  );

  app.post(
    '/admin/finance-integrity/alerts/:alertId/rescan',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { alertId } = request.params as { alertId: string };
      // Alert lifecycle rescans are forced read-only so scanner dedupe cannot mutate alert status.
      const dryRun = true;

      try {
        return await rescanFinanceIntegrityAlert({
          alertId,
          dryRun,
        });
      } catch (error) {
        const statusCode = error instanceof FinanceIntegrityScannerValidationError ? error.statusCode : 400;
        const message = error instanceof Error ? error.message : 'Finance integrity alert could not be rescanned.';
        return reply.code(statusCode).send({
          ok: false,
          alertId,
          dryRun,
          writesPerformed: false,
          message,
        });
      }
    },
  );

  app.post(
    '/admin/finance-integrity/alerts/:alertId/resolve',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      if (!isRecord(request.body) || request.body.confirmResolve !== true) {
        return reply.code(400).send({
          ok: false,
          message: 'confirmResolve must be true to resolve finance integrity alerts.',
        });
      }

      const { alertId } = request.params as { alertId: string };
      const note = readOptionalBodyString(request.body, 'note');
      if (!note) {
        return reply.code(400).send({
          ok: false,
          message: 'Resolution note is required.',
        });
      }
      if (note.length > 500) {
        return reply.code(400).send({
          ok: false,
          message: 'Resolution note must be 500 characters or fewer.',
        });
      }

      try {
        const alert = await resolveFinanceIntegrityAlertWithScannerValidation({
          alertId,
          note,
          resolvedByUserId: request.authUser?.id ?? null,
        });
        return {
          ok: true,
          alert: toFinanceIntegrityAlertActionDto(alert),
        };
      } catch (error) {
        const statusCode = error instanceof FinanceIntegrityAlertLifecycleError ||
          error instanceof FinanceIntegrityScannerValidationError
          ? error.statusCode
          : 400;
        const message = error instanceof Error ? error.message : 'Finance integrity alert could not be resolved.';
        return reply.code(statusCode).send({
          ok: false,
          message,
        });
      }
    },
  );

  app.post(
    '/admin/finance/events/relink-existing',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      if (!isRecord(request.body) || request.body.confirmRelink !== true) {
        return reply.code(400).send({
          message: 'confirmRelink must be true to relink existing FinanceEvent rows.',
          writesPerformed: false,
        });
      }

      return relinkExistingFinanceEvents();
    },
  );

  app.get(
    '/admin/vendors/:vendorId/financial-profile',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { vendorId } = request.params as { vendorId: string };
      if (!(await adminVendorFinancialProfileTargetExists(vendorId))) {
        return reply.code(404).send({ message: 'Vendor could not be found.' });
      }
      return getAdminVendorFinancialProfile(vendorId);
    },
  );

  app.put(
    '/admin/vendors/:vendorId/financial-profile',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { vendorId } = request.params as { vendorId: string };
      try {
        const shippingModeValidation = validateVendorFinancialShippingMode(request.body);
        if (!shippingModeValidation.ok) {
          return reply.code(400).send({ message: shippingModeValidation.message });
        }

        return await upsertVendorFinancialProfile(vendorId, (request.body ?? {}) as VendorFinancialProfileUpdateDto, {
          actor: {
            userId: request.authUser?.id ?? null,
            email: request.authUser?.email ?? null,
          },
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Vendor financial profile could not be saved.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.get(
    '/admin/finance/r1-payout-status',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      return { enabled: env.R1_PAYOUT_ADMIN_ENABLED === true };
    },
  );

  app.get(
    '/admin/finance/r1-payout-obligations/:vendorId',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { vendorId } = request.params as { vendorId: string };
      return getPayoutOffsetObligationSummary(vendorId);
    },
  );

  app.get(
    '/admin/payout-batches',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const vendorId = typeof (request.query as { vendorId?: unknown }).vendorId === 'string'
        ? (request.query as { vendorId: string }).vendorId
        : undefined;
      if((request.query as Record<string,unknown>)?.pagination!==undefined){if(!vendorId)return reply.code(400).send({message:'Selected Vendor required.'});try{return await getPayoutHistoryPage({actorId:request.authUser!.id,audience:'ADMIN',vendorId},request.query);}catch(e){if(e instanceof FinanceHistoryQueryError)return reply.code(400).send({message:e.message});throw e;}}
      return listPayoutBatches(vendorId);
    },
  );

  app.get('/admin/payout-preparation-failures', {
    preHandler: [authMiddleware.authenticateRequest],
  }, async (request, reply) => {
    if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
    try { return await listPayoutPreparationFailures(parsePayoutFailureQuery(request.query)); }
    catch (error) {
      if (error instanceof PayoutFailureQueryError) return reply.code(400).send({ message: error.message });
      throw error;
    }
  });

  app.get('/admin/payout-preparation-failures/:id', {
    preHandler: [authMiddleware.authenticateRequest],
  }, async (request, reply) => {
    if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
    try {
      const query = parsePayoutFailureQuery(request.query);
      if (query.cursor || (request.query as Record<string, unknown>).limit !== undefined) {
        throw new PayoutFailureQueryError('Invalid detail query.');
      }
      const result = await getPayoutPreparationFailure((request.params as { id: string }).id, query.vendorId);
      return result ?? reply.code(404).send({ message: 'Preparation failure not found.' });
    } catch (error) {
      if (error instanceof PayoutFailureQueryError) return reply.code(400).send({ message: error.message });
      throw error;
    }
  });

  app.post('/admin/payout-preparation-failures/:id/resolve', {
    preHandler: [authMiddleware.authenticateRequest],
  }, async (request, reply) => {
    if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
    try {
      const reason = parsePayoutFailureResolution(request.body);
      const result = await resolvePayoutPreparationFailure(
        (request.params as { id: string }).id, request.authUser.id, reason,
      );
      if (result.outcome === 'missing') return reply.code(404).send({ message: 'Preparation failure not found.' });
      if (result.outcome === 'conflict') return reply.code(409).send({ message: 'Preparation failure is already resolved.' });
      return result.detail;
    } catch (error) {
      if (error instanceof PayoutFailureQueryError) return reply.code(400).send({ message: error.message });
      request.log.error({ code: 'PAYOUT_PREPARATION_FAILURE_RESOLUTION_FAILED' }, 'Payout failure resolution could not be confirmed.');
      return reply.code(500).send({ message: 'Resolution could not be confirmed. Refresh the failure details before trying again.' });
    }
  });

  app.post(
    '/admin/payout-batches/prepare',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const invocationId = randomUUID();
      try {
        const vendorId = readOptionalBodyString(request.body, 'vendorId');
        const settlementId = readOptionalBodyString(request.body, 'settlementId');
        if (!vendorId || !settlementId) return reply.code(400).send({ message: 'Select one exact Settlement and Vendor.' });
        const result = await prepareSettlementPayment({vendorId, settlementId, actorId:request.authUser.id});
        if (result.kind === 'FINANCIAL_CLOSURE_NO_EFT') return result;
        return {kind:result.kind, batch:await committedPayment(result.batch.id)};
      } catch (error) {
        if (error instanceof PayoutPreparationExhaustedError && error.verifiedVendorId) {
          try {
            await recordPayoutPreparationFailure({ invocationId, verifiedVendorId: error.verifiedVendorId,
              correlationReference: request.requestId });
          } catch {
            request.log.warn({ code: 'PAYOUT_PREPARATION_FAILURE_HISTORY_WRITE_FAILED' }, 'Payout failure history could not be recorded.');
          }
        }
        const message = error instanceof Error ? error.message : 'Payout batch could not be prepared.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.get(
    '/admin/payout-batches/:id',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const batch = await getPayoutBatch(id);
      if (!batch) {
        return reply.code(404).send({ message: 'Payout batch not found.' });
      }
      return batch;
    },
  );

  app.post(
    '/admin/payout-batches/:id/cancel',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      try {
        const batch = await getPayoutBatch(id);
        if (batch?.compatiblePayment) {
          const reason = readOptionalBodyString(request.body, 'reason') ?? '';
          await cancelSettlementPayment({payoutBatchId:id, actorId:request.authUser.id, reason,
            confirmEftNotSent:isRecord(request.body) && request.body.confirmEftNotSent === true});
          return committedPayment(id);
        }
        return await cancelPayoutBatch(id, request.authUser.id);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('SETTLEMENT_PAYMENT_')) {
          return reply.code(409).send({code:error.message,message:error.message});
        }
        if (error instanceof Error && [
          'REVIEW_GENERAL_CANCELLATION_FORBIDDEN', 'R1_PAYOUT_CLAIM_RELEASE_NOT_AUTHORIZED',
        ].includes(error.message)) {
          return reply.code(409).send({ code: error.message, message: error.message });
        }
        throw error;
      }
    },
  );

  app.post(
    '/admin/payout-batches/:id/mark-review',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      try {
        // The flag controls new preparation, not recovery of an existing R1 batch.
        // The R1 service revalidates its persisted monetary and claim authority.
        const batch = await getPayoutBatch(id);
        if (batch?.compatiblePayment) {
          await reviewSettlementPayment(id, request.authUser.id);
          return committedPayment(id);
        }
        return batch && Number(batch.r1OffsetAmount) > 0
          ? await markR1PayoutBatchReview(id) : await markPayoutBatchReview(id);
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('SETTLEMENT_PAYMENT_')) {
          return reply.code(409).send({code:error.message,message:error.message});
        }
        if (error instanceof Error && error.message === 'R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION') {
          return reply.code(409).send({ code: error.message, message: error.message });
        }
        if (error instanceof PayoutBatchTransitionRevalidationError) {
          return reply.code(409).send({
            message: error.message,
            blockers: error.blockers,
          });
        }
        throw error;
      }
    },
  );

  app.post(
    '/admin/payout-batches/:id/mark-paid',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const input: MarkPayoutBatchPaidDto = {
        paidAt: readOptionalBodyString(request.body, 'paidAt') ?? '',
        eftDeclaredAt: readOptionalBodyString(request.body, 'eftDeclaredAt'),
        paymentReference: readOptionalBodyString(request.body, 'paymentReference'),
        internalNote: readOptionalBodyString(request.body, 'internalNote'),
      };
      try {
        const batch = await getPayoutBatch(id);
        if (batch?.compatiblePayment) {
          const body = isRecord(request.body) ? request.body : {};
          const proof = body.reconciliation;
          const amount = body.eftAmountMinor;
          if (typeof amount !== 'number' || !Number.isSafeInteger(amount) ||
              (proof !== undefined && (!isRecord(proof) || proof.confirmExecutedToFrozenDestination !== true ||
                typeof proof.reason !== 'string' || typeof proof.currency !== 'string' || proof.amountMinor !== amount))) {
            return reply.code(400).send({ message: 'Exact EFT amount and valid reconciliation evidence required.' });
          }
          await markSettlementPaymentPaid({payoutBatchId:id, actorId:request.authUser.id, paidAt:input.paidAt,
            eftDeclaredAt:input.eftDeclaredAt ?? '', paymentReference:input.paymentReference ?? '',
            internalNote:input.internalNote ?? undefined, eftAmountMinor:amount,
            reconciliation:isRecord(proof) ? {confirmExecutedToFrozenDestination:true, amountMinor:amount,
              currency:String(proof.currency), reason:String(proof.reason)} : undefined});
          return committedPayment(id);
        }
        if (batch && Number(batch.r1OffsetAmount) > 0) {
          const eftAmountMinor = isRecord(request.body) ? request.body.eftAmountMinor : null;
          if (typeof eftAmountMinor !== 'number' || !Number.isSafeInteger(eftAmountMinor)) {
            return reply.code(400).send({ message: 'Exact bank EFT amount in minor units is required.' });
          }
          return await markR1PayoutBatchPaid(id, input, request.authUser.id, eftAmountMinor);
        }
        return await markPayoutBatchPaid(id, input, request.authUser.id);
      } catch (error) {
        if (error instanceof Error && [
          'R1_PAYOUT_RESERVED_CLAIMS_BLOCK_TRANSITION',
          'R1_EFT_REFUND_TIMING_UNKNOWN',
          'R1_REFUND_ACCEPTED_BEFORE_EFT',
        ].includes(error.message)) {
          return reply.code(409).send({ code: error.message, message: error.message });
        }
        if (error instanceof PayoutBatchTransitionRevalidationError) {
          return reply.code(409).send({
            message: error.message,
            blockers: error.blockers,
          });
        }
        const message = error instanceof Error ? error.message : 'Payout batch could not be marked paid.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.post(
    '/admin/payout-batches/:id/r1-cancel-review',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { id } = request.params as { id: string };
      const reason = readOptionalBodyString(request.body, 'reason');
      const confirmed = readOptionalBodyBoolean(request.body, 'confirmEftNotSent');
      if (!reason || confirmed !== true) return reply.code(400).send({ message: 'Written reason and no-EFT confirmation are required.' });
      try {
        return await cancelR1ReviewPayoutBeforeEft({ payoutBatchId: id, actorUserId: request.authUser.id,
          reason, confirmEftNotSent: true });
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('R1_')) {
          return reply.code(409).send({ code: error.message, message: error.message });
        }
        throw error;
      }
    },
  );

  app.post(
    '/admin/payout-batches/:id/r1-complete-cashless',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { id } = request.params as { id: string };
      const reason = readOptionalBodyString(request.body, 'reason');
      if (!reason || readOptionalBodyBoolean(request.body, 'confirmCashlessCompletion') !== true ||
          readOptionalBodyBoolean(request.body, 'confirmEftNotSent') !== true) {
        return reply.code(400).send({ message: 'Written reason, cashless confirmation and no-EFT confirmation are required.' });
      }
      try {
        return await completeR1CashlessPayout({ payoutBatchId: id, actorUserId: request.authUser.id,
          reason, confirmCashlessCompletion: true, confirmEftNotSent: true });
      } catch (error) {
        if (error instanceof Error && error.message.startsWith('R1_')) {
          return reply.code(409).send({ code: error.message, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/settlement-schedules/dry-run',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        return await getSettlementScheduleDryRun({
          runDate: readOptionalQueryString(request.query, 'runDate'),
          vendorId: readOptionalQueryString(request.query, 'vendorId'),
          limit: readOptionalQueryNumber(request.query, 'limit'),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Settlement schedule dry run could not be created.';
        return reply.code(400).send({ message, writesPerformed: false });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-approvals/:id/replacement-assessment',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || request.authUser.status !== 'active') {
        return reply.code(403).send({ message: 'Active Admin access required.' });
      }
      const { id } = request.params as { id: string };
      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      if (!id?.trim() || !vendorId) {
        return reply.code(400).send({ message: 'Original settlement ID and vendorId are required.' });
      }
      return prisma.$transaction(async (tx) => {
        const original = await tx.settlementApproval.findUnique({
          where: { id },
          select: { vendorId: true, replacementSettlementApproval: {
            select: { id: true, status: true, replacementRequestId: true },
          } },
        });
        if (!original || original.vendorId !== vendorId) {
          return reply.code(404).send({ message: 'Original settlement was not found for this vendor.' });
        }
        const assessment = await assessCancelledScheduledSettlementReplacement({
          originalSettlementApprovalId: id, vendorId,
        }, tx);
        return { ...assessment, existingReplacement: original.replacementSettlementApproval };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    },
  );

  app.post(
    '/admin/finance/settlement-approvals/:id/replacement-draft',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || request.authUser.status !== 'active') {
        return reply.code(403).send({ message: 'Active Admin access required.' });
      }
      const { id } = request.params as { id: string };
      const vendorId = readOptionalBodyString(request.body, 'vendorId');
      const requestId = readOptionalBodyString(request.body, 'requestId');
      const reason = readOptionalBodyString(request.body, 'reason');
      if (!id?.trim() || !vendorId || !requestId || !reason ||
          requestId.length > 128 || reason.length > 500 ||
          !isRecord(request.body) || request.body.confirmCreateReplacementDraft !== true) {
        return reply.code(400).send({ message: 'Original, vendor, requestId, written reason and explicit confirmation are required.', writesPerformed: false });
      }
      const original = await prisma.settlementApproval.findUnique({ where: { id }, select: { vendorId: true } });
      if (!original || original.vendorId !== vendorId) {
        return reply.code(404).send({ message: 'Original settlement was not found for this vendor.', writesPerformed: false });
      }
      try {
        return await createControlledSettlementReplacementDraft({
          originalSettlementApprovalId: id, vendorId, requestId,
          adminUserId: request.authUser.id, reason,
        });
      } catch (error) {
        if (error instanceof SettlementReplacementNotEligibleError) {
          return reply.code(409).send({ outcome: error.assessment.outcome,
            assessment: error.assessment, message: error.message, writesPerformed: false });
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          return reply.code(409).send({ outcome: 'UNKNOWN', message: 'Replacement creation conflicted with another write. Refresh assessment before retrying.', writesPerformed: false });
        }
        return reply.code(409).send({ outcome: 'UNKNOWN',
          message: error instanceof Error ? error.message : 'Replacement outcome is uncertain. Reassess before retrying.' });
      }
    },
  );

  app.post(
    '/admin/finance/settlement-schedules/create-drafts',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        if (!isRecord(request.body) || request.body.confirmAutoSettlementDrafts !== true) {
          return reply.code(400).send({
            message: 'confirmAutoSettlementDrafts must be true to create scheduled settlement drafts.',
            writesPerformed: false,
          });
        }

        return await createAdminSettlementScheduleDrafts({
          runDate: readOptionalBodyString(request.body, 'runDate'),
          vendorId: readOptionalBodyString(request.body, 'vendorId'),
          limit: readOptionalBodyNumber(request.body, 'limit'),
          confirmAutoSettlementDrafts: true,
          createdBy: request.authUser?.id ?? null,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Scheduled settlement drafts could not be created.';
        return reply.code(400).send({ message, writesPerformed: false });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-schedules/auto-draft-job-status',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      return getSettlementScheduleAutoDraftJobStatus(env);
    },
  );

  // Independent Admin-only read contracts. Existing status and execution contracts remain intact.
  for (const suffix of ['', '/:id', '/:id/evidence']) {
    app.get('/admin/finance/settlement-schedules/auto-draft-job-runs'+suffix,
      {preHandler:[authMiddleware.authenticateRequest]},async(request,reply)=>{
        if(request.authUser?.role!=='admin')return reply.code(403).send({message:'Admin access required.'});
        const params=request.params as {id?:string},query=request.query;
        if(!isRecord(query) || Object.entries(query).some(([key,value])=>
          !(suffix.endsWith('/evidence')?['kind','cursor']:suffix?[]:['cursor']).includes(key) || typeof value!=='string'))
          return reply.code(400).send({message:'Invalid recorded job history query.'});
        if(suffix && (!params.id?.trim() || params.id.length>200))return reply.code(400).send({message:'Invalid JobRun identity.'});
        if(suffix.endsWith('/evidence')&&!['outcomes','references','settlements'].includes(String(query.kind)))
          return reply.code(400).send({message:'Invalid recorded evidence registry.'});
        try{
          const result=!suffix?await listSettlementScheduleJobRuns(readOptionalQueryString(query,'cursor')??undefined)
            :suffix.endsWith('/evidence')?await getSettlementScheduleJobEvidence(params.id!,query.kind as 'outcomes'|'references'|'settlements',readOptionalQueryString(query,'cursor')??undefined)
            :await getSettlementScheduleJobRun(params.id!);
          if(!result)return reply.code(404).send({message:'Recorded JobRun not found.'});
          return result;
        }catch(error){
          if(error instanceof SettlementJobHistoryQueryError)return reply.code(400).send({message:error.message});
          throw error;
        }
      });
  }

  app.post(
    '/admin/finance/settlement-schedules/run-auto-draft-job',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        return await runAdminSettlementScheduleAutoDraftJob({
          env,
          runDate: isRecord(request.body) ? readOptionalBodyString(request.body, 'runDate') : null,
          confirmScheduledSettlementAutoDraftJob:
            isRecord(request.body) && request.body.confirmScheduledSettlementAutoDraftJob === true,
          triggeredBy: request.authUser?.id ?? null,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Scheduled settlement auto-draft job failed.';
        if (error instanceof SettlementJobReportingPersistenceError) {
          // Confirmed in-memory execution results are distinct from unpersisted JobRun status.
          return reply.code(503).send({
            message,
            writesPerformed: error.confirmedWritesPerformed,
            confirmedCreatedDraftCount: error.confirmedCreatedDraftCount,
            jobRunFinalized: false,
          });
        }
        return reply.code(400).send({ message, writesPerformed: false });
      }
    },
  );

  app.post(
    '/admin/finance/settlement-approvals/preview',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        const vendorId = readOptionalBodyString(request.body, 'vendorId');
        if (!vendorId) {
          return reply.code(400).send({ message: 'vendorId is required.' });
        }
        return await previewMonetaryDraft(
          vendorId,
          readOptionalBodyDate(request.body, 'periodStart'),
          readOptionalBodyDate(request.body, 'periodEnd'),
          {
            candidateScope: readOptionalCandidateScope(request.body),
            selectedOrderIds: readOptionalBodyStringArray(request.body, 'selectedOrderIds'),
            selectedShopifyOrderIds: readOptionalBodyStringArray(request.body, 'selectedShopifyOrderIds'),
            selectedAllocationIds: readOptionalBodyStringArray(request.body, 'selectedAllocationIds'),
          },
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Settlement approval preview could not be created.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.post(
    '/admin/finance/settlement-approvals',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        const vendorId = readOptionalBodyString(request.body, 'vendorId');
        if (!vendorId) {
          return reply.code(400).send({ message: 'vendorId is required.' });
        }
        return await createAdminManualDraftApproval({
          vendorId,
          periodStart: readOptionalBodyDate(request.body, 'periodStart'),
          periodEnd: readOptionalBodyDate(request.body, 'periodEnd'),
          candidateScope: readOptionalCandidateScope(request.body),
          selectedOrderIds: readOptionalBodyStringArray(request.body, 'selectedOrderIds'),
          selectedShopifyOrderIds: readOptionalBodyStringArray(request.body, 'selectedShopifyOrderIds'),
          selectedAllocationIds: readOptionalBodyStringArray(request.body, 'selectedAllocationIds'),
          notes: readOptionalBodyString(request.body, 'notes'),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Settlement approval draft could not be created.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.get('/admin/finance/settlement-approvals/workflow-counts', {
    preHandler: [authMiddleware.authenticateRequest],
  }, async (request, reply) => {
    if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
    try {
      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      if (!vendorId) return reply.code(400).send({ message: 'vendorId is required.' });
      return await getSettlementWorkflowCounts(vendorId, request.query as Record<string, unknown>);
    } catch (error) {
      return reply.code(400).send({ message: error instanceof Error ? error.message : 'Workflow counts could not be loaded.' });
    }
  });

  app.get('/admin/finance/settlement-approvals/periods', {
    preHandler: [authMiddleware.authenticateRequest],
  }, async (request, reply) => {
    if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
    try {
      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      if (!vendorId) return reply.code(400).send({ message: 'vendorId is required.' });
      return await listSettlementPeriodMetadata(vendorId, request.query as Record<string, unknown>);
    } catch (error) {
      return reply.code(400).send({ message: error instanceof Error ? error.message : 'Period metadata could not be loaded.' });
    }
  });

  app.get(
    '/admin/finance/settlement-approvals',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        const vendorId = readOptionalQueryString(request.query, 'vendorId');
        if (!vendorId) {
          return reply.code(400).send({ message: 'vendorId is required.' });
        }
        const query = request.query as Record<string, unknown>;
        return query.pagination === undefined
          ? await listSettlementApprovalsForVendor(vendorId)
          : await listSettlementApprovalsForVendor(vendorId, query);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Settlement approvals could not be loaded.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-auto-approval-operational-errors',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      try {
        return await listAutoApprovalOperationalErrorsForAdmin({
          vendorId: readOptionalQueryString(request.query, 'vendorId') ?? undefined,
          cursor: readOptionalQueryString(request.query, 'cursor') ?? undefined,
          limit: readOptionalQueryNumber(request.query, 'limit') ?? undefined,
        });
      } catch (error) {
        if (error instanceof AutoApprovalReviewQueryError ||
            error instanceof Error && error.message === 'limit must be a valid number.') {
          return reply.code(400).send({ message: error.message });
        }
        return reply.code(503).send({ message: 'Automatic approval operational errors could not be loaded.' });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-auto-approval-attempts',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      try {
        return await listAutoApprovalAttemptsForAdmin({
          vendorId: readOptionalQueryString(request.query, 'vendorId') ?? undefined,
          settlementApprovalId: readOptionalQueryString(request.query, 'settlementApprovalId') ?? undefined,
          outcome: readOptionalQueryString(request.query, 'outcome') ?? undefined,
          reasonCode: readOptionalQueryString(request.query, 'reasonCode') ?? undefined,
          from: readOptionalQueryString(request.query, 'from') ?? undefined,
          to: readOptionalQueryString(request.query, 'to') ?? undefined,
          cursor: readOptionalQueryString(request.query, 'cursor') ?? undefined,
          limit: readOptionalQueryNumber(request.query, 'limit') ?? undefined,
        });
      } catch (error) {
        if (error instanceof AutoApprovalReviewQueryError ||
            error instanceof Error && error.message === 'limit must be a valid number.') {
          return reply.code(400).send({ message: error.message });
        }
        return reply.code(503).send({ message: 'Automatic approval history could not be loaded.' });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-auto-approval-attempts/:id/events',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const { id } = request.params as { id: string };
        const result = await listAutoApprovalAttemptEventsForAdmin(id,
          readOptionalQueryString(request.query, 'cursor') ?? undefined,
          readOptionalQueryNumber(request.query, 'limit') ?? undefined);
        return result ?? reply.code(404).send({ message: 'Automatic approval attempt not found.' });
      } catch (error) {
        if (error instanceof AutoApprovalReviewQueryError ||
            error instanceof Error && error.message === 'limit must be a valid number.') {
          return reply.code(400).send({ message: error.message });
        }
        return reply.code(503).send({ message: 'Automatic approval history could not be loaded.' });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-approvals/:id/cancellation-eligibility',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      const { id } = request.params as { id: string };
      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      if (!id?.trim() || !vendorId) {
        return reply.code(400).send({ message: 'Settlement ID and vendorId are required.' });
      }
      try {
        const assessment = await assessSettlementCancellationEligibility(id, vendorId);
        if (!assessment) return reply.code(404).send({ message: 'Settlement approval not found.' });
        return assessment;
      } catch {
        return reply.code(503).send({ message: 'Settlement cancellation eligibility could not be verified.' });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-approvals/:id',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const approval = await getSettlementApproval(id, true);
      if (!approval) {
        return reply.code(404).send({ message: 'Settlement approval not found.' });
      }
      return approval;
    },
  );

  app.get(
    '/admin/finance/settlement-approvals/:id/readiness',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      const { id } = request.params as { id: string };
      try {
        const assessment = await assessSettlementApprovalReadiness(id);
        if (!assessment) return reply.code(404).send({ message: 'Settlement approval not found.' });
        return assessment;
      } catch {
        return reply.code(503).send({ message: 'Settlement approval readiness could not be verified.' });
      }
    },
  );

  app.get(
    '/admin/finance/settlement-approvals/:id/audit',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const audit = await getSettlementApprovalAudit(id);
      if (!audit) {
        return reply.code(404).send({ message: 'Settlement approval not found.' });
      }
      return audit;
    },
  );

  app.post(
    '/admin/finance/settlement-approvals/:id/logo-commission-invoice-preview',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      return previewSettlementLogoCommissionInvoice(id);
    },
  );

  app.post(
    '/admin/finance/settlement-approvals/:id/logo-commission-invoice-request-snapshot',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      return createPendingRecordFromImmutableRequestSnapshot(
        id,
        SettlementCommissionInvoiceProvider.LOGO_ISBASI,
        { createdBy: request.authUser.id },
      );
    },
  );

  app.get(
    '/admin/finance/settlement-approvals/:id/commission-invoice-records',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      return {
        ok: true,
        writesPerformed: false,
        settlementApprovalId: id,
        records: await findSettlementCommissionInvoiceRecords(id),
      };
    },
  );

  app.get(
    '/admin/finance/refund-adjustments/application-preview',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      if (!vendorId) {
        return reply.code(400).send({
          ok: false,
          writesPerformed: false,
          message: 'vendorId is required.',
        });
      }
      const query = isRecord(request.query) ? request.query : {};
      if (query.diagnostics !== undefined && query.diagnostics !== 'complete') return reply.code(400).send({ message: 'diagnostics must be complete.' });
      const currencyCode = readOptionalQueryString(request.query, 'currencyCode');
      const pagination = resolvePagination(request.query, { limit: 100, offset: 0 });

      if (query.diagnostics === 'complete') {
        if (Object.keys(query).some(key => !['vendorId', 'currencyCode', 'limit', 'diagnostics'].includes(key)) ||
          Object.values(query).some(value => typeof value !== 'string')) return reply.code(400).send({ message: 'Invalid complete diagnostics query.' });
        return previewCompleteRefundAdjustmentDiagnostics({ vendorId, currencyCode, limit: pagination.limit });
      }
      return previewPendingRefundAdjustmentApplication({
        vendorId,
        currencyCode,
        limit: pagination.limit,
      });
    },
  );

  app.get(
    '/admin/finance/refund-adjustments/eligibility-preview',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const query = isRecord(request.query) ? request.query : {};
      if (query.pagination !== undefined || query.cursor !== undefined || query.refundFinanceLedgerEntryId !== undefined) {
        try {
          return await discoverRefundAdjustmentEligibility(request.authUser.id, query);
        } catch (error) {
          if (error instanceof RefundAdjustmentDiagnosticQueryError) return reply.code(error.statusCode).send({ message: error.message });
          throw error;
        }
      }
      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      const orderNumber = readOptionalQueryString(request.query, 'orderNumber');
      const requestedAction = readOptionalQueryString(request.query, 'recommendedAction')
        ?? readOptionalQueryString(request.query, 'status');
      const normalizedAction = requestedAction?.toUpperCase() as RefundAdjustmentRecommendedAction | undefined;
      const recommendedAction = normalizedAction && SUPPORTED_REFUND_ADJUSTMENT_RECOMMENDED_ACTIONS.has(normalizedAction)
        ? normalizedAction
        : null;
      const pagination = resolvePagination(request.query, { limit: 100, offset: 0 });

      return previewRefundAdjustmentEligibility({
        vendorId,
        orderNumber,
        recommendedAction,
        limit: pagination.limit,
      });
    },
  );

  app.post(
    '/admin/finance/refund-adjustments/backfill',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      if (!isRecord(request.body) || request.body.confirmRefundAdjustmentBackfill !== true) {
        return reply.code(400).send({
          ok: false,
          writesPerformed: false,
          message: 'Refund adjustment backfill confirmation is required.',
        });
      }

      const query = isRecord(request.query) ? request.query : {};
      const exactAttempt = request.body.mode !== undefined || request.body.refundFinanceLedgerEntryId !== undefined ||
        query.mode !== undefined || query.refundFinanceLedgerEntryId !== undefined;
      if (exactAttempt) {
        if (request.body.mode !== 'exact_ledger' || Object.keys(query).length !== 0 ||
            Object.keys(request.body).some(key => !['mode', 'vendorId', 'refundFinanceLedgerEntryId', 'confirmRefundAdjustmentBackfill'].includes(key)) ||
            typeof request.body.vendorId !== 'string' || !request.body.vendorId.trim() ||
            typeof request.body.refundFinanceLedgerEntryId !== 'string' || !request.body.refundFinanceLedgerEntryId.trim()) {
          return reply.code(400).send({ ok: false, writesPerformed: false, message: 'Invalid exact-ledger backfill request.' });
        }
        if (!request.authUser.id) return reply.code(403).send({ ok: false, writesPerformed: false, message: 'Authenticated Admin identity required.' });
        try {
          return await backfillExactRefundAdjustment({ vendorId: request.body.vendorId.trim(),
            refundFinanceLedgerEntryId: request.body.refundFinanceLedgerEntryId.trim(), createdBy: request.authUser.id });
        } catch (error) {
          if (error instanceof ExactRefundAdjustmentBackfillError) return reply.code(error.statusCode).send({
            ok: false, writesPerformed: false, message: error.message,
          });
          throw error;
        }
      }

      const vendorId = readOptionalBodyString(request.body, 'vendorId')
        ?? readOptionalQueryString(request.query, 'vendorId');
      const orderNumber = readOptionalBodyString(request.body, 'orderNumber')
        ?? readOptionalQueryString(request.query, 'orderNumber');
      const bodyLimit = isRecord(request.body) ? Number(request.body.limit) : NaN;
      const pagination = Number.isFinite(bodyLimit) && bodyLimit > 0
        ? { limit: Math.min(Math.floor(bodyLimit), 500), offset: 0 }
        : resolvePagination(request.query, { limit: 100, offset: 0 });

      return backfillPendingRefundAdjustments({
        vendorId,
        orderNumber,
        limit: pagination.limit,
        createdBy: request.authUser.id ?? request.authUser.email ?? 'admin',
      });
    },
  );

  app.get(
    '/admin/finance/refund-reviews',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      const query = typeof request.query === 'object' && request.query !== null
        ? request.query as Record<string, unknown>
        : {};
      const requestedStatus = readOptionalQueryString(request.query, 'terminalStatus');
      const requestedOutcome = readOptionalQueryString(request.query, 'terminalResolutionOutcome');
      const legacyStatus = readOptionalQueryString(request.query, 'legacyStatus');
      const legacyOutcome = readOptionalQueryString(request.query, 'legacyResolutionOutcome');
      const legacyAttribution = readOptionalQueryString(request.query, 'legacyAttribution');
      const legacyArtifactType = readOptionalQueryString(request.query, 'legacyArtifactType');
      return listAdminRefundReviews({
        vendorId: readOptionalQueryString(request.query, 'vendorId'),
        terminalStatus: requestedStatus && REFUND_REVIEW_STATUSES.has(requestedStatus as RefundTerminalEvidenceReviewStatus)
          ? requestedStatus as RefundTerminalEvidenceReviewStatus
          : null,
        terminalResolutionOutcome: requestedOutcome && REFUND_REVIEW_RESOLUTION_OUTCOMES.has(requestedOutcome as RefundTerminalEvidenceResolutionOutcome)
          ? requestedOutcome as RefundTerminalEvidenceResolutionOutcome
          : null,
        legacyStatus: legacyStatus && LEGACY_REVIEW_STATUSES.has(legacyStatus as LegacyRefundFinanceReviewStatus) ? legacyStatus as LegacyRefundFinanceReviewStatus : null,
        legacyResolutionOutcome: legacyOutcome && LEGACY_REVIEW_RESOLUTION_OUTCOMES.has(legacyOutcome as LegacyRefundFinanceResolutionOutcome) ? legacyOutcome as LegacyRefundFinanceResolutionOutcome : null,
        legacyAttribution: legacyAttribution && LEGACY_REVIEW_ATTRIBUTIONS.has(legacyAttribution as LegacyRefundFinanceAttribution) ? legacyAttribution as LegacyRefundFinanceAttribution : null,
        legacyArtifactType: legacyArtifactType && LEGACY_REVIEW_ARTIFACT_TYPES.has(legacyArtifactType as LegacyRefundFinanceArtifactType) ? legacyArtifactType as LegacyRefundFinanceArtifactType : null,
        terminal: resolvePagination({ limit: query.terminalLimit, offset: query.terminalOffset }, { limit: 50, offset: 0 }),
        legacy: resolvePagination({ limit: query.legacyLimit, offset: query.legacyOffset }, { limit: 50, offset: 0 }),
      });
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      try {
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, review: await getAdminRefundReviewDetail(reviewId) };
      } catch (error) {
        const statusCode = error instanceof AdminRefundReviewLifecycleError ? error.statusCode : 400;
        return reply.code(statusCode).send({
          ok: false,
          message: error instanceof Error ? error.message : 'Refund evidence review could not be loaded.',
        });
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-preview',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      try {
        const { reviewId } = request.params as { reviewId: string };
        return {
          ok: true as const,
          writesPerformed: false as const,
          preview: await previewTerminalFinancialCorrection(reviewId),
        };
      } catch (error) {
        if (error instanceof FinancialCorrectionPreviewError) {
          return reply.code(error.reasonCode === 'terminal_review_missing' ? 404 : 409).send({
            ok: false,
            code: 'FINANCIAL_CORRECTION_PREVIEW_UNAVAILABLE',
            reasonCode: error.reasonCode,
            message: error.message,
          });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-zero-net-acknowledgement',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const, acknowledgement: await getZeroNetAcknowledgement(reviewId) };
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-debt',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const, ...(await getPaidFinancialCorrectionState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-debt',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new PaidFinancialCorrectionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return {
          ok: true as const,
          application: await applyPaidFinancialCorrectionDebt({
            reviewId,
            previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
            reason: readOptionalBodyString(body, 'reason') ?? '',
            actorUserId: request.authUser.id,
          }),
        };
      } catch (error) {
        if (error instanceof PaidFinancialCorrectionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-credit',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const, ...(await getPaidFinancialCorrectionCreditState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-paid-credit',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new PaidFinancialCorrectionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyPaidFinancialCorrectionCredit({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof PaidFinancialCorrectionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-before-settlement-credit',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const,
        ...(await getBeforeSettlementFinancialCorrectionCreditState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-before-settlement-credit',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new BeforeSettlementFinancialCorrectionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyBeforeSettlementFinancialCorrectionCredit({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof BeforeSettlementFinancialCorrectionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-approved-settlement-credit',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const,
        ...(await getApprovedSettlementFinancialCorrectionCreditState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-approved-settlement-credit',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new ApprovedSettlementFinancialCorrectionCreditError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyApprovedSettlementFinancialCorrectionCredit({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof ApprovedSettlementFinancialCorrectionCreditError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-before-settlement-deduction',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const,
        ...(await getBeforeSettlementFinancialCorrectionDeductionState(reviewId)) };
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-approved-settlement-deduction',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const,
        ...(await getApprovedSettlementFinancialCorrectionDeductionState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-approved-settlement-deduction',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new ApprovedSettlementFinancialCorrectionDeductionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyApprovedSettlementFinancialCorrectionDeduction({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof ApprovedSettlementFinancialCorrectionDeductionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-draft-payout',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const,
        ...(await getDraftPayoutFinancialCorrectionState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-draft-payout',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new DraftPayoutFinancialCorrectionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyDraftPayoutFinancialCorrection({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof DraftPayoutFinancialCorrectionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.get(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-review-payout',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const { reviewId } = request.params as { reviewId: string };
      return { ok: true as const, writesPerformed: false as const,
        ...(await getReviewPayoutFinancialCorrectionState(reviewId)) };
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-review-payout',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason' && key !== 'confirmEftNotSent')) {
          throw new ReviewPayoutFinancialCorrectionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyReviewPayoutFinancialCorrection({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          confirmEftNotSent: (body as { confirmEftNotSent?: unknown }).confirmEftNotSent === true,
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof ReviewPayoutFinancialCorrectionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-before-settlement-deduction',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin' || !request.authUser.id) return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) ||
            Object.keys(body).some((key) => key !== 'previewFingerprint' && key !== 'reason')) {
          throw new BeforeSettlementDeductionError('INVALID_REQUEST', 400);
        }
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, application: await applyBeforeSettlementFinancialCorrectionDeduction({
          reviewId,
          previewFingerprint: readOptionalBodyString(body, 'previewFingerprint') ?? '',
          reason: readOptionalBodyString(body, 'reason') ?? '',
          actorUserId: request.authUser.id,
        }) };
      } catch (error) {
        if (error instanceof BeforeSettlementDeductionError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  app.post(
    '/admin/finance/refund-reviews/:reviewId/financial-correction-zero-net-acknowledgement',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      const actorUserId = request.authUser.id;
      if (!actorUserId) return reply.code(403).send({ message: 'Authenticated Admin actor is required.' });
      try {
        const { reviewId } = request.params as { reviewId: string };
        const previewFingerprint = readOptionalBodyString(request.body, 'previewFingerprint');
        if (!previewFingerprint) throw new ZeroNetAcknowledgementError('PREVIEW_FINGERPRINT_REQUIRED', 400);
        return {
          ok: true as const,
          acknowledgement: await acknowledgeZeroNetReconciliation({
            reviewId,
            previewFingerprint,
            actorUserId,
            note: readOptionalBodyString(request.body, 'note'),
          }),
        };
      } catch (error) {
        if (error instanceof ZeroNetAcknowledgementError) {
          return reply.code(error.statusCode).send({ ok: false, code: error.code, message: error.message });
        }
        throw error;
      }
    },
  );

  const runRefundReviewAction = async (
    request: FastifyRequest,
    reply: FastifyReply,
    action: 'acknowledge' | 'resolve' | 'reopen',
  ) => {
    if (request.authUser?.role !== 'admin') {
      return reply.code(403).send({ message: 'Admin access required.' });
    }
    const actorUserId = request.authUser.id;
    if (!actorUserId) {
      return reply.code(403).send({ message: 'Authenticated Admin actor is required.' });
    }
    try {
      const { reviewId } = request.params as { reviewId: string };
      const common = {
        reviewId,
        actorUserId,
        note: readOptionalBodyString(request.body, 'note'),
        freshness: readRefundReviewFreshness(request.body),
      };
      if (action === 'acknowledge') {
        return { ok: true as const, review: await acknowledgeAdminRefundReview(common) };
      }
      if (action === 'reopen') {
        return { ok: true as const, review: await reopenAdminRefundReview(common) };
      }
      const outcome = readOptionalBodyString(request.body, 'resolutionOutcome');
      if (!outcome || !REFUND_REVIEW_RESOLUTION_OUTCOMES.has(outcome as RefundTerminalEvidenceResolutionOutcome)) {
        throw new AdminRefundReviewLifecycleError('A valid resolutionOutcome is required.', 400);
      }
      return {
        ok: true as const,
        review: await resolveAdminRefundReview({
          ...common,
          resolutionOutcome: outcome as RefundTerminalEvidenceResolutionOutcome,
        }),
      };
    } catch (error) {
      const statusCode = error instanceof AdminRefundReviewLifecycleError ? error.statusCode : 400;
      return reply.code(statusCode).send({
        ok: false,
        message: error instanceof Error ? error.message : 'Refund evidence review action failed.',
      });
    }
  };

  app.post(
    '/admin/finance/refund-reviews/:reviewId/acknowledge',
    { preHandler: [authMiddleware.authenticateRequest] },
    (request, reply) => runRefundReviewAction(request, reply, 'acknowledge'),
  );

  app.post(
    '/admin/finance/legacy-refund-reviews/sync',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      return syncLegacyRefundFinanceReviews({ vendorId: readOptionalBodyString(request.body, 'vendorId') });
    },
  );

  app.get(
    '/admin/finance/legacy-refund-reviews/:reviewId',
    { preHandler: [authMiddleware.authenticateRequest] },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
      try {
        const { reviewId } = request.params as { reviewId: string };
        return { ok: true as const, review: await getAdminLegacyRefundReviewDetail(reviewId) };
      } catch (error) {
        const statusCode = error instanceof AdminLegacyRefundReviewError ? error.statusCode : 400;
        return reply.code(statusCode).send({ ok: false, message: error instanceof Error ? error.message : 'Legacy refund finance review could not be loaded.' });
      }
    },
  );

  const runLegacyReviewAction = async (request: FastifyRequest, reply: FastifyReply, action: 'acknowledge' | 'resolve' | 'reopen') => {
    if (request.authUser?.role !== 'admin') return reply.code(403).send({ message: 'Admin access required.' });
    const actorUserId = request.authUser.id;
    if (!actorUserId) return reply.code(403).send({ message: 'Authenticated Admin actor is required.' });
    try {
      const { reviewId } = request.params as { reviewId: string };
      const common = { reviewId, actorUserId, note: readOptionalBodyString(request.body, 'note'), freshness: readLegacyReviewFreshness(request.body) };
      if (action === 'acknowledge') return { ok: true as const, review: await acknowledgeAdminLegacyRefundReview(common) };
      if (action === 'reopen') return { ok: true as const, review: await reopenAdminLegacyRefundReview(common) };
      const outcome = readOptionalBodyString(request.body, 'resolutionOutcome');
      if (!outcome || !LEGACY_REVIEW_RESOLUTION_OUTCOMES.has(outcome as LegacyRefundFinanceResolutionOutcome)) throw new AdminLegacyRefundReviewError('A valid resolutionOutcome is required.', 400);
      return { ok: true as const, review: await resolveAdminLegacyRefundReview({ ...common, resolutionOutcome: outcome as LegacyRefundFinanceResolutionOutcome }) };
    } catch (error) {
      const statusCode = error instanceof AdminLegacyRefundReviewError ? error.statusCode : 400;
      return reply.code(statusCode).send({ ok: false, message: error instanceof Error ? error.message : 'Legacy refund finance review action failed.' });
    }
  };

  app.post('/admin/finance/legacy-refund-reviews/:reviewId/acknowledge', { preHandler: [authMiddleware.authenticateRequest] }, (request, reply) => runLegacyReviewAction(request, reply, 'acknowledge'));
  app.post('/admin/finance/legacy-refund-reviews/:reviewId/resolve', { preHandler: [authMiddleware.authenticateRequest] }, (request, reply) => runLegacyReviewAction(request, reply, 'resolve'));
  app.post('/admin/finance/legacy-refund-reviews/:reviewId/reopen', { preHandler: [authMiddleware.authenticateRequest] }, (request, reply) => runLegacyReviewAction(request, reply, 'reopen'));
  app.post(
    '/admin/finance/refund-reviews/:reviewId/resolve',
    { preHandler: [authMiddleware.authenticateRequest] },
    (request, reply) => runRefundReviewAction(request, reply, 'resolve'),
  );
  app.post(
    '/admin/finance/refund-reviews/:reviewId/reopen',
    { preHandler: [authMiddleware.authenticateRequest] },
    (request, reply) => runRefundReviewAction(request, reply, 'reopen'),
  );

  app.get(
    '/admin/finance/refund-adjustments',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      if((request.query as Record<string,unknown>)?.pagination!==undefined){const vendorId=readOptionalQueryString(request.query,'vendorId');if(!vendorId)return reply.code(400).send({message:'Selected Vendor required.'});try{return await getRefundAdjustmentHistoryPage({actorId:request.authUser!.id,audience:'ADMIN',vendorId},request.query);}catch(e){if(e instanceof FinanceHistoryQueryError)return reply.code(400).send({message:e.message});throw e;}}
      const status = readOptionalQueryString(request.query, 'status')?.toUpperCase();
      const vendorId = readOptionalQueryString(request.query, 'vendorId');
      const pagination = resolvePagination(request.query, { limit: 100, offset: 0 });
      const supportedStatus = status && ['PENDING', 'PARTIALLY_APPLIED', 'APPLIED', 'BLOCKED', 'CANCELLED'].includes(status)
        ? status as 'PENDING' | 'PARTIALLY_APPLIED' | 'APPLIED' | 'BLOCKED' | 'CANCELLED'
        : null;

      return listSettlementRefundAdjustments({
        status: supportedStatus,
        vendorId,
        limit: pagination.limit,
      });
    },
  );

  app.get(
    '/admin/finance/refund-adjustments/:id',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }
      const { id } = request.params as { id: string };
      const detail = await getSettlementRefundAdjustmentDetail(id);
      if (!detail) {
        return reply.code(404).send({ message: 'Refund adjustment not found.' });
      }
      return detail;
    },
  );

  app.get(
    '/admin/finance/commission-invoices/:id',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const diagnostics = await getSettlementCommissionInvoiceDiagnostics(id, { env });
      if (!diagnostics) {
        return reply.code(404).send({ message: 'Settlement commission invoice record not found.' });
      }
      return diagnostics;
    },
  );

  app.get(
    '/admin/finance/commission-invoices/:id/logo-isbasi/outgoing-invoice-sync-preview',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const result = await previewSettlementLogoOutgoingInvoiceSync(id, { env });
      if (!result.ok && result.blockers.length) {
        return reply.code(400).send(result);
      }
      return result;
    },
  );

  app.post(
    '/admin/finance/commission-invoices/:id/logo-isbasi/sales-invoice-sync',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const body = isRecord(request.body) ? request.body : {};
      if (body.confirmLogoSalesInvoiceSync !== true) {
        return reply.code(400).send({
          ok: false,
          writesPerformed: false,
          settlementCommissionInvoiceId: id,
          status: 'blocked',
          blockers: ['Logo sales invoice sync confirmation is required.'],
          warnings: [],
          record: null,
          preview: null,
        });
      }

      const syncedBy = request.authUser.email ?? request.authUser.id ?? 'admin';
      const result = await persistSettlementLogoSalesInvoiceSync(id, { env, syncedBy });
      if (!result.ok) {
        return reply.code(409).send(result);
      }
      return result;
    },
  );

  app.post(
    '/admin/finance/commission-invoices/:id/logo-isbasi/create',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      const body = isRecord(request.body) ? request.body : {};
      if (body.confirmLogoCreate !== true) {
        return reply.code(400).send({
          ok: false,
          writesPerformed: false,
          externalApiCallAttempted: false,
          settlementCommissionInvoiceId: id,
          status: 'blocked',
          blockers: ['Logo create confirmation is required.'],
          warnings: [],
          environmentGuard: null,
          record: null,
          providerResult: null,
        });
      }

      return executeSettlementLogoCommissionInvoiceCreate(id, { env });
    },
  );

  app.post(
    '/admin/finance/settlement-approvals/:id/approve',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      try {
        return await approveSettlementApproval(id, request.authUser.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Settlement approval could not be approved.';
        if (error instanceof SettlementApprovalRevalidationError) {
          return reply.code(400).send({
            ok: false,
            writesPerformed: false,
            message,
            revalidationReasons: error.reasons,
            blockers: error.reasons.map((reason) => reason.reason),
          });
        }
        return reply.code(400).send({ message });
      }
    },
  );

  app.post(
    '/admin/finance/settlement-approvals/:id/cancel',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      const { id } = request.params as { id: string };
      try {
        return await cancelSettlementApproval(id, request.authUser.id);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Settlement approval could not be cancelled.';
        return reply.code(400).send({ message });
      }
    },
  );

  app.post(
    '/admin/shipping-costs',
    {
      preHandler: [authMiddleware.authenticateRequest],
    },
    async (request, reply) => {
      if (request.authUser?.role !== 'admin') {
        return reply.code(403).send({ message: 'Admin access required.' });
      }

      try {
        return await upsertShipmentShippingCost((request.body ?? {}) as ShippingCostInputDto);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Shipping cost could not be saved.';
        return reply.code(400).send({ message });
      }
    },
  );
}
