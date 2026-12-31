export type FinanceSummaryDto = {
  grossSales: string;
  refunds: string;
  netRevenue: string;
  platformFee: string;
  commissionVat: string;
  shippingDeductions: string;
  payoutEstimate: string;
  payoutStatus: string;
  pendingReviewBalance: string;
  accruedBalance: string;
  payableBalance: string;
  heldBalance: string;
  refundedBalance: string;
  pendingSettlement: string;
  vendorBalance: string;
  outstandingVendorDebt: string;
  netPayableAfterDebt: string;
};

export type PayoutBatchStatusDto =
  | 'draft'
  | 'review'
  | 'approved'
  | 'cancelled'
  | 'execution_pending'
  | 'paid'
  | 'paid_placeholder'
  | 'cashless_completed';

export type AllocationFinanceSummaryDto = {
  available: boolean;
  resolutionStatus:
    | 'resolved'
    | 'no_active_sale_ledger'
    | 'multiple_active_sale_ledgers'
    | 'transfer_in_progress'
    | 'transfer_failed'
    | 'economic_owner_mismatch'
    | 'finance_record_unavailable'
    | 'missing_finance_snapshot'
    | 'ambiguous_settlement_authority'
    | 'ambiguous_payout_authority';
  productValue: string | null;
  commission: string | null;
  commissionVat: string | null;
  shippingDeduction: string | null;
  shippingDeductionStatus: 'available' | 'pending' | 'unavailable';
  primaryPayable: {
    type: 'estimated' | 'approved' | 'paid_payout_contribution' | 'cashless_offset_contribution';
    amount: string;
  } | null;
  settlementStatus: SettlementDto['status'] | null;
  payoutStatus: PayoutBatchStatusDto | 'pending' | 'approved' | 'paid' | 'hold' | null;
  paidAt: string | null;
};

export type PayoutBatchSummaryDto = {
  eligibleRowCount: number;
  eligibleSettlementCount?: number;
  eligibleClosureCount?: number;
  eligibleCreditCount: number;
  eligibleCreditAmount: string;
  eligibleNetAmount: string;
  blockedRowCount: number;
  outstandingDebtAmount: string;
  debtOffsetPreviewAmount: string;
  netEligibleAfterDebtOffset: string;
  remainingDebtAfterPreview: string;
  latestBatch: PayoutBatchDto | null;
};

export type LatestCompletedPaymentDto = {
  id: string;
  netAmount: string;
  currency: string;
  paidAt: string;
};

export type VendorDebtHistoryProductDto = {
  title: string | null;
  sku: string | null;
  quantity: number;
};

export type VendorDebtHistoryOffsetDto = {
  id: string;
  createdAt: string;
  payoutBatchId: string | null;
  payoutBatchStatus: string | null;
  offsetAmountMinor: number;
  remainingDebtAfterEventMinor: number;
};

export type VendorDebtHistoryEventDto = {
  id: string;
  createdAt: string;
  type: 'VENDOR_DEBT_CREATED' | 'VENDOR_DEBT_OFFSET' | 'MANUAL_ADJUSTMENT' | 'DEBT_WAIVED' | 'PAYABLE_EARNED' | string;
  label: string;
  vendorId: string;
  vendorName: string | null;
  orderNumber: string | null;
  shopifyOrderId: string | null;
  orderCreatedAt: string | null;
  refundReference: string | null;
  refundRecordId: string | null;
  payoutBatchId: string | null;
  payoutBatchStatus: string | null;
  itemCount: number;
  productCount: number;
  products: VendorDebtHistoryProductDto[];
  amountMinor: number;
  debtAmountMinor: number;
  remainingDebtAfterEventMinor: number;
  sourceReference: string;
  financeLedgerEntryId: string | null;
  calculation: {
    refundMinor: number | null;
    commissionReversalMinor: number | null;
    commissionVatReversalMinor: number | null;
    vendorDebtMinor: number | null;
    debtOffsetMinor: number | null;
    formula: string | null;
  };
  offsetHistory: VendorDebtHistoryOffsetDto[];
};

