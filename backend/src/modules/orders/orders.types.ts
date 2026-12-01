import type { FinanceLedgerPreviewDto } from '../finance/finance-ledger-preview.types.js';
import type { ReturnOwnershipSummaryDto } from '../returns/returns.types.js';
import type { NavlungoCreatePostRequestSummaryDto } from '../shipping/shipping-execution.types.js';
import type { AllocationFinanceSummaryDto } from '../finance/finance.types.js';
import type { CustomerRefundCompletion } from '../shopify/shopify-refund-monetary-evidence.js';

export type VendorOrdersWorkflow = 'all' | 'awaitingShipment' | 'shipmentReview' | 'trackingMissing';

export type VendorOrdersWorkflowSummaryDto = {
  all: number;
  awaitingShipment: number;
  shipmentReview: number;
  trackingMissing: number;
};

export type OrderSummaryDto = {
  shipmentActionEvidence?: {
    newOutboundEligibility: import('../shipping/shipping-action-eligibility.js').NewOutboundEligibility;
    allocationExecutionEvidence: 'absent' | 'present' | 'not_loaded';
    currentVendorExecution: null | {
      id: string;
      provider: string;
      shipmentStatus: string;
      hasLabel: boolean;
    };
  };
  outboundMethodSnapshot?: string | null;
  outboundIntegrationProviderSnapshot?: string | null;
  id: string;
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string;
  vendorId: string;
  assignedVendorId: string;
  originalVendorId: string;
  allocationStatus: string;
  operationalActionability: {
    actionable: boolean;
    reason: string | null;
  };
  isCancelled: boolean;
  cancelledAt: string | null;
  cancelReason: string | null;
  cancelRefundReviewStatus?: string | null;
  refundRecordCount: number;
  latestOutboundRefundAttemptStatus?: string | null;
  fulfillmentStatus: string;
  shippingStatus: string;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  fulfilledAt: string | null;
  shipmentCreatedAt: string | null;
  shipmentUpdatedAt: string | null;
  totalAmount: string;
  lineItemCount: number;
  createdAt: string;
  updatedAt: string;
};

export type ShopifyFulfillmentSyncDto = {
  status: 'synced' | 'pending' | 'failed' | 'not_available';
  fulfillmentOrderIdPresent: boolean;
  fulfillmentIdPresent: boolean;
  syncStatus: string | null;
  skippedReason: string | null;
  errorMessage: string | null;
  lastAttemptedAt: string | null;
};

export type ShopifyDeliverySyncDto = {
  status: 'pending' | 'confirmed' | 'rejected' | 'outcome_unknown';
};

export type ShopifyReturnSignalDiscoveryDto = {
  topic: string;
  receivedAt: string;
  topLevelPayloadKeys: string[];
  orderIdPresent: boolean;
  returnIdPresent: boolean;
  lineItemIdsPresent: boolean;
  refundIdPresent: boolean;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
  matchedOrderId: string | null;
  matchedByField: string | null;
};

export type OrderDetailLineItemDto = {
  id: string;
  sourceLineItemId: string;
  sourceVariantId: string | null;
  sku: string | null;
  title: string | null;
  imageUrl: string | null;
  quantity: number;
  lineAmount: string;
  shopifyProductId: string | null;
  unitPriceVatIncluded: string | null;
  lineTotalVatIncluded: string | null;
  lineTaxAmount: string | null;
  vatRate: string | null;
};

export type OrderSnapshotDto = {
  shopifyCreatedAt: string | null;
  currency: string | null;
  financialStatus: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  paymentGatewayName: string | null;
  taxesIncluded: boolean | null;
  orderTaxAmount: string | null;
  shippingAmount: string | null;
  discountAmount: string | null;
  orderNote: string | null;
  orderTags: string[];
  vendorIntegrationStatus: string | null;
  vendorIntegrationStatusMessage: string | null;
  vendorIntegrationStatusUpdatedAt: string | null;
  vendorIntegrationProvider: string | null;
  vendorIntegrationTrackingUrl: string | null;
  vendorIntegrationShippedAt: string | null;
  vendorInvoiceNumber: string | null;
  vendorInvoiceDate: string | null;
  vendorInvoiceUrl: string | null;
  vendorInvoiceAmount: string | null;
  vendorInvoiceReceivedAt: string | null;
  shippingAddress: {
    address: string | null;
    city: string | null;
    district: string | null;
    postcode: string | null;
    country: string | null;
    customerPhonePresent: boolean;
  };
  billingAddress: {
    fullName: string | null;
    company: string | null;
    phone: string | null;
    city: string | null;
    district: string | null;
    address1: string | null;
    address2: string | null;
    postcode: string | null;
  };
};

