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

import { apiClient } from '../../lib/api-client';

export type AutoApprovalAttemptOutcome = 'STARTED' | 'APPROVED' | 'BLOCKED' | 'TECHNICAL_FAILURE' | 'UNKNOWN';
export type AutoApprovalAttemptEvent = {
  authorizationNumber?:number;
  id: string;
  outcome: AutoApprovalAttemptOutcome;
  reasonCode: string | null;
  createdAt: string;
};
export type AutoApprovalAttemptSummary = {
  id: string;
  settlementApprovalId: string;
  vendorId: string;
  vendorName: string;
  actorId: string;
  outcome: AutoApprovalAttemptOutcome;
  reasonCode: string | null;
  createdAt: string;
  completedAt: string | null;
  currentSettlementStatus: 'DRAFT' | 'APPROVED' | 'CANCELLED';
  exactSuccessfulAttempt: boolean;
  latestEvent: AutoApprovalAttemptEvent | null;
  eventCount: number;
  recovery?:RecoveryProjection|null;
};
export type AutoApprovalAttemptPage = {
  ok: true;
  writesPerformed: false;
  attempts: AutoApprovalAttemptSummary[];
  nextCursor: string | null;
};
export type AutoApprovalAttemptEventsPage = {
  ok: true;
  writesPerformed: false;
  attempt: Pick<AutoApprovalAttemptSummary, 'id' | 'settlementApprovalId' | 'vendorId' | 'actorId' |
    'outcome' | 'reasonCode' | 'createdAt' | 'completedAt' | 'currentSettlementStatus' | 'exactSuccessfulAttempt' | 'recovery'>;
  events: AutoApprovalAttemptEvent[];
  nextCursor: string | null;
};

export function listAutoApprovalAttempts(filters: {
  vendorId?: string; settlementApprovalId?: string; outcome?: AutoApprovalAttemptOutcome | '';
  reasonCode?: string; cursor?: string;
}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
  return apiClient.get<AutoApprovalAttemptPage>(`/admin/finance/settlement-auto-approval-attempts?${query}`);
}

export function listAutoApprovalAttemptEvents(attemptId: string, cursor?: string) {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  return apiClient.get<AutoApprovalAttemptEventsPage>(
    `/admin/finance/settlement-auto-approval-attempts/${encodeURIComponent(attemptId)}/events${query}`,
  );
}

export type AutoApprovalOperationalError = {
  id: string;
  category: string;
  phase: string;
  errorCode: string;
  vendorId: string | null;
  settlementApprovalId: string | null;
  attemptId: string | null;
  firstOccurredAt: string;
  lastOccurredAt: string;
  occurrenceCount: number;
};
export type AutoApprovalOperationalErrorPage = {
  ok: true;
  writesPerformed: false;
  operationalErrors: AutoApprovalOperationalError[];
  nextCursor: string | null;
};

export function listAutoApprovalOperationalErrors(filters: { vendorId?: string; cursor?: string }) {
  const query = new URLSearchParams();
  if (filters.vendorId) query.set('vendorId', filters.vendorId);
  if (filters.cursor) query.set('cursor', filters.cursor);
  return apiClient.get<AutoApprovalOperationalErrorPage>(
    `/admin/finance/settlement-auto-approval-operational-errors?${query}`,
  );
}

export type SettlementApprovalStatus = 'draft' | 'approved' | 'cancelled';

export type SettlementCancellationReason =
  | 'ALREADY_CANCELLED'
  | 'FINALIZED_REVERSAL_NOT_AUTHORIZED'
  | 'ACTIVE_DEDUCTION_COVERAGE'
  | 'ACTIVE_COMMISSION_INVOICE'
  | 'PAID_PAYOUT'
  | 'CASHLESS_COMPLETED'
  | 'LEGACY_LINEAGE_AMBIGUOUS'
  | 'LEGACY_LINEAGE_INCONSISTENT'
  | 'ACTIVE_CORRECTION_CREDIT_PAYOUT'
  | 'ACTIVE_CORRECTION_DEDUCTION_PAYOUT';