export type VendorDebtHistoryDto = {
  ok: true;
  writesPerformed: false;
  vendorId: string;
  currency: string;
  summary: {
    outstandingDebtMinor: number;
    totalDebtCreatedMinor: number;
    totalDebtOffsetMinor: number;
    remainingDebtMinor: number;
    lastDebtActivityAt: string | null;
  };
  events: VendorDebtHistoryEventDto[];
};

export type VendorFinancialProfileDto = {
  vendorId: string;
  commissionPercent: string;
  commissionVatPercent: string;
  deductShippingEnabled: boolean;
  shippingMode: 'disabled' | 'fixed' | 'external_provider';
  fixedShippingFee: string | null;
  settlementDelayDays: number;
  settlementFrequencyType: 'WEEKLY' | 'BIWEEKLY';
  weeklySettlementDay: 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY';
  autoSettlementDraftEnabled: boolean;
  autoSettlementApproveEnabled: boolean;
  autoSettlementInvoiceEnabled: boolean;
  active: boolean;
  source: 'configured' | 'default';
};

export type PayoutCalculationDto = {
  grossAmount: string;
  commission: string;
  commissionVat: string;
  shippingDeduction: string;
  shippingVatAmount: string;
  shippingDeductionSource: 'none' | 'fixed' | 'external_provider';
  shippingCostProvider: string | null;
  shippingCostSnapshot: string | null;
  shippingCostStatus: 'snapshot' | 'pending_provider_cost' | 'not_applicable';
  refundImpact: string;
  estimatedPayout: string;
  shippingApplied: boolean;
  shippingMode: 'disabled' | 'fixed' | 'external_provider';
  profileSource: 'snapshot' | 'current' | 'default';
  commissionPercent: string;
  commissionVatPercent: string;
};

export type ShippingCostDto = {
  id: string;
  vendorId: string;
  allocationId: string;
  sourceShopifyOrderId: string;
  sourceShopifyFulfillmentId: string | null;
  providerName: string;
  providerReference: string | null;
  shippingCost: string;
  shippingVatAmount: string | null;
  currency: string;
  status: 'pending' | 'confirmed' | 'disputed' | 'ignored';
  sourceType: 'manual' | 'imported' | 'external_provider';
  createdAt: string;
  updatedAt: string;
};

export type ShippingCostInputDto = {
  vendorId: string;
  allocationId?: string;
  financeLedgerEntryId?: string;
  providerName: string;
  providerReference?: string | null;
  shippingCost: number;
  shippingVatAmount?: number | null;
  currency?: string;
  status?: ShippingCostDto['status'];
  sourceType?: ShippingCostDto['sourceType'];
  sourceShopifyFulfillmentId?: string | null;
};

export type SettlementDto = {
  status: 'pending' | 'accruing' | 'payable' | 'partially_refunded' | 'held' | 'settled' | 'disputed' | 'cashless_completed';
  payoutReady: boolean;
  eligibleAt: string | null;
  accruedAt: string | null;
  payableAt: string | null;
  settledAt: string | null;
  holdReason: string | null;
  note: string;
  review: {
    approvalId: string;
    approvalStatus: 'draft' | 'approved';
    commissionInvoiceId: string | null;
    commissionInvoiceStatus: string | null;
    invoiceNo: string | null;
    providerUuid: string | null;
  } | null;
};

export type PayoutBatchReferenceDto = {
  id: string;
  status: PayoutBatchStatusDto;
  netAmount: string;
  r1OffsetAmount: string;
  r1ApprovedPayable: string | null;
  createdAt: string;
  paidAt: string | null;
  paymentReference: string | null;
};