export type OrderAssignmentHistoryDto = {
  id: string;
  action: string;
  fromVendorId: string | null;
  toVendorId: string;
  reason: string | null;
  actorUserId: string | null;
  createdAt: string;
};

export type OrderShipmentExecutionDto = {
  id: string;
  provider: string;
  sourceShopifyOrderId: string | null;
  sourceShopifyOrderNumber: string | null;
  sourceShopifyFulfillmentId: string | null;
  providerShipmentId: string | null;
  providerCarrierName: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  labelUrl: string | null;
  shipmentStatus: string;
  desi: string;
  cargoIntegrationId: string | null;
  warehouseId: string | null;
  shippingCost: string | null;
  shippingVat: string | null;
  currency: string;
  providerStatus: string | null;
  barcode: string | null;
  lastProviderResponseAt: string | null;
  dummyCarrierDetected: boolean;
  webhookReceived: boolean;
  barcodeAssigned: boolean;
  trackingAssigned: boolean;
  returnShipment: {
    provider: 'try_oto';
    returnOrderId: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    labelUrl: string | null;
    barcode: string | null;
    carrierName: string | null;
    status: string | null;
    createdAt: string | null;
    requestKeys: string[];
    responseKeys: string[];
    trackingPresent: boolean;
    labelPresent: boolean;
    labelRetrievalConfirmed: boolean;
    labelRetrievalNote: string | null;
    finalized: boolean;
    labelRetrievable: boolean;
    providerStatusSource: string | null;
    diagnostics: {
      endpoint: string | null;
      httpStatus: number | null;
      requestKeys: string[];
      responseKeys: string[];
      returnProviderIdPresent: boolean;
      returnTrackingPresent: boolean;
      returnBarcodePresent: boolean;
      returnStatus: string | null;
      returnCarrierName: string | null;
      labelFieldPresent: boolean;
      returnLabelSourceChecked: string | null;
      returnTrackingSourceChecked: string | null;
      rawPrintReturnAwbUrlPresent: boolean;
      normalizedReturnLabelUrlPresent: boolean;
      returnLabelPersistenceStage: string | null;
      returnLabelOverwrittenByStaleSnapshot: boolean;
      providerMessage: string | null;
      returnSkippedReason: string | null;
      forwardDeliveryOptionIdPresent: boolean;
      forwardDeliveryOptionIdSource: string | null;
      forwardDeliveryOptionPersistedAt: string | null;
      forwardDeliveryOptionRetainedAfterWebhook: boolean;
      forwardDeliveryOptionRetainedAfterStatusRefresh: boolean;
      returnDeliveryOptionIdPresent: boolean;
      returnDeliveryOptionIdSource: string | null;
      pickupLocationCodePresent: boolean;
      returnItemSkuPresent: boolean;
      returnItemQuantityPresent: boolean;
      createReturnShipmentFinalized: boolean;
      returnDeliveryOptionLookupCalled: boolean;
      returnDeliveryOptionLookupImplemented: boolean;
      returnPriceLookupCalled: boolean;
      returnPriceLookupSuccess: boolean;
      returnPriceLookupOptionCount: number | null;
      selectedReturnPriceOptionIdPresent: boolean;
      reverseCreateShipmentCalled: boolean;
      reverseCreateShipmentSuccess: boolean;
      reverseCreateShipmentResponseKeys: string[];
      reverseCreateShipmentTrackingPresent: boolean;
      reverseCreateShipmentBarcodePresent: boolean;
      reverseCreateShipmentLabelPresent: boolean;
      returnFinalized: boolean;
      returnFinalizationEndpointConfirmed: boolean;
      returnFinalizeEndpointImplemented: boolean;
      returnLabelRetrievable: boolean;
      providerStatusSource: string | null;
    } | null;
    detailsProbe: {
      status: string;
      attemptedAt: string | null;
      endpoint: string | null;
      httpStatus: number | null;
      responseKeys: string[];
      nestedKeys: string[];
      labelLikeFieldsPresent: boolean;
      awbLikeFieldsPresent: boolean;
      pdfLikeFieldsPresent: boolean;
      urlLikeFieldsPresent: boolean;
      trackingPresent: boolean;
      barcodePresent: boolean;
      providerStatus: string | null;
      labelUrlPresent: boolean;
      errorMessage: string | null;
    } | null;
    linkProbe: {
      status: string;
      attemptedAt: string | null;
      endpoint: string | null;
      httpStatus: number | null;
      responseKeys: string[];
      nestedKeys: string[];
      labelLikeFieldsPresent: boolean;
      awbLikeFieldsPresent: boolean;
      pdfLikeFieldsPresent: boolean;
      urlLikeFieldsPresent: boolean;
      actionUrlPresent: boolean;
      trackingPresent: boolean;
      barcodePresent: boolean;
      providerStatus: string | null;
      labelUrlPresent: boolean;
      providerMessage: string | null;
      errorMessage: string | null;
    } | null;
    awbPrintProbe: {
      status: string;
      attemptedAt: string | null;
      endpoint: string | null;
      httpStatus: number | null;
      responseKeys: string[];
      nestedKeys: string[];
      labelLikeFieldsPresent: boolean;
      awbLikeFieldsPresent: boolean;
      pdfLikeFieldsPresent: boolean;
      urlLikeFieldsPresent: boolean;
      trackingPresent: boolean;
      barcodePresent: boolean;
      providerStatus: string | null;
      labelUrlPresent: boolean;
      providerMessage: string | null;
      errorMessage: string | null;
    } | null;
    shopifyReturnLabelUploadProbe: {
      status: string;
      attemptedAt: string | null;
      reverseFulfillmentOrderIdPresent: boolean;
      reverseLineItemIdsPresent: boolean;
      mutationUsed: string | null;
      shopifyUserErrors: Array<{
        field: string[];
        message: string;
      }>;
      reverseDeliveryIdPresent: boolean;
      shopifyReturnIdPresent: boolean;
      trackingAccepted: boolean;
      labelAccepted: boolean;
      returnedCarrierName: string | null;
      carrierNamePresent: boolean;
      trackingOnlyMode: boolean;
      labelInputSent: boolean;
      shopifyCallAttempted: boolean;
      skippedReason: string | null;
      errorMessage: string | null;
    } | null;
  } | null;
  timeline: Array<{
    label: string;
    at: string;
    status: string | null;
  }>;
  createdAt: string;
  updatedAt: string;
  providerResponseSummary?: {
    httpStatus: number | null;
    ok: boolean | null;
    contentType: string | null;
    parsedBodyType: string | null;
    responseKeys: string[];
    providerError: string | null;
    providerErrorMessage?: string | null;
    providerErrorErrors?: unknown;
    providerErrorBodyPreview?: unknown;
    confirmShipmentId?: string | null;
    confirmShippingProviderId?: string | null;
    dryRun: boolean | null;
    disabledGates: string[];
    providerValidationErrors: string[];
    validationErrorKeys?: string[];
    validationErrorMessages?: string[];
    failedFieldNames?: string[];
    validationErrorKeysCount?: number | null;
    failedFieldNamesCount?: number | null;
    validationErrorMessagesCount?: number | null;
    providerValidationErrorsShape?: string | null;
    createPostErrorShape?: string | null;
    topLevelErrorShape?: string | null;
    nestedCreatePostErrorShape?: string | null;
    providerErrorCode?: string | null;
    providerTrackingId?: string | null;
    validationResponseShape?: {
      kind: string;
      topLevelKeys: string[];
    } | null;
    providerShipmentIdPresent: boolean;
    trackingNumberPresent: boolean;
    labelPresent: boolean;
    barcodePresent: boolean;
    notificationUrlIncluded: boolean | null;
    statusField: string | null;
    detectedResponseFormat: string | null;
    responseSnippet: string | null;
    authHeaderMode: string | null;
    requestId: string | null;
    requestPath?: string | null;
    selectedEnvironment?: string | null;
    requestTargetHostname?: string | null;
    providerMode?: string | null;
    providerApiCallAttempted?: boolean | null;
    navlungoRequestSummary?: NavlungoCreatePostRequestSummaryDto | null;
    lastSuccessfulNavlungoRequestSummary?: NavlungoCreatePostRequestSummaryDto | null;
    lastSuccessfulNavlungoRequestSummarySource?: string | null;
    lastSuccessfulNavlungoRequestSummaryReason?: string | null;
    senderAddressIdPresent?: boolean | null;
    senderAddressIdValid?: boolean | null;
    senderUsesAddressId?: boolean | null;
    senderMode?: string | null;
    fullSenderRetryRequested?: boolean | null;
    shopifyFulfillmentSyncAttempted?: boolean | null;
    shopifyFulfillmentSyncSkippedReason?: string | null;
    shopifyFulfillmentSynced?: boolean | null;
    autoSyncAttempted?: boolean | null;
    autoSyncSucceeded?: boolean | null;
    autoSyncSkippedReason?: string | null;
    shopifyFulfillmentId?: string | null;
    shopifyFulfillmentOrderId?: string | null;
    shopifyFulfillmentCancelSyncSkippedReason?: string | null;
    fulfillmentTrackingNumberPresent?: boolean | null;
    fulfillmentTrackingUrlPresent?: boolean | null;
    navlungoCancelAttempted?: boolean | null;
    navlungoCancelHttpStatus?: number | null;
    navlungoCancelSucceeded?: boolean | null;
    navlungoCancelProviderMessage?: string | null;
    navlungoCancelValidationFields?: string[];
    navlungoCancelValidationMessages?: string[];
    navlungoCancelProviderTrackingId?: string | null;
    navlungoCancelledAt?: string | null;
    navlungoUpdateAttempted?: boolean | null;
    navlungoUpdateHttpStatus?: number | null;
    navlungoUpdateSucceeded?: boolean | null;
    navlungoUpdateProviderMessage?: string | null;
    navlungoUpdateValidationFields?: string[];
    navlungoUpdateValidationMessages?: string[];
    navlungoUpdateProviderTrackingId?: string | null;
    navlungoUpdateResponseShape?: {
      kind: string;
      topLevelKeys: string[];
    } | null;
    navlungoUpdateSenderMode?: string | null;
    navlungoUpdateSenderFieldKeys?: string[];
    navlungoUpdateMissingSenderFields?: string[];
    navlungoUpdateRecipientOverridePresent?: boolean | null;
    navlungoUpdateRecipientOverrideKeys?: string[];
    navlungoUpdateSubmittedRecipientOverrideKeys?: string[];
    navlungoUpdateOptionOverrideKeys?: string[];
    navlungoUpdateRecipientOverrides?: Partial<Record<
      'name' | 'phone' | 'email' | 'country' | 'postcode' | 'city' | 'district' | 'address',
      string
    >>;
    navlungoUpdatePostNote?: string | null;
    navlungoUpdateBarcodeFormat?: string | null;
    navlungoUpdatedAt?: string | null;
    shopifyFulfillmentUpdateSyncSkippedReason?: string | null;
    lastProviderStage?: string | null;
    createShipmentCalled?: boolean | null;
    priceComparisonCalled?: boolean | null;
    confirmShippingPriceCalled?: boolean | null;
    getShipmentCalled?: boolean | null;
    barcodeFetchCalled?: boolean | null;
    providerStatus?: string | null;
    providerStatusLabel?: string | null;
    kargonomiCancelled?: boolean | null;
    kargonomiPostCreateDiagnostics?: {
      getShipmentAfterConfirm: {
        httpStatus: number | null;
        contentType: string | null;
        bodyKeys: string[];
        safeFields: unknown;
      } | null;
      barcodeFetch: {
        httpStatus: number | null;
        contentType: string | null;
        topLevelKeys: string[];
        bodyKeys: string[];
        detectedFormat: string | null;
        pdfLikeValuePresent: boolean | null;
        labelUrlPresent: boolean | null;
      } | null;
    } | null;
    payloadDiagnostics?: {
      topLevelKeys: string[];
      customerKeys: string[];
      receiverKeys: string[];
      cargoIntegrationIdPresent: boolean;
      warehouseIdPresent: boolean;
      paymentType: string | null;
      packageType: string | null;
      payorType: string | null;
      kgPresent: boolean;
      kgType: string | null;
      desiPresent: boolean;
      desiType: string | null;
      platformIdPresent: boolean;
      platformDIdPresent: boolean;
      customerPhonePresent: boolean;
      customerDistrictPresent: boolean;
      customerCityPresent: boolean;
      deliveryOptionIdPresent?: boolean;
      addressFieldPresence: {
        customerAddress: boolean;
        customerPostcode: boolean;
        customerCountry: boolean;
        customerCity: boolean;
        customerDistrict: boolean;
      };
    };
    tryOtoFinalization?: {
      createOrderSuccess: boolean | null;
      createShipmentCalled: boolean;
      createShipmentSuccess: boolean | null;
      createShipmentResponseKeys: string[];
      createShipmentProviderMessage: string | null;
      createShipmentProviderErrorCode?: string | null;
      createShipmentEndpoint?: string | null;
      createShipmentResponseStatus?: number | null;
      createShipmentRequestKeys: string[];
      createShipmentDeliveryOptionIdPresent: boolean | null;
      deliveryOptionIdPresent: boolean | null;
      orderStatusValue: string | null;
      deliveryOptionLookupCalled?: boolean;
      deliveryOptionLookupSuccess?: boolean | null;
      deliveryOptionLookupOptionCount?: number | null;
      selectedDeliveryCompanyName?: string | null;
      selectedDeliveryOptionIdPresent?: boolean;
      deliveryOptionLookupErrorMessage?: string | null;
      deliveryOptionLookupEndpoint?: string | null;
      deliveryOptionLookupRequestKeys?: string[];
      deliveryOptionLookupRequestPresence?: {
        pickupLocationCode: boolean;
        originCity: boolean;
        packageWeight: boolean;
        weight?: boolean;
        customerCity: boolean;
        customerCountry: boolean;
        paymentMethod: boolean;
      } | null;
      deliveryOptionLookupSourcePresence?: {
        pickupLocationCode: boolean;
        originCity: boolean;
        packageWeight: boolean;
        customerCity: boolean;
        customerCountry: boolean;
        paymentMethod: boolean;
      } | null;
      deliveryOptionLookupResponseStatus?: number | null;
      deliveryOptionLookupResponseKeys?: string[];
      deliveryOptionLookupResponseBodyKeys?: string[];
      deliveryOptionLookupResponseHasDeliveryOptionId?: boolean | null;
      deliveryOptionLookupResponseHasDeliveryCompanyName?: boolean | null;
      deliveryOptionLookupResponseHasPricing?: boolean | null;
      deliveryOptionLookupResponsePricingKeys?: string[];
      deliveryOptionLookupWeightFieldNames?: string[];
      deliveryOptionLookupNumericWeightPresent?: boolean | null;
      deliveryOptionLookupWeightType?: string | null;
      lastWebhookReceivedAt?: string | null;
      lastWebhookMatchStatus?: string | null;
      lastWebhookMatchedByField?: string | null;
      lastWebhookHttpMethod?: string | null;
      lastWebhookContentType?: string | null;
      lastWebhookStatusField?: string | null;
      lastWebhookStatusMapped?: boolean | null;
      lastWebhookMappedShipmentStatus?: string | null;
      latestProviderStatusSource?: string | null;
      lastWebhookParseError?: string | null;
      webhookSignatureVerificationImplemented?: boolean | null;
      webhookAuthenticityVerification?: {
        mode: 'shared_secret' | 'disabled_dev_only';
        providerNativeSignatureVerified: false;
        note: string;
      } | null;
      webhookWarning?: string | null;
    };
  };
};