export type SettlementCancellationEligibility = {
  ok: true;
  writesPerformed: false;
  settlementApprovalId: string;
  vendorId: string;
  settlementStatus: SettlementApprovalStatus;
  state: 'eligible' | 'blocked' | 'unknown';
  reason: SettlementCancellationReason | null;
  assessedAt: string;
};

export type DatabaseHealthResponse = {
  ok?: boolean;
  status?: string;
  environment?: string;
  databaseSource?: {
    databaseHost?: string | null;
    databaseName?: string | null;
    databaseSourceLabel?: string | null;
    duplicateDatabaseUrlDefinitionsDetected?: boolean;
    warnings?: string[];
  };
  financeAuditMetadata?: {
    environment?: string;
    databaseHost?: string | null;
    databaseName?: string | null;
    schemaReady?: boolean;
    databaseSourceLabel?: string | null;
    warnings?: string[];
  };
};

export type SettlementApprovalLine = {
  id?: string;
  financeLedgerEntryId: string;
  settlementRefundAdjustmentId?: string | null;
  settlementRefundAdjustmentApplicationId?: string | null;
  lineType: 'SALE' | 'REFUND' | string;
  amountMinor: number;
  commissionMinor: number;
  commissionVatMinor: number;
  payableImpactMinor: number;
  sourceSnapshotJson?: unknown;
  storedSettlementStatus?: string | null;
  derivedSettlementStatus?: string;
  payoutStatus?: string | null;
  eligibilityDecision?: 'included' | 'excluded';
  eligibilityReason?: string;
  refundDetected?: boolean;
  refundCount?: number;
  fulfillmentEvidencePresent?: boolean;
  shippingEvidencePresent?: boolean;
};

export type SettlementApprovalPreview = {
  monetaryEstimate?: {outstandingDirectRefundMinor?:number;cutoff:string;baseNetMinor:number;netPayableMinor:number;applications:Array<{type:string;id:string;amountMinor:number}>};
  ok: true;
  writesPerformed: false;
  vendorId: string;
  periodStart: string | null;
  periodEnd: string | null;
  candidateScope: 'vendor_wide' | 'date_range' | 'selected_orders' | 'selected_allocations';
  candidateSelectionSummary: {
    requestedOrders: string[];
    matchedOrders: string[];
    unmatchedOrders: string[];
    requestedAllocations: string[];
    matchedAllocations: string[];
    unmatchedAllocations: string[];
    candidateRowCount: number;
  };
  selectedOrderDiagnostics?: Array<{
    requestedIdentifier: string;
    matched: boolean;
    matchedOrderNumber: string | null;
    matchedShopifyOrderId: string | null;
    financeLedgerEntryId: string | null;
    candidateIncluded: boolean;
    excludedReason: string | null;
    lockedApprovalId: string | null;
    lockedApprovalStatus: string | null;
    currentSettlementStatus: string | null;
    derivedSettlementStatus: string | null;
  }>;
  summary: {
    grossSalesMinor: number;
    refundTotalMinor: number;
    commissionMinor: number;
    commissionVatMinor: number;
    netPayableMinor: number;
    correctionCreditMinor?: number;
    correctionDeductionMinor?: number;
    outstandingVendorDebtMinor?: number;
    debtOffsetPreviewMinor?: number;
    netPayableAfterDebtOffsetMinor?: number;
    remainingVendorDebtMinor?: number;
    pendingRefundAdjustmentCount?: number;
    pendingRefundAdjustmentTotalMinor?: number;
    netAfterPendingRefundAdjustmentsMinor?: number;
    currency: string;
    eligibleRowCount: number;
    excludedActiveApprovalRowCount: number;
    detectedCommissionRates: number[];
    detectedCommissionVatRates: number[];
    detectedShippingModes: string[];
    detectedFinancialProfileSnapshotIds: string[];
    mixedCommissionRate: boolean;
    mixedCommissionVatRate: boolean;
    mixedShippingMode: boolean;
    candidateQualityWarnings: string[];
  };
  pendingRefundAdjustments?: {
    ok: true;
    writesPerformed: false;
    vendorId: string;
    pendingAdjustmentCount: number;
    pendingAdjustmentTotalMinor: number;
    currentCandidateNetPayableMinor: number | null;
    netAfterPendingRefundAdjustmentsMinor: number | null;
    currencyCode: string | null;
    records: Array<{
      adjustmentId: string;
      originalOrderId: string;
      refundRecordId: string;
      refundFinanceLedgerEntryId: string;
      originalSettlementApprovalId: string | null;
      originalSettlementCommissionInvoiceId: string | null;
      orderLabel?: string;
      refundLabel?: string;
      originalCommissionInvoiceLabel?: string | null;
      amountMinor: number;
      originalAmountMinor?: number;
      appliedAmountMinor?: number;
      remainingAmountMinor?: number;
      status?: 'pending' | 'partially_applied' | 'applied' | 'blocked' | 'cancelled';
      currencyCode: string;
      reason: string;
      previewImpactMinor: number;
    }>;
    diagnosticExclusions?: {
      eligiblePending: number;
      partiallyApplied: number;
      currencyMismatch: number;
      zeroOrInvalidAmount: number;
      alreadyApplied: number;
      blocked: number;
      cancelled: number;
    };
    notes: string[];
  };
  lines: SettlementApprovalLine[];
  correctionCredits?: Array<{ id: string; authorityId: string; amountMinor: number; currency: 'TRY' }>;
  correctionDeductions?: Array<{ id: string; authorityId: string; amountMinor: number; currency: 'TRY' }>;
};