export type SettlementRefundAdjustmentReferenceDto = {
  id: string;
  status: 'pending' | 'partially_applied' | 'applied' | 'blocked' | 'cancelled';
  amountMinor: number;
  originalAmountMinor: number;
  appliedAmountMinor: number;
  remainingAmountMinor: number;
  currencyCode: string;
  reason: string;
  originalSettlementApprovalId: string | null;
  originalSettlementApprovalLineId: string | null;
  originalSettlementCommissionInvoiceId: string | null;
  appliedSettlementApprovalId: string | null;
  appliedSettlementApprovalLineId: string | null;
  blockedReason: string | null;
  createdAt: string;
  updatedAt: string;
  applications?: Array<{
    id: string;
    settlementApprovalId: string;
    settlementApprovalLineId: string;
    amountMinor: number;
    currencyCode: string;
    status: 'active' | 'cancelled';
    createdAt: string;
    updatedAt: string;
  }>;
  events?: Array<{
    id: string;
    eventType: 'created' | 'partially_applied' | 'applied' | 'application_cancelled' | 'adjustment_cancelled';
    createdAt: string;
    metadataJson?: unknown;
  }>;
  references?: {
    orderLabel: string;
    refundLabel: string;
    originalSettlementLabel: string | null;
    originalCommissionInvoiceLabel: string | null;
  };
};

export type FinanceRecordDto = {
  id: string;
  type: string;
  amount: string;
  status: string;
  payoutStatus: string;
  description: string | null;
  relatedOrderId: string | null;
  relatedOrderNumber: string | null;
  relatedReturnId: string | null;
  relatedRefundId: string | null;
  createdAt: string;
  payoutCalculation: PayoutCalculationDto | null;
  settlement: SettlementDto;
  payoutBatch: PayoutBatchReferenceDto | null;
  settlementRefundAdjustments: SettlementRefundAdjustmentReferenceDto[];
  splitFinanceSummary: SplitFinanceSummaryDto | null;
};

export type SplitFinanceSummaryDto = {
  splitEventId: string;
  sourceAllocationId: string;
  childAllocationId: string;
  sourceFinanceLedgerEntryId: string | null;
  remainingFinanceLedgerEntryId: string | null;
  childFinanceLedgerEntryId: string | null;
  lineageRole: 'source' | 'child';
  splitReason: string;
  splitCreatedAt: string;
  refundedChildSaleBasis?: boolean;
  refundOffsetStatus?: 'settlement_review_pending' | null;
};

export type ReturnFinanceRecordDto = {
  id: string;
  category: string;
  amount: number;
  status: string;
  date: string;
  settlementRefundAdjustments: SettlementRefundAdjustmentReferenceDto[];
};

export type ReturnFinanceRecordsResponseDto = {
  records: ReturnFinanceRecordDto[];
};

export type FinanceDashboardDto = {
  summary: FinanceSummaryDto;
  profile: VendorFinancialProfileDto;
  payoutBatchSummary: PayoutBatchSummaryDto;
  records: FinanceRecordDto[];
};

export type FinanceDashboardSummaryDto = {
  summary: Pick<FinanceSummaryDto, 'grossSales' | 'refunds' | 'netRevenue' | 'payoutEstimate'>;
  latestCompletedPayment: LatestCompletedPaymentDto | null;
};

export type VendorFinancialProfileUpdateDto = {
  commissionPercent?: number;
  commissionVatPercent?: number;
  deductShippingEnabled?: boolean;
  shippingMode?: 'disabled' | 'fixed' | 'external_provider';
  fixedShippingFee?: number | null;
  settlementDelayDays?: number;
  settlementFrequencyType?: 'WEEKLY' | 'BIWEEKLY';
  weeklySettlementDay?: 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY';
  autoSettlementDraftEnabled?: boolean;
  autoSettlementApproveEnabled?: boolean;
  autoSettlementInvoiceEnabled?: boolean;
  active?: boolean;
};

export type PayoutBatchLineDto = {
  id: string;
  financeLedgerEntryId: string;
  amountSnapshot: string;
  createdAt: string;
};