export type AllocationSplitSummaryDto = {
  splitEventId?: string;
  sourceAllocationId: string;
  childAllocationId: string;
  reason: string;
  note?: string | null;
  createdAt?: string;
  actorUserId?: string | null;
  actorName?: string | null;
  lineageRole: 'source' | 'child' | 'unknown';
  movedItems: Array<{
    vendorAllocationLineItemId: string;
    shopifyLineItemId: string;
    sku?: string | null;
    title?: string | null;
    quantity: number;
    lineAmount: number;
  }>;
};

export type AllocationSplitLineItemDto = {
  id: string;
  shopifyLineItemId: string;
  sourceLineItemId?: string | null;
  quantity: number;
  lineAmount: number;
  title?: string | null;
  sku?: string | null;
};

export type AllocationSplitBlockerDto = {
  code: string;
  message: string;
};

export type AllocationSplitWarningDto = AllocationSplitBlockerDto;

export type AllocationSplitPlannerResponseDto = {
  ok: true;
  writesPerformed: false;
  canSplit: boolean;
  decision: 'can_split' | 'use_full_allocation_reject' | 'blocked';
  blockers: AllocationSplitBlockerDto[];
  warnings: AllocationSplitWarningDto[];
  sourceAllocation: {
    id: string;
    allocationStatus: string;
    originalVendorId: string;
    assignedVendorId: string;
    sourceShopifyOrderId: string;
    sourceShopifyOrderNumber?: string | null;
  } | null;
  selectedLines: AllocationSplitLineItemDto[];
  remainingLines: AllocationSplitLineItemDto[];
  amountPlan: {
    originalAmount: number;
    selectedAmount: number;
    remainingAmount: number;
  };
  proposedChildAllocation: {
    id: string | null;
    deterministic: true;
  };
};