export type SettlementApproval = {
  orderSummary?: import('../../lib/api/contracts').SettlementOrderDetail | null;
  ok: true;
  writesPerformed: boolean;
  id: string;
  createdAt: string;
  vendorId: string;
  status: SettlementApprovalStatus;
  periodStart: string | null;
  periodEnd: string | null;
  scheduledRunDate?: string | null;
  scheduledPeriodEnd?: string | null;
  scheduledCycleKey?: string | null;
  currency: string;
  grossSalesMinor: number;
  refundTotalMinor: number;
  commissionMinor: number;
  commissionVatMinor: number;
  netPayableMinor: number;
  correctionCreditMinor?: number;
  correctionDeductionMinor?: number;
  approvedBy: string | null;
  approvedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  notes: string | null;
  sourceSnapshotJson: unknown;
  lines: SettlementApprovalLine[];
  correctionCreditLines?: Array<{ id: string; creditId: string; amountMinor: number; status: string }>;
  correctionDeductionLines?: Array<{ id: string; deductionId: string; amountMinor: number; status: string }>;
};

export type SettlementApprovalReadiness = {
  ok: true;
  writesPerformed: false;
  settlementApprovalId: string;
  vendorId: string;
  currency: string;
  status: 'DRAFT' | 'APPROVED' | 'CANCELLED';
  classification: 'VERIFIED_BY_EXISTING_CHECKS' | 'BLOCKED' | 'UNKNOWN';
  sourceValidation: {
    evaluated: boolean;
    ok: boolean;
    reasons: Array<{
      settlementApprovalLineId: string;
      financeLedgerEntryId: string;
      code: string;
      reason: string;
      details?: Record<string, unknown>;
    }>;
  };
  blockers: string[];
  missingEvidence: string[];
  adminReviewRequired: true;
};

export type SettlementApprovalSummary = {
  id: string;
  createdAt: string;
  vendorId: string;
  status: SettlementApprovalStatus;
  currency: string;
  grossSalesMinor: number;
  netPayableMinor: number;
  approvedAt: string | null;
  scheduledRunDate?: string | null;
  scheduledPeriodEnd?: string | null;
  scheduledCycleKey?: string | null;
  lineCount: number;
};

export type SettlementApprovalListResponse = {
  ok: true;
  writesPerformed: false;
  vendorId: string;
  approvals: SettlementApprovalSummary[];
};