export type PayoutBatchDto = {
  /** Admin-only detail projection; never inferred for historical payments. */
  compatiblePayment?: {settlementId:string;contract:string;status:string;amountMinor:number;currency:string;
    destination:null|{iban:string;beneficiary:string;profileId:string;version:number;recordedBy:string;recordedAt:string;capturedBy:string;capturedAt:string};
    paymentReference:string|null;cancelledBy:string|null;cancellationReason:string|null;confirmedEftNotSent:boolean};

  id: string;
  vendorId: string;
  status: PayoutBatchStatusDto;
  grossAmount: string;
  commissionAmount: string;
  commissionVatAmount: string;
  shippingDeductionAmount: string;
  refundAmount: string;
  correctionCreditAmount: string;
  correctionDeductionAmount: string;
  payableBeforeDebtOffset: string;
  outstandingDebtAmount: string;
  debtOffsetAmount: string;
  netAmount: string;
  r1OffsetAmount: string;
  r1RefundOffsetAmount: string | null;
  r1DebtOffsetAmount: string | null;
  r1ApprovedPayable: string | null;
  remainingDebtAmount: string;
  currency: string;
  createdByUserId: string | null;
  paidAt: string | null;
  paidByUserId: string | null;
  eftExecutedAt: string | null;
  eftDeclaredAt: string | null;
  eftAttestedAt: string | null;
  eftAttestedByUserId: string | null;
  paymentReference: string | null;
  internalNote: string | null;
  createdAt: string;
  updatedAt: string;
  lineCount: number;
  warning: string | null;
  lines?: PayoutBatchLineDto[];
  correctionCreditLines?: Array<{ id: string; settlementCreditLineId: string; amountMinor: number; status: string }>;
  correctionDeductionLines?: Array<{ id: string; settlementDeductionLineId: string; amountMinor: number; status: string }>;
  approvedDeductionLines?: Array<{ id: string; coverageId: string; amountMinor: number; status: string }>;
};

export type SettlementPaymentPreparation =
  | {kind:'PAYOUT';batch:PayoutBatchDto}
  | {kind:'FINANCIAL_CLOSURE_NO_EFT';settlementId:string};

export type PreparePayoutBatchDto = {
  vendorId: string;
};

export type MarkPayoutBatchPaidDto = {
  paidAt: string;
  eftDeclaredAt?: string | null;
  paymentReference?: string | null;
  internalNote?: string | null;
};

/** WP1 read contracts. Decimal-string minor units avoid aggregate precision loss.
 * These are observations, never payment/continuation grants. */