export type AllocationSplitExecutionResponseDto = {
  ok: true;
  splitSummary: AllocationSplitSummaryDto;
  sourceAllocationId: string;
  childAllocationId: string;
  sourceSaleLedgerId: string;
  remainingSaleLedgerId: string;
  childSaleLedgerId: string;
  idempotent: boolean;
};

export type OrderDetailDto = OrderSummaryDto & {
  newOutboundEligibility: import('../shipping/shipping-action-eligibility.js').NewOutboundEligibility;
  customerName: string | null;
  firstObservedDeliveredAt: string | null;
  reassignmentRequired: boolean;
  cancellationReason: string | null;
  orderSnapshot: OrderSnapshotDto;
  shopifyFulfillmentSync: ShopifyFulfillmentSyncDto;
  shopifyDeliverySync: ShopifyDeliverySyncDto | null;
  shopifyReturnSignal: ShopifyReturnSignalDiscoveryDto | null;
  financeLedgerPreview?: FinanceLedgerPreviewDto | null;
  allocationFinanceSummary?: AllocationFinanceSummaryDto;
  lineItems: OrderDetailLineItemDto[];
  assignmentHistory: OrderAssignmentHistoryDto[];
  shipmentExecution: OrderShipmentExecutionDto | null;
  splitSummary?: AllocationSplitSummaryDto | null;
};