export type SettlementApprovalAudit = {
  approvalId: string;
  status: SettlementApprovalStatus;
  totals: {
    grossSalesMinor: number;
    refundTotalMinor: number;
    commissionMinor: number;
    commissionVatMinor: number;
    netPayableMinor: number;
    currency: string;
  };
  lines: Array<{
    financeLedgerEntryId: string;
    storedSettlementStatus: string | null;
    derivedSettlementStatus: string;
    payoutStatus: string | null;
    eligibilityDecision: 'included' | 'excluded';
    eligibilityReason: string;
  }>;
};

export type SettlementLogoCommissionInvoicePreview = {
  ok: boolean;
  writesPerformed: false;
  settlementApprovalId: string;
  readiness: {
    canCreateLogoInvoiceLater: boolean;
    blockers: string[];
    warnings: string[];
    billingSnapshotPresent: boolean;
    billingSnapshotSource: 'settlement_approval' | null;
  };
  amounts: {
    commissionAmount: number;
    commissionVatAmount: number;
    expectedGrossInvoiceAmount: number;
    currency: string;
    taxRate: number | null;
    vatIncluded: false;
  };
  vendorBillingReadiness: {
    complete: boolean;
    missingFields: string[];
    logoCustomerCodePresent: boolean;
    logoCustomerIdPresent: boolean;
    logoEinvoiceEligible: boolean | null;
    billingSnapshotPresent: boolean;
    billingSnapshotSource: 'settlement_approval' | null;
  };
  vatRateSource: 'settlement_line_snapshots' | 'blocked_mixed_or_missing';
  detectedVatRates: number[];
  configuredVendorCommissionVatPercent: number | null;
  executionSnapshotGuard: {
    ok: boolean;
    blockers: string[];
    warnings: string[];
    snapshotCompleteness: {
      settlementApprovalFound: boolean;
      settlementApprovalStatus: string | null;
      lineCount: number;
      executionLineCount: number;
      [key: string]: unknown;
    };
    detectedCommissionRates: number[];
    detectedCommissionVatRates: number[];
    detectedShippingModes: string[];
    requiredSnapshotsPresent: boolean;
  };
  immutableRequestSnapshot: {
    status: 'READY' | 'BLOCKED';
    payloadBuilderVersion: string;
    blockers: string[];
    warnings: string[];
    requestSnapshotPresent: boolean;
  };
  logoPayloadPreview: Record<string, unknown> | null;
};

export type SettlementCommissionInvoiceRecord = {
  id: string;
  createdAt: string;
  updatedAt: string;
  settlementApprovalId: string;
  vendorId: string;
  provider: string;
  status: 'pending' | 'created' | 'failed' | 'cancelled' | 'unknown' | string;
  providerInvoiceId: string | null;
  providerUuid: string | null;
  providerEttn: string | null;
  invoiceNo: string | null;
  invoiceDate?: string | null;
  invoiceTotalMinor?: number | null;
  invoiceCurrency?: string | null;
  gibStatus?: string | null;
  gibStatusCode?: string | null;
  documentStatus?: string | null;
  documentStatusCode?: string | null;
  documentType?: string | null;
  lastProviderSyncedAt?: string | null;
	  failureCode: string | null;
	  failureMessage: string | null;
	  failedAt: string | null;
	  unknownReason?: string | null;
	  unknownAt?: string | null;
	  reconciliationStatus?: string | null;
	  reconciliationEvidenceSnapshot?: SettlementCommissionInvoiceSnapshotMetadata;
	  reconciliationEvidence?: SettlementCommissionInvoiceReconciliationEvidence | null;
	  reconciledAt?: string | null;
	  reconciledBy?: string | null;
  retryCount: number;
  lastRetriedAt: string | null;
  cancelledAt: string | null;
  requestSnapshot: SettlementCommissionInvoiceRequestSnapshotMetadata;
  responseSnapshot: SettlementCommissionInvoiceSnapshotMetadata;
  documentSnapshot: SettlementCommissionInvoiceSnapshotMetadata;
};