export type FinanceVerification = 'VERIFIED' | 'UNKNOWN' | 'ESTIMATE';
export type FinanceTypedReference = {type:'SETTLEMENT'|'PAYMENT'|'REFUND_ADJUSTMENT'|'VENDOR_DEBT'|'CORRECTION_CREDIT'|'CORRECTION_DEDUCTION'|'DIRECT_REFUND';id:string};
export type FinanceQuantityEvidence = {status:'VERIFIED';quantity:string;allocationItemIds:string[];provenance:string} | {status:'UNKNOWN'|'NOT_APPLICABLE';quantity:null};
export type FinanceCursorScope = {
  version:1;audience:'ADMIN'|'VENDOR';vendorId:string|null;contract:string;
  filters:Record<string,string>;reference:FinanceTypedReference|null;
  dateMeaning:'ledger.createdAt'|'paidAt'|'approvedAt'|'source.establishedAt'|'preparation.createdAt';
  timezone:'Europe/Istanbul';startInclusive:string|null;endExclusive:string|null;
};
export type FinancePositionAmount = {currency:string;contract:string;position:string;knownSubtotalMinor:string;totalMinor:string|null;verification:FinanceVerification;records:number;unknownRecords:number};
export type FinanceSettlementPosition = {
  settlementId:string;vendorId:string;currency:string;contract:string;status:string;
  headerNetMinor:string;grossSalesMinor:string;refundTotalMinor:string;commissionMinor:string;commissionVatMinor:string;correctionCreditMinor:string;correctionDeductionMinor:string;lineIds:string[];ledgerIds:string[];
  verification:'VERIFIED'|'UNKNOWN';reason:string|null;
  currentAuthority:boolean;approvedUnpaid:boolean;preparedMinor:string|null;
  historicalExecutableMinor:string|null;held:boolean|null;zeroClosure:boolean;
  preparation?:SettlementPreparationEligibility;
};
export type FinanceSourcePosition = {
  reference:FinanceTypedReference;vendorId:string;currency:string;establishedAt:string|null;
  originalMinor:string;legacyAppliedMinor:string|null;legacyReservedMinor:string|null;
  legacySettlementProvisionalMinor:string;legacySettlementFinalizedMinor:string;legacyReleasedMinor:string;approvedCoverageMinor:string;
  targetProvisionalMinor:string;targetFinalizedMinor:string;targetReleasedMinor:string;
  availableMinor:string|null;verification:'VERIFIED'|'UNKNOWN';reason:string|null;
};
export type FinancePaymentPosition = {payoutId:string;vendorId:string;currency:string;status:string;amountMinor:string;paidAt:string|null;kind:'RECORDED_PAYMENT'|'HISTORICAL_CASHLESS'|'PREPARED'|'HISTORY';contract:string;settlementId:string|null;verification:'VERIFIED'|'UNKNOWN';reason:string|null};
export type FinancePositionDto = {
  version:1;asOf:string;timezone:'Europe/Istanbul';scope:{audience:'ADMIN'|'VENDOR';vendorId:string|null};
  readOnly:true;executionPermission:false;
  amounts:FinancePositionAmount[];settlements:FinanceSettlementPosition[];sources:FinanceSourcePosition[];payments:FinancePaymentPosition[];
  pipeline:Array<{ledgerId:string;vendorId:string;currency:'TRY';position:'PENDING_MATURITY'|'ELIGIBLE_UNAPPROVED'|'UNKNOWN';netMinor:number|null;reason:string|null}>;
  coverage:{vendors:number;settlements:number;sources:number;unknown:number};
  /** Admin-only complete attributable buckets; same snapshot and existing rules. */
  vendorBreakdown?:Array<{vendorId:string;vendorName:string;amounts:FinancePositionAmount[];coverage:{vendors:number;settlements:number;sources:number;unknown:number}}>;
  /** Held/prepared overlap approved-unpaid; do not add them to entitlement. */
  subsetsMayOverlap:true;
};

/** Read-only allowlist; provenance JSON and product descriptors never cross this boundary. */
export type SettlementQuantity = {verification:'VERIFIED'|'UNKNOWN'|'NOT_APPLICABLE';total:string|null;knownSubtotal:string;records:number;unknownRecords:number};
export type SettlementOrderRow = {localOrderId:string|null;orderNumber:string|null;association:'VERIFIED'|'UNKNOWN';lineIds:string[];ledgerIds:string[];quantity:SettlementQuantity;salesMinor:string;commissionMinor:string;commissionVatMinor:string;netSaleEntitlementMinor:string};
export type SettlementPreparationEligibility = {
  kind:'PAYOUT'|'FINANCIAL_CLOSURE_NO_EFT'|'UNAVAILABLE';
  reason:string|null;
};
export type SettlementOrderDetail = {
 preparation?:SettlementPreparationEligibility;
 version:1;asOf:string;timezone:'Europe/Istanbul';readOnly:true;settlementId:string;vendorId:string;currency:string;status:string;contract:string;currentAuthority:boolean;verification:'VERIFIED'|'UNKNOWN';reason:string|null;
 createdAt:string;approvedAt:string|null;cancelledAt:string|null;
 totals:{salesMinor:string;refundMinor:string;commissionMinor:string;commissionVatMinor:string;netMinor:string;correctionCreditMinor:string;correctionDeductionMinor:string;baseNetMinor:string|null};
 quantity:SettlementQuantity;orders:SettlementOrderRow[];
 directRefunds:Array<{lineId:string;ledgerId:string;reference?:FinancialSourceReference;localOrderId:string|null;amountMinor:string;commissionMinor:string;commissionVatMinor:string;payableImpactMinor:string;quantity:SettlementQuantity}>;
 applications:Array<{id:string;type:string;reference?:FinancialSourceReference;amountMinor:string;signedEffectMinor:string;representation:'HISTORICAL_LINE'|'HISTORICAL_CORRECTION'|'TARGET_APPLICATION';includedInBase:boolean;status:string}>;
 payments:FinancePaymentPosition[];replacesSettlementId:string|null;replacementSettlementId:string|null;
};
export type SettlementRegistry = {version:1;asOf:string;vendorId:string;readOnly:true;page:RegistryPage;coverage:{limit:50;returned:number;hasMore:boolean;complete:boolean};settlements:Array<Pick<SettlementOrderDetail,'preparation'|'settlementId'|'vendorId'|'currency'|'status'|'createdAt'|'approvedAt'|'cancelledAt'|'contract'|'currentAuthority'|'verification'|'reason'|'totals'>>};