export type AdminOrderBreakdownLineItemDto = {
  id: string;
  sourceLineItemId: string;
  sourceVariantId: string | null;
  sku: string | null;
  title: string | null;
  imageUrl: string | null;
  quantity: number;
  lineAmount: string;
};

export type AdminFinanceIntegrityAlertDto = {
  id: string;
  severity: string;
  category: string;
  reason: string;
  status: string;
  detectedAt: string;
  vendorAllocationId: string | null;
  allocationEconomicTransferId: string | null;
  affectedLedgerIds: unknown;
};

export type AdminEconomicTransferSummaryDto = {
  id: string;
  status: string;
  fromVendorId: string;
  toVendorId: string;
  reason: string | null;
  completedAt: string | null;
  adminActorUserId: string | null;
};

export type AdminCancelRefundReviewDto = {
  status: string;
  reason: string | null;
  note: string | null;
  requestedAt: string | null;
  requestedByUserId: string | null;
};

export type AdminOutboundRefundAttemptSummaryDto = {
  id: string;
  status: string;
  restockType: string;
  refundShipping: boolean;
  notifyCustomer: boolean;
  shopifyRefundId: string | null;
  previewedAt: string | null;
  requestedAt: string;
  submittedAt: string | null;
  resolvedAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  postRefundFulfillmentCheckStatus: string | null;
  postRefundFulfillmentCheckMessage: string | null;
};