export type SettlementCommissionInvoiceSnapshotMetadata = {
  present: boolean;
  type: string;
  topLevelKeys: string[];
  approximateSizeBytes: number;
};

export type SettlementCommissionInvoiceReconciliationEvidence = {
  reconciliationStatus: string | null;
  matched: boolean | null;
  invoiceNo: string | null;
  invoiceDate: string | null;
  invoiceTotalMinor: number | null;
  invoiceCurrency: string | null;
  gibStatus: string | null;
  gibStatusCode: number | null;
  documentStatus: string | null;
  documentStatusCode: number | null;
  documentType: string | null;
  warnings: string[];
};

export type SettlementCommissionInvoiceRequestSnapshotMetadata = SettlementCommissionInvoiceSnapshotMetadata & {
  requestSnapshotPresent: boolean;
  payloadBuilderVersion: string | null;
  requestBuiltAt: string | null;
  snapshotSource: 'immutable_settlement_truth' | null;
};

export type SettlementCommissionInvoiceRecordsResponse = {
  ok: true;
  writesPerformed: false;
  settlementApprovalId: string;
  records: SettlementCommissionInvoiceRecord[];
};

export type PersistSettlementLogoCommissionInvoiceRequestSnapshotResponse = {
  ok: boolean;
  writesPerformed: boolean;
  settlementApprovalId: string;
  provider: string;
  status: 'pending' | 'blocked';
  blockers: string[];
  warnings: string[];
  record: SettlementCommissionInvoiceRecord | null;
  requestSnapshot: SettlementCommissionInvoiceRequestSnapshotMetadata | null;
};

export type SettlementCommissionInvoiceDiagnostics = {
  ok: true;
  writesPerformed: false;
  record: {
    id: string;
    settlementApprovalId: string;
    vendorId: string;
    provider: string;
    status: string;
    retryCount: number;
      environmentGuard: {
        allowed: boolean;
        environment: 'test' | 'production' | null;
        expectedTenantConfigured: boolean;
        actualTenantPresent: boolean;
        tenantValidationStatus: 'skipped' | 'passed' | 'blocked_missing_actual' | 'blocked_mismatch';
        tenantValidation: {
          expectedTenantConfigured: boolean;
          expectedTenantIdPresent: boolean;
          expectedTenantId: string | null;
          actualTenantPresent: boolean;
          actualTenantIdPresent: boolean;
          actualTenantId: string | null;
          tenantValidationStatus: 'skipped' | 'passed' | 'blocked_missing_actual' | 'blocked_mismatch';
          status: 'skipped' | 'passed' | 'blocked_missing_actual' | 'blocked_mismatch';
        };
        blockers: string[];
        warnings: string[];
      } | null;
    executionContract: {
      ok: boolean;
      writesPerformed: false;
      settlementCommissionInvoiceId: string;
      status: 'READY' | 'BLOCKED';
      recordStatus: string | null;
      requestSnapshotPresent: boolean;
      payloadPresent: boolean;
      snapshotSource: 'immutable_settlement_truth' | null;
      payloadBuilderVersion: string | null;
      requestBuiltAt: string | null;
      blockers: string[];
    };
    providerIdentifiers: {
      providerInvoiceId: string | null;
      providerUuid: string | null;
      providerEttn: string | null;
      invoiceNo: string | null;
    };
    invoiceMetadata?: {
      invoiceDate: string | null;
      invoiceTotalMinor: number | null;
      invoiceCurrency: string | null;
      gibStatus: string | null;
      gibStatusCode: string | null;
      documentStatus: string | null;
      documentStatusCode: string | null;
      documentType: string | null;
      lastProviderSyncedAt: string | null;
    };
    timestamps: Record<string, string | null>;
    snapshots: {
      request: SettlementCommissionInvoiceRequestSnapshotMetadata;
      response: SettlementCommissionInvoiceSnapshotMetadata;
      document: SettlementCommissionInvoiceSnapshotMetadata;
    };
    failure: {
      failureCode: string | null;
      failureMessage: string | null;
    };
    unknown: {
      reason: string | null;
      unknownAt: string | null;
      reconciliationState: string | null;
	      reconciledAt: string | null;
	      reconciledBy: string | null;
	      reconciliationEvidence: SettlementCommissionInvoiceSnapshotMetadata;
	      reconciliationEvidenceSafe: SettlementCommissionInvoiceReconciliationEvidence | null;
	    };
  };
};