export type FinancialSourceType='REFUND_ADJUSTMENT'|'VENDOR_DEBT'|'CORRECTION_CREDIT'|'CORRECTION_DEDUCTION'|'DIRECT_REFUND';
export type FinancialSourceReference={type:FinancialSourceType;id:string};
export type FinancialSourceHistoryEntry={
 recordType:string;id:string;status:string|null;amountMinor:string|null;at:string|null;corroborating:boolean;finalizedAt?:string|null;releasedAt?:string|null;
 settlement:{id:string;status:string;replacesSettlementId:string|null;replacementSettlementId:string|null}|null;
 payout:{id:string;status:string;paidAt:string|null}|null;
};
export type FinancialSourceHistoryDetail={
 version:1;asOf:string;timezone:'Europe/Istanbul';scope:{audience:'ADMIN'|'VENDOR';vendorId:string};readOnly:true;
 reference:FinancialSourceReference;currency:string;direction:'CREDIT'|'OBLIGATION';lifecycle:string|null;
 establishedAt:string|null;amounts:FinanceSourcePosition;outstandingMinor:string|null;knownAttributableAppliedMinor:string|null;
 origin:{verification:'VERIFIED'|'UNKNOWN';localOrderId:string|null;orderNumber:string|null;refundRecordId:string|null;sourceShopifyRefundId:string|null;correctionAuthorityId:string|null};
 history:FinancialSourceHistoryEntry[];historyCoverage:{allLinkedRecordsLoaded:true;attributionComplete:boolean;records:number};
};
export type FinancialSourceRegistry={version:1;asOf:string;timezone:'Europe/Istanbul';scope:{audience:'ADMIN'|'VENDOR';vendorId:string};readOnly:true;
 page:RegistryPage;coverage:{limit:50;returned:number;totalSourceRecords:number;hasMore:boolean;complete:boolean};sources:Array<Omit<FinancialSourceHistoryDetail,'history'|'historyCoverage'>>};

/** Presentation query only: never financial eligibility or source selection. */
export type RegistryKind='settlements'|'sources';
export type RegistryQuery={q?:string;currency?:string;verification?:string;from?:string;before?:string;datePresence?:string;status?:string;contract?:string;dateField?:string;type?:string;lifecycle?:string;lifecycleMissing?:boolean|string};
export type NormalizedRegistryQuery={q:string;currency:string|null;verification:string|null;from:string|null;before:string|null;datePresence:'all'|'known'|'unknown';status?:string|null;contract?:string|null;dateField?:'createdAt'|'approvedAt'|'cancelledAt';type?:FinancialSourceType|null;lifecycle?:string|null;lifecycleMissing?:boolean|null};
export type RegistryPage={requestCursor:string|null;nextCursor:string|null;totalRecords:number;matchingCount:number;query:NormalizedRegistryQuery};
export type RegistryReadOptions={query?:unknown;actorId?:string};