export type AdminProductPanelVariantDisableEventSummaryDto = {
  id: string;
  status: string;
  shopifyVariantId: string | null;
  shopifyLineItemId: string;
  variantSku: string | null;
  reasonCode: string;
  reasonText: string | null;
  quantity: number;
  requestedAt: string;
  environment: string;
  dryRun: boolean;
  attemptCount: number;
  error: string | null;
  resolvedAt: string | null;
  failedAt: string | null;
  response: {
    accepted?: unknown;
    dryRun?: unknown;
    canResolve?: unknown;
    parentSku?: unknown;
    normalizedSize?: unknown;
    sizeKey?: unknown;
    resolutionMethod?: unknown;
    confidence?: unknown;
    writesPerformed?: unknown;
    error?: unknown;
    message?: unknown;
    missingHeaders?: unknown;
    created?: unknown;
    duplicate?: unknown;
    ruleId?: unknown;
  } | null;
};

export type AdminOrderBreakdownAllocationDto = {
  id: string;
  vendorId: string;
  vendorName: string;
  originalVendorId: string;
  assignedVendorId: string;
  allocationStatus: string;
  cancellationReason: string | null;
  reassignmentRequired: boolean;
  fulfillmentStatus: string;
  shippingStatus: string;
  trackingNumber: string | null;
  carrier: string | null;
  sopyoShopifySync: { status: string; conflictReasonCode: string | null } | null;
  trackingUrl: string | null;
  fulfilledAt: string | null;
  shipmentCreatedAt: string | null;
  shipmentUpdatedAt: string | null;
  totalAmount: string;
  lineItems: AdminOrderBreakdownLineItemDto[];
  assignmentHistory: OrderAssignmentHistoryDto[];
    returnRecords: Array<{
      id: string;
      status: string;
      reason: string | null;
      createdAt: string;
      updatedAt: string;
      returnOwnershipSummary: ReturnOwnershipSummaryDto | null;
    }>;
  refundRecords: Array<{
    id: string;
    sourceShopifyRefundId: string;
    amount: string;
    status: string;
    createdAt: string;
    updatedAt: string;
    lineItems: Array<{
      id: string;
      sku: string | null;
      title: string | null;
      sourceLineItemId: string;
      quantity: number;
      subtotal: string | null;
    }>;
  }>;
  financeIntegrityAlerts: AdminFinanceIntegrityAlertDto[];
  transferSummary: AdminEconomicTransferSummaryDto | null;
  splitSummary?: AllocationSplitSummaryDto | null;
  cancelRefundReview: AdminCancelRefundReviewDto | null;
  outboundRefundAttemptSummary: AdminOutboundRefundAttemptSummaryDto | null;
  productPanelVariantDisableEvents: AdminProductPanelVariantDisableEventSummaryDto[];
};