export type ExecuteSettlementLogoCommissionInvoiceCreateResponse = {
  ok: boolean;
  writesPerformed: boolean;
  externalApiCallAttempted: boolean;
  settlementCommissionInvoiceId: string;
  status: 'blocked' | 'created' | 'failed' | 'unknown' | string;
  blockers: string[];
	  warnings: string[];
	  environmentGuard: SettlementCommissionInvoiceDiagnostics['record']['environmentGuard'] | null;
	  record: SettlementCommissionInvoiceRecord | null;
	  providerResult: {
	    httpStatus: number | null;
	    invoiceId: string | null;
	    uuid: string | null;
	    ettn: string | null;
	    invoiceNo: string | null;
	  } | null;
	  reconciliation: {
	    attempted: boolean;
	    status: string | null;
	    matched: boolean;
	    invoiceNo: string | null;
	    invoiceDate: string | null;
	    invoiceTotalMinor: number | null;
	    invoiceCurrency: string | null;
	    warnings: string[];
	  };
	};

export type LogoOutgoingInvoiceSyncPreview = {
  ok: boolean;
  writesPerformed: false;
  blockers: string[];
  warnings: string[];
	  record: {
	    id: string;
	    status: string;
	    providerUuid: string | null;
	    invoiceNo: string | null;
	    providerInvoiceId: string | null;
	    providerEttn: string | null;
	    expectedInvoiceTotalMinor: number | null;
	  } | null;
	  search: {
	    dateStart: string;
	    dateEnd: string;
	    pagesChecked: number;
	    totalProviderCount: number;
	    matched: boolean;
	    ambiguity: boolean;
	  };
	  matchedInvoice: null | {
	    id: string | null;
	    uuid: string | null;
	    uuId: string | null;
	    invoiceId: string | null;
	    salesInvoiceId: string | null;
	    invoiceNumber: string | null;
	    invoiceNo: string | null;
	    documentNumber: string | null;
	    number: string | null;
	    date: string | null;
	    issueDate: string | null;
	    amount: number | null;
	    total: number | null;
	    currency: string | null;
	    status: string | null;
	    statusCode: number | null;
	    eType: string | null;
	    eGovermentType: string | null;
	    eGovermentTypeDesc: string | null;
	    connectStatusDescription: string | null;
	    connectStatusCode: number | null;
	    accountingStatusSummary: Record<string, unknown>;
	    customerDisplayName: string | null;
	  };
	  candidateInvoices: Array<{
	    id: string | null;
	    uuid: string | null;
	    uuId: string | null;
	    invoiceId: string | null;
	    salesInvoiceId: string | null;
	    date: string | null;
	    issueDate: string | null;
	    amount: number | null;
	    total: number | null;
	    currency: string | null;
	    status: string | null;
	    statusCode: number | null;
	    eType: string | null;
	    eGovermentType: string | null;
	    eGovermentTypeDesc: string | null;
	    invoiceNumber?: string;
	    invoiceNo?: string;
	    documentNumber?: string;
	    number?: string;
	    type: string | null;
	    customerDisplayName?: string;
	    matchSignals: {
	      providerInvoiceIdEqualsId: boolean;
	      invoiceIdEqualsProviderInvoiceId: boolean;
	      salesInvoiceIdEqualsProviderInvoiceId: boolean;
	      providerUuidEqualsUuid: boolean;
	      providerUuidEqualsUuId: boolean;
	      invoiceNumberPresent: boolean;
	      amountNearRecordTotal: boolean;
	    };
	  }>;
  providerFieldsObserved: string[];
  mappedFields: {
    providerUuid: string | null;
    providerInvoiceId: string | null;
    providerEttn: string | null;
    gibStatus: string | null;
    gibStatusCode: number | null;
    documentStatus: string | null;
    documentStatusCode: number | null;
    documentType: string | null;
    invoiceDate: string | null;
    invoiceTotalMinor: number | null;
    invoiceCurrency: string | null;
    invoiceNoCandidate: string | null;
    invoiceNumberAvailable: boolean;
    invoiceNumberSource: string;
    invoiceNumberRecoveryPossible: boolean;
  };
};