/** R03 opt-in display history only; legacy DTOs and financial authority remain unchanged. */
export type FinanceHistoryKind='payments'|'payouts'|'adjustments'|'debt-events'|'debt-offsets';
export type FinanceHistoryScope={actorId:string;audience:'ADMIN'|'VENDOR';vendorId:string};
export type FinanceHistoryPage={requestCursor:string|null;nextCursor:string|null;totalRecords:number;matchingCount:number;query:Record<string,string>};
export type PaymentQueueHistory={scope:Omit<FinanceHistoryScope,'actorId'>;asOf:string;page:FinanceHistoryPage;items:PayoutBatchDto[];ready:FinanceDashboardDto|null;payoutTotalRecords:number;payoutMatchingCount:number;readinessMatches:0|1;workflowCounts:Record<string,number>;periodOptions:string[]};
export type RefundAdjustmentHistoryPage={scope:Omit<FinanceHistoryScope,'actorId'>;asOf:string;page:FinanceHistoryPage;count:number;statuses:Record<string,number>;workflowCounts:Record<string,number>;records:unknown[]};
export type DebtEventHistoryPage={scope:Omit<FinanceHistoryScope,'actorId'>;asOf:string;page:FinanceHistoryPage;summary:VendorDebtHistoryDto['summary'];events:Array<Omit<VendorDebtHistoryEventDto,'offsetHistory'>>};
export type DebtOffsetHistoryPage={scope:Omit<FinanceHistoryScope,'actorId'>;asOf:string;page:FinanceHistoryPage;summary:VendorDebtHistoryDto['summary'];offsets:VendorDebtHistoryOffsetDto[]};

/** Read-only WP5 financial evidence. Never an operational Payout/action DTO. */
export type PaymentHistoryRow={id:string;vendorId:string;currency:string;status:string;createdAt:string;paidAt:string|null;amountMinor:string;paymentReference:string|null};
export type PaymentHistoryRegistry={version:1;scope:{vendorId:string;audience:'ADMIN'|'VENDOR'};asOf:string;readOnly:true;page:FinanceHistoryPage;items:PaymentHistoryRow[]};
export type PaymentEvidence=PaymentHistoryRow&{
 version:1;scope:{vendorId:string;audience:'ADMIN'|'VENDOR'};asOf:string;readOnly:true;updatedAt:string;
 amounts:{approvedMinor:string|null;executableMinor:string;frozenMinor:string;recordedMinor:string|null;grossMinor:string;commissionMinor:string;commissionVatMinor:string;shippingMinor:string;refundMinor:string;creditMinor:string;deductionMinor:string;r1OffsetMinor:string};
 members:Array<{id:string;ledgerId:string;settlementLineId:string|null;settlementId:string|null;amountMinor:string}>;
 settlements:Array<{id:string;status:string;contract:string;currentAuthority:boolean}>;
 sources:Array<{reference:FinancialSourceReference;recordId:string;representation:string;status:string;amountMinor:string|null;authorityVerification:'VERIFIED'|'UNKNOWN';authorityReason:string|null}>;
 offsets:Array<{id:string;amountMinor:string;representation:'ATTRIBUTABLE_R1_OFFSET'|'HISTORICAL_AGGREGATE_OFFSET';sourceReference:FinancialSourceReference|null}>;
 relatedAttempts:Array<{id:string;status:string;settlementId:string}>;
 lifecycle:{createdAt:string;paidAt:string|null;recordedAt:string|null;destinationCapturedAt:string|null;releasedAt:string|null;cashlessCompletedAt:string|null;eftExecutedAt:string|null;eftDeclaredAt:string|null};
 coverage:{membership:'VERIFIED'|'UNKNOWN';approvedAmount:'VERIFIED'|'UNKNOWN';referencedSourceAuthority:'VERIFIED'|'UNKNOWN'|'NOT_APPLICABLE';reasons:string[]};
 admin?:{captured:null|{iban:string;beneficiary:string;profileId:string;version:number;recordedBy:string;recordedAt:string;capturedBy:string;capturedAt:string};current:null|{iban:string|null;beneficiary:string|null;profileId:string;version:number;recordedBy:string|null;recordedAt:string|null};destinationComparison:'SAME'|'DIFFERENT'|'UNKNOWN';paidBy:string|null;attestedBy:string|null;eftAmountMinor:string|null;cancellation:null|{actorId:string|null;reason:string|null;confirmedEftNotSent:boolean};sentEftReconciliation:null|{confirmedExecutedToFrozenDestination:true;amountMinor:string;currency:string;attestedAt:string;actorId:string}};
};