export type AdminOrderBreakdownDto = {
  order: {
    sourceShopifyOrderId: string;
    sourceShopifyOrderNumber: string;
    customerName: string | null;
    customerEmail: string | null;
    financialStatus: string | null;
    cancelledAt: string | null;
    cancelReason: string | null;
    totalAmount: string;
    createdAt: string;
    updatedAt: string;
    customerRefundCompletion: CustomerRefundCompletion;
    refundWebhookStatus: 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'FAILED' | null;
  };
  productPanelVariantDisableMode: {
    enabled: boolean;
    dryRun: boolean;
  };
  customerCancellations: Array<{
    id: string;
    status: string;
    reasonCode: string;
    customerNote: string | null;
    requestedAt: string;
    resolvedAt: string | null;
    items: Array<{
      id: string;
      status: string;
      requestedQuantity: number;
      resolvedQuantity: number | null;
      vendorAllocationId: string;
      vendorId: string;
      vendorName: string;
      sourceLineItemId: string;
      sku: string | null;
      title: string | null;
      shipmentHoldActive: boolean;
      financeHoldActive: boolean;
      operationalJobStatus: string | null;
      operationalJobAttempt: number | null;
      refundAttemptStatus: string | null;
      exceptionReason: string | null;
    }>;
  }>;
  allocations: AdminOrderBreakdownAllocationDto[];
};