export type PersistLogoSalesInvoiceSyncResponse = {
  ok: boolean;
  writesPerformed: boolean;
  settlementCommissionInvoiceId: string;
  status: 'synced' | 'blocked' | string;
  blockers: string[];
  warnings: string[];
  record: SettlementCommissionInvoiceRecord | null;
  preview: LogoOutgoingInvoiceSyncPreview | null;
};

export type SettlementApprovalPreviewInput = {
  vendorId: string;
  periodStart?: string | null;
  periodEnd?: string | null;
  candidateScope?: 'vendor_wide' | 'date_range' | 'selected_orders' | 'selected_allocations';
  selectedOrderIds?: string[];
  selectedShopifyOrderIds?: string[];
  selectedAllocationIds?: string[];
};

export type SettlementApprovalCreateInput = SettlementApprovalPreviewInput & {
  notes?: string | null;
};

export function getDatabaseHealth() {
  return apiClient.get<DatabaseHealthResponse>('/health/db', { skipVendorContext: true });
}

export function previewSettlementApproval(input: SettlementApprovalPreviewInput) {
  return apiClient.post<SettlementApprovalPreview>('/admin/finance/settlement-approvals/preview', input);
}

export function createSettlementApprovalDraft(input: SettlementApprovalCreateInput) {
  return apiClient.post<SettlementApproval>('/admin/finance/settlement-approvals', input);
}

export function listSettlementApprovals(vendorId: string) {
  return apiClient.get<SettlementApprovalListResponse>(
    `/admin/finance/settlement-approvals?vendorId=${encodeURIComponent(vendorId)}`,
  );
}

export type SettlementHistoryQuery = {
  limit?: number; cursor?: string; status?: SettlementApprovalStatus | 'all'; periodKey?: string;
  highValueOnly?: boolean; workflow?: 'all' | 'needs_review' | 'ready_for_approval' | 'refund_review' | 'vendor_hold' | 'approved' | 'paid';
  search?: string; searchVendorName?: string;
};
export type SettlementHistoryPage = SettlementApprovalListResponse & {
  hasMore: boolean | null; nextCursor: string | null;
  searchState?: 'MORE_MATCHES' | 'MORE_CANDIDATES' | 'EXHAUSTED';
  candidatesScanned?: number; candidateBatchCount?: number;
};
export type SettlementPeriodPage = { ok: true; writesPerformed: false; vendorId: string;
  periods: Array<{ value: string; label: string }>; hasMore: boolean; nextCursor: string | null };
export type SettlementWorkflowCounts = Record<NonNullable<SettlementHistoryQuery['workflow']>, number>;
export type SettlementWorkflowCountsResponse = { ok: true; writesPerformed: false; vendorId: string; counts: SettlementWorkflowCounts };
export function listSettlementHistory(vendorId: string, filters: SettlementHistoryQuery = {}, signal?: AbortSignal) {
  const query = new URLSearchParams({ vendorId, pagination: 'cursor' });
  for (const [key, value] of Object.entries(filters)) if (value !== undefined) query.set(key, String(value));
  return apiClient.get<SettlementHistoryPage>(`/admin/finance/settlement-approvals?${query}`, { signal });
}
export function listSettlementPeriods(vendorId: string, filters: { limit?: number; cursor?: string } = {}, signal?: AbortSignal) {
  const query = new URLSearchParams({ vendorId });
  for (const [key, value] of Object.entries(filters)) if (value !== undefined) query.set(key, String(value));
  return apiClient.get<SettlementPeriodPage>(`/admin/finance/settlement-approvals/periods?${query}`, { signal });
}
export function getSettlementWorkflowCounts(vendorId: string, signal?: AbortSignal) {
  return apiClient.get<SettlementWorkflowCountsResponse>(`/admin/finance/settlement-approvals/workflow-counts?${new URLSearchParams({ vendorId })}`, { signal });
}

export function getSettlementApproval(id: string) {
  return apiClient.get<SettlementApproval>(`/admin/finance/settlement-approvals/${encodeURIComponent(id)}`);
}

export function getSettlementApprovalReadiness(id: string) {
  return apiClient.get<SettlementApprovalReadiness>(`/admin/finance/settlement-approvals/${encodeURIComponent(id)}/readiness`);
}

export function getSettlementCancellationEligibility(id: string, vendorId: string, signal?: AbortSignal) {
  const query = new URLSearchParams({ vendorId });
  return apiClient.get<SettlementCancellationEligibility>(
    `/admin/finance/settlement-approvals/${encodeURIComponent(id)}/cancellation-eligibility?${query}`,
    { signal },
  );
}

export function approveSettlementApproval(id: string) {
  return apiClient.post<SettlementApproval>(`/admin/finance/settlement-approvals/${encodeURIComponent(id)}/approve`, {});
}

export function cancelSettlementApproval(id: string) {
  return apiClient.post<SettlementApproval>(`/admin/finance/settlement-approvals/${encodeURIComponent(id)}/cancel`, {});
}

export function getSettlementApprovalAudit(id: string) {
  return apiClient.get<SettlementApprovalAudit>(`/admin/finance/settlement-approvals/${encodeURIComponent(id)}/audit`);
}

export function previewSettlementLogoCommissionInvoice(id: string) {
  return apiClient.post<SettlementLogoCommissionInvoicePreview>(
    `/admin/finance/settlement-approvals/${encodeURIComponent(id)}/logo-commission-invoice-preview`,
    {},
  );
}

export function persistSettlementLogoCommissionInvoiceRequestSnapshot(id: string) {
  return apiClient.post<PersistSettlementLogoCommissionInvoiceRequestSnapshotResponse>(
    `/admin/finance/settlement-approvals/${encodeURIComponent(id)}/logo-commission-invoice-request-snapshot`,
    {},
  );
}

export function getSettlementCommissionInvoiceRecords(id: string) {
  return apiClient.get<SettlementCommissionInvoiceRecordsResponse>(
    `/admin/finance/settlement-approvals/${encodeURIComponent(id)}/commission-invoice-records`,
  );
}

export function getSettlementCommissionInvoiceDiagnostics(id: string) {
  return apiClient.get<SettlementCommissionInvoiceDiagnostics>(
    `/admin/finance/commission-invoices/${encodeURIComponent(id)}`,
  );
}

export function executeSettlementLogoCommissionInvoiceCreate(
  id: string,
  input: { confirmLogoCreate: true },
) {
  return apiClient.post<ExecuteSettlementLogoCommissionInvoiceCreateResponse>(
    `/admin/finance/commission-invoices/${encodeURIComponent(id)}/logo-isbasi/create`,
    input,
  );
}

export function previewLogoOutgoingInvoiceSync(id: string) {
  return apiClient.get<LogoOutgoingInvoiceSyncPreview>(
    `/admin/finance/commission-invoices/${encodeURIComponent(id)}/logo-isbasi/outgoing-invoice-sync-preview`,
  );
}

export function persistLogoSalesInvoiceSync(
  id: string,
  input: { confirmLogoSalesInvoiceSync: true },
) {
  return apiClient.post<PersistLogoSalesInvoiceSyncResponse>(
    `/admin/finance/commission-invoices/${encodeURIComponent(id)}/logo-isbasi/sales-invoice-sync`,
    input,
  );
}
