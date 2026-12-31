import type { VendorId } from '../auth/vendorContext';

export type OrderStatus = 'Pending' | 'Processing' | 'Shipped' | 'Delivered' | 'On Hold' | 'Cancelled';
export type FulfillmentStatus = 'Pending' | 'Processing' | 'Fulfilled' | 'Partially Fulfilled' | 'Not Required';
export type ShippingStatus = 'Awaiting Shipment' | 'Label Created' | 'In Transit' | 'Delivered' | 'Not Required';
export type FulfillmentActionState = 'awaiting_shipment' | 'label_created' | 'shipped' | 'delivered' | 'not_required';
export type AllocationStatus = 'active' | 'vendor_blocked' | 'pending_reassignment' | 'reassigned' | 'fulfilled';
export type AllocationBlockReason =
  | 'out_of_stock'
  | 'vendor_cancelled'
  | 'damaged_inventory'
  | 'fulfillment_issue';

export type NavlungoCreatePostRequestSummary = {
  baseUrl: string | null;
  baseUrlHost: string | null;
  baseUrlPath: string | null;
  endpointPath: string;
  method: string;
  headerKeys: string[];
  topLevelBodyKeys: string[];
  postKeys: string[];
  senderKeys: string[];
  recipientKeys: string[];
  postPayloadKeys: string[];
  barcodeFormatPresent: boolean;
  barcodeFormatType: string | null;
  codPaymentTypePresent: boolean;
  codPaymentType: string | null;
  postPricePresent: boolean;
  postPriceType: string | null;
  requestedCarrierId: number | string | null;
  requestedPostType: number | string | null;
  requestedBarcodeFormat?: string | null;
  senderUsesAddressId: boolean;
  senderFullObjectKeysPresent: boolean;
  customData1Present: boolean;
  customData2Present: boolean;
  customData3Present: boolean;
  customData4Present: boolean;
  recipientDistrictPresent: boolean;
  recipientCityPresent: boolean;
  recipientCountryPresent: boolean;
  recipientPostCodePresent: boolean;
  recipientPhonePresent: boolean;
  recipientPhoneFormatValid: boolean;
  recipientEmailPresent: boolean;
  recipientEmailFormatValid: boolean;
  recipientAddressPresent: boolean;
  recipientAddressLength: number;
  packageCountPresent: boolean;
  packageCountType: string | null;
  requestedPackageCount: number | string | null;
  desiPresent: boolean;
  desiType: string | null;
  requestedDesi: number | string | null;
  postNotePresent: boolean;
  postNoteType: string | null;
  postNoteLength: number;
};

export type ShipmentExecution = {
  id: string;
  allocationId: string;
  vendorId: string;
  sourceShopifyOrderId?: string | null;
  sourceShopifyOrderNumber?: string | null;
  sourceShopifyFulfillmentId?: string | null;
  provider: ShippingProvider;
  providerShipmentId: string | null;
  providerCarrierName?: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  labelUrl: string | null;
  shipmentStatus: 'pending' | 'created' | 'failed' | 'in_transit' | 'delivered' | 'returned' | 'cancelled';
  desi: string;
  cargoIntegrationId?: string | null;
  warehouseId?: string | null;
  shippingCost: string | null;
  shippingVat: string | null;
  currency: string;
  shippingCostLinked: boolean;
  providerStatus?: string | null;
  barcode?: string | null;
  lastProviderResponseAt?: string | null;
  dummyCarrierDetected?: boolean;
  webhookReceived?: boolean;
  barcodeAssigned?: boolean;
  trackingAssigned?: boolean;
  returnShipment?: {
    provider: 'try_oto' | 'navlungo';
    returnOrderId: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    labelUrl: string | null;
    barcode: string | null;
    carrierName?: string | null;
    status: string | null;
    createdAt: string | null;
    requestKeys: string[];
    responseKeys: string[];
    trackingPresent: boolean;
    labelPresent: boolean;
    labelRetrievalConfirmed: boolean;
    labelRetrievalNote: string | null;
    finalized?: boolean;
    labelRetrievable?: boolean;
    providerStatusSource?: string | null;
    diagnostics?: {
      endpoint: string | null;
      httpStatus: number | null;
      requestKeys: string[];
      responseKeys: string[];
      returnProviderIdPresent: boolean;
      returnTrackingPresent: boolean;
      returnBarcodePresent: boolean;
      returnStatus: string | null;
      returnCarrierName?: string | null;
      labelFieldPresent: boolean;
      returnLabelSourceChecked?: string | null;
      returnTrackingSourceChecked?: string | null;
      rawPrintReturnAwbUrlPresent?: boolean;
      normalizedReturnLabelUrlPresent?: boolean;
      returnLabelPersistenceStage?: string | null;
      returnLabelOverwrittenByStaleSnapshot?: boolean;
      providerMessage: string | null;
      returnSkippedReason?: string | null;
      forwardDeliveryOptionIdPresent?: boolean;
      forwardDeliveryOptionIdSource?: string | null;
      forwardDeliveryOptionPersistedAt?: string | null;
      forwardDeliveryOptionRetainedAfterWebhook?: boolean;
      forwardDeliveryOptionRetainedAfterStatusRefresh?: boolean;
      returnDeliveryOptionIdPresent: boolean;
      returnDeliveryOptionIdSource?: string | null;
      pickupLocationCodePresent?: boolean;
      returnItemSkuPresent?: boolean;
      returnItemQuantityPresent?: boolean;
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
    detailsProbe?: {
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
    linkProbe?: {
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
    awbPrintProbe?: {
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
    shopifyReturnLabelUploadProbe?: {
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
      shopifyReturnIdPresent?: boolean;
      trackingAccepted?: boolean;
      labelAccepted: boolean;
      returnedCarrierName?: string | null;
      carrierNamePresent?: boolean;
      trackingOnlyMode?: boolean;
      labelInputSent?: boolean;
      shopifyCallAttempted?: boolean;
      skippedReason: string | null;
      errorMessage: string | null;
    } | null;
  } | null;
  timeline?: Array<{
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
    trackingUrlPresent?: boolean;
    labelPresent: boolean;
    barcodePresent: boolean;
    endpointUsed?: string | null;
    executionId?: string | null;
    providerAtExecution?: string | null;
    existingStatus?: string | null;
    hasProviderEvidenceBefore?: boolean | null;
    staleRecoveryAttempted?: boolean | null;
    providerCallAttempted?: boolean | null;
    providerCallHttpStatus?: number | null;
    normalizedProviderShipmentIdPresent?: boolean | null;
    normalizedTrackingUrlPresent?: boolean | null;
    normalizedBarcodePresent?: boolean | null;
    persistedProviderShipmentIdPresent?: boolean | null;
    persistedTrackingUrlPresent?: boolean | null;
    persistedBarcodePresent?: boolean | null;
    dtoProviderShipmentIdPresent?: boolean | null;
    dtoTrackingUrlPresent?: boolean | null;
    dtoBarcodePresent?: boolean | null;
    skipReason?: string | null;
    realPathProviderCallAttempted?: boolean | null;
    realPathCreatePostHttpStatus?: number | null;
    realPathRequestedCarrierId?: string | number | null;
    realPathRequestedPostType?: string | number | null;
    realPathRequestedBarcodeFormat?: string | null;
    realPathCodPaymentIncluded?: boolean | null;
    realPathPriceIncluded?: boolean | null;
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
    navlungoReturnPickupDryRun?: boolean | null;
    navlungoReturnPickupAttempted?: boolean | null;
    navlungoReturnPickupSucceeded?: boolean | null;
    navlungoReturnPickupMissingFields?: string[];
    navlungoReturnPickupPayloadSummary?: NavlungoCreatePostRequestSummary | null;
    recipientAddressIdValid?: boolean | null;
    navlungoReturnRecipientAddressIdPresent?: boolean | null;
    navlungoReturnRecipientAddressIdNumeric?: boolean | null;
    navlungoReturnRecipientAddressIdSource?: string | null;
    navlungoReturnRecipientMetadataConfigured?: boolean | null;
    navlungoReturnRecipientName?: string | null;
    navlungoReturnRecipientCity?: string | null;
    navlungoReturnRecipientDistrict?: string | null;
    navlungoStatusSyncAttempted?: boolean | null;
    navlungoStatusSyncHttpStatus?: number | null;
    navlungoStatusSyncResolvedProviderUrl?: string | null;
    navlungoStatusSyncResolvedProviderPath?: string | null;
    navlungoStatusSyncRequestPayloadKeys?: string[];
    navlungoStatusSyncPostPayloadKeys?: string[];
    navlungoStatusSyncLimit?: number | null;
    navlungoStatusSyncResponseShape?: {
      kind: string;
      topLevelKeys: string[];
    } | null;
    navlungoProviderStatusCode?: string | number | null;
    navlungoProviderStatusName?: string | null;
    navlungoNormalizedStatus?: string | null;
    navlungoPickedUpDate?: string | null;
    navlungoDeliveredDate?: string | null;
    navlungoCancelDate?: string | null;
    navlungoCarrierTrackingCode?: string | null;
    navlungoCarrierTrackingUrl?: string | null;
    navlungoBarcodeStatus?: string | null;
    navlungoTrackingEnriched?: boolean | null;
    navlungoGeoStatus?: string | null;
    navlungoGeoBadAddress?: boolean | null;
    navlungoCarrierTrackingPresent?: boolean | null;
    navlungoLogsCount?: number | null;
    navlungoStatusLogs?: Array<{
      statusCode: string | number | null;
      action: string | null;
      actionResult: string | null;
      createdAt: string | null;
    }>;
    navlungoStatusSyncProviderTrackingId?: string | null;
    navlungoStatusSyncValidationFields?: string[];
    navlungoStatusSyncValidationMessages?: string[];
    shopifyDeliveryStatusSyncSkippedReason?: string | null;
    realPathPostNumberPresent?: boolean | null;
    realPathTrackingUrlPresent?: boolean | null;
    realPathBarcodePresent?: boolean | null;
    realPathPersistedProviderShipmentIdPresent?: boolean | null;
    realPathPersistedTrackingUrlPresent?: boolean | null;
    realPathPersistedBarcodePresent?: boolean | null;
    notificationUrlIncluded: boolean | null;
    statusField: string | null;
    detectedResponseFormat?: string | null;
    responseSnippet?: string | null;
    authHeaderMode?: string | null;
    requestId?: string | null;
    requestPath?: string | null;
    selectedEnvironment?: string | null;
    requestTargetHostname?: string | null;
    providerMode?: string | null;
    navlungoRequestSummary?: NavlungoCreatePostRequestSummary | null;
    lastSuccessfulNavlungoRequestSummary?: NavlungoCreatePostRequestSummary | null;
    lastSuccessfulNavlungoRequestSummarySource?: string | null;
    lastSuccessfulNavlungoRequestSummaryReason?: string | null;
    providerApiCallAttempted?: boolean | null;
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

export type ShipmentCustomerField =
  | 'name'
  | 'surname'
  | 'phone'
  | 'email'
  | 'country'
  | 'postcode'
  | 'city'
  | 'district'
  | 'address';

export type ShipmentCustomerOverrides = Partial<Record<ShipmentCustomerField, string>>;

export type ShippingProviderDiagnostics = {
  provider: ShippingProvider | 'navlungo';
  supportedProviders?: Array<ShippingProvider | 'navlungo'>;
  executionReady: boolean;
  sandboxModeEnabled?: boolean;
  shippingExecutionEnabled: boolean;
  providerSelected?: boolean;
  providerEnabled: boolean;
  webhookIngestEnabled?: boolean;
  lastWebhookReceived?: boolean;
  lastWebhookReceivedAt?: string | null;
  lastWebhookHttpMethod?: string | null;
  lastWebhookContentType?: string | null;
  lastWebhookPayloadKeys?: string[];
  lastWebhookMatchedShipment?: boolean | null;
  lastWebhookMatchStatus?: 'matched' | 'unmatched' | 'disabled' | 'parse_error' | null;
  lastWebhookMatchedByField?: string | null;
  lastWebhookStatusValue?: string | null;
  lastWebhookStatusMapped?: boolean | null;
  lastWebhookMappedLocalStatus?: string | null;
  lastWebhookParseError?: string | null;
  webhookSignatureVerificationImplemented?: boolean;
  webhookAuthenticityVerification?: {
    mode: 'shared_secret' | 'disabled_dev_only';
    providerNativeSignatureVerified: false;
    note: string;
  };
  baseUrlConfigured: boolean;
  apiKeyConfigured: boolean;
  cargoIntegrationIdConfigured?: boolean;
  warehouseIdConfigured?: boolean;
  defaultDesiConfigured?: boolean;
  notificationUrlConfigured?: boolean;
  webhookRouteImplemented?: boolean;
  packageTypeUsed?: string;
  receiverAddressAvailability?: 'confirmed_required' | 'unknown_required';
  dummyKargoSupport?: 'available' | 'not_implemented';
  statusSyncSupport?: 'webhook_ingest' | 'not_implemented';
  missing: string[];
  deprecatedEnvFallbacks?: string[];
  warnings?: string[];
  navlungo?: {
    usernameConfigured: boolean;
    passwordConfigured: boolean;
    defaultSenderAddressIdConfigured: boolean;
    defaultSenderAddressIdValid?: boolean;
    senderFieldsConfigured?: boolean;
    defaultBarcodeFormat: string | null;
    defaultCarrierId: string | null;
    authDiagnosticsAvailable: boolean;
    runtimeShipmentExecutionEnabled: boolean;
    returnReverseImplementation: 'not_implemented';
  };
};

export type ShippingProvider = 'hepsijet' | 'kargo_entegrator' | 'try_oto' | 'kargonomi' | 'navlungo' | 'mng' | 'yurtici' | 'aras';

export type VendorShippingWarehouse = {
  id: string;
  vendorId: string;
  provider: ShippingProvider;
  warehouseId: string;
  name: string | null;
  address: string | null;
  isDefault: boolean;
  syncStatus?: {
    contactNamePresent: boolean;
    phonePresent: boolean;
    addressPresent: boolean;
    stateIdPresent: boolean;
    cityIdPresent: boolean;
    stateName: string | null;
    cityName: string | null;
    syncedAt: string | null;
    lookupStatus: string | null;
    lookupError: string | null;
  };
};

export type VendorShippingConfig = {
  providerSelectionContract: 'explicit-v1';
  vendorId: string;
  shopifyLocationGid: string | null;
  outboundMethod: 'KARGONOMI' | 'VENDOR_INTEGRATION' | null;
  selectedIntegrationProvider: 'SOPYO' | null;
  preferredProvider: ShippingProvider | null;
  shippingEnabled: boolean;
  defaultDesi: string;
  cargoIntegrationId: string | null;
  defaultWarehouseId: string | null;
  shippingVatPercent: string;
  warehouses: VendorShippingWarehouse[];
  providerMetadata: unknown;
  source: 'configured' | 'default';
  updatedAt?: string | null;
};

export type VendorShippingConfigUpdate = {
  preferredProviderSelection?: 'explicit';
  shopifyLocationGid?: string | null;
  outboundMethod?: 'KARGONOMI' | 'VENDOR_INTEGRATION' | null;
  selectedIntegrationProvider?: 'SOPYO' | null;
  preferredProvider?: ShippingProvider;
  shippingEnabled?: boolean;
  defaultDesi?: number;
  cargoIntegrationId?: string | null;
  defaultWarehouseId?: string | null;
  shippingVatPercent?: number;
  warehouses?: Array<{
    warehouseId: string;
    name?: string | null;
    address?: string | null;
    isDefault?: boolean;
    provider?: ShippingProvider;
  }>;
  providerMetadata?: unknown;
};

export type KargonomiWarehouseSyncResult = {
  ok: boolean;
  provider: 'KARGONOMI';
  mode: 'warehouse_detail_sync';
  vendorId: string;
  warehouseId: string;
  writesPerformed: boolean;
  warehouse: {
    contactNamePresent: boolean;
    phonePresent: boolean;
    addressPresent: boolean;
    stateName: string | null;
    cityName: string | null;
    stateId: string | null;
    cityId: string | null;
  };
  syncedConfig: VendorShippingConfig;
  warnings: string[];
};

export type AssignmentHistoryAction =
  | 'assigned'
  | 'vendor_blocked'
  | 'allocation_split_source_updated'
  | 'reassignment_requested'
  | 'reassigned'
  | 'admin_returned_to_vendor'
  | 'admin_note'
  | 'cancel_refund_review_requested'
  | 'economic_transfer_completed'
  | 'economic_transfer_retry_completed';

export type AssignmentHistoryEntry = {
  id?: string;
  action: AssignmentHistoryAction;
  fromVendorId: VendorId | null;
  toVendorId: VendorId;
  reason?: string;
  actorName: string;
  actorRole: 'admin' | 'vendor' | 'support' | 'finance' | 'system' | 'unknown';
  createdAt: string;
};

export type OperationalActionability = {
  actionable: boolean;
  reason: string | null;
};

export type OrderSummary = {
  shipmentActionEvidence?: {
    newOutboundEligibility: NewOutboundEligibility;
    allocationExecutionEvidence: 'absent' | 'present' | 'not_loaded';
    currentVendorExecution: null | Pick<ShipmentExecution, 'id' | 'provider' | 'shipmentStatus'> & { hasLabel: boolean };
  };
  outboundMethodSnapshot?: string | null;
  outboundIntegrationProviderSnapshot?: string | null;
  originalVendorId: VendorId;
  assignedVendorId: VendorId;
  id: string;
  // Compatibility alias for current pages/hooks. Maps to assignedVendorId.
  vendorId: VendorId;
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string | number;
  status: OrderStatus;
  allocationStatus: AllocationStatus;
  operationalActionability: OperationalActionability;
  isCancelled?: boolean;
  isCancellationConflict?: boolean;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancelRefundReviewStatus?: string | null;
  refundRecordCount?: number;
  latestOutboundRefundAttemptStatus?: string | null;
  cancellationReason?: AllocationBlockReason;
  reassignmentRequired: boolean;
  assignmentBlockedAt?: string;
  assignmentHistory: AssignmentHistoryEntry[];
  splitSummary?: AllocationSplitSummary | null;
  fulfillmentActionState: FulfillmentActionState;
  fulfillmentActionAvailable: boolean;
  fulfilledAt?: string;
  fulfilledByVendorId?: VendorId;
  shipmentCreatedAt?: string;
  shipmentUpdatedAt?: string;
  fulfillmentStatus: FulfillmentStatus;
  shippingStatus: ShippingStatus;
  trackingNumber?: string;
  carrier?: string;
  trackingUrl?: string;
  estimatedDelivery?: string;
  lineItemCount: number;
  date: string;
  customer: string;
  amount: string;
  channel: string;
};

export type VendorOrdersWorkflow = 'all' | 'awaitingShipment' | 'shipmentReview' | 'trackingMissing';

export type VendorOrdersListFilters = {
  allocationStatus?: 'active' | 'pending_reassignment' | 'vendor_blocked' | 'fulfilled';
  fulfillmentStatus?: 'Pending' | 'Processing' | 'Partially Fulfilled' | 'Fulfilled';
  shippingStatus?: 'Awaiting Shipment' | 'Label Created' | 'In Transit' | 'Delivered';
  blocked?: boolean;
  trackingMissing?: boolean;
};

export type VendorOrdersWorkflowSummary = {
  all: number;
  awaitingShipment: number;
  shipmentReview: number;
  trackingMissing: number;
};

export type OrderLineItem = {
  originalVendorId: VendorId;
  assignedVendorId: VendorId;
  id: string;
  sku: string;
  variantTitle: string;
  name: string;
  imageUrl?: string | null;
  quantity: number;
  price: string;
  shopifyProductId?: string | null;
  unitPriceVatIncluded?: string | null;
  lineTotalVatIncluded?: string | null;
  lineTaxAmount?: string | null;
  vatRate?: string | null;
  // Compatibility alias for current pages/hooks. Maps to assignedVendorId.
  vendorId: VendorId;
  fulfillmentStatus: FulfillmentStatus;
  allocationStatus: AllocationStatus;
  isCancelled?: boolean;
  isCancellationConflict?: boolean;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancellationReason?: AllocationBlockReason;
  reassignmentRequired: boolean;
  assignmentBlockedAt?: string;
  fulfillmentActionState: FulfillmentActionState;
  fulfillmentActionAvailable: boolean;
  fulfilledAt?: string;
  fulfilledByVendorId?: VendorId;
  shipmentCreatedAt?: string;
  shipmentUpdatedAt?: string;
  shippingStatus: ShippingStatus;
  trackingNumber?: string;
  carrier?: string;
  trackingUrl?: string;
  estimatedDelivery?: string;
};

export type OrderIntegrationSnapshot = {
  shopifyCreatedAt: string | null;
  currency: string | null;
  financialStatus: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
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

export type FinanceLedgerPreviewEntry = {
  id: string;
  eventType:
    | 'ORDER_CREATED'
    | 'PAYMENT_CAPTURED'
    | 'MARKETPLACE_COMMISSION_RESERVED'
    | 'VENDOR_PAYABLE_RESERVED'
    | 'SHIPPING_COST_RESERVED'
    | 'RETURN_CREATED'
    | 'REFUND_APPROVED'
    | 'REFUND_COMPLETED'
    | 'COMMISSION_REVERSED'
    | 'VENDOR_PAYABLE_REVERSED'
    | 'VENDOR_DEBT_CREATED'
    | 'MANUAL_ADJUSTMENT';
  sourceType: 'shopify_order' | 'shopify_return' | 'shopify_refund' | 'manual' | 'system';
  lineItemId: string | null;
  returnId: string | null;
  refundId: string | null;
  amount: string;
  currency: string;
  occurredAt: string;
  impact: {
    grossSales: string | null;
    marketplaceCommission: string | null;
    vendorPayable: string | null;
    shippingCostReserved: string | null;
    vendorDebt: string | null;
  };
};

export type FinanceLedgerPreview = {
  status: 'ready' | 'partial';
  currency: string;
  entries: FinanceLedgerPreviewEntry[];
  balance: {
    grossSales: string;
    marketplaceCommission: string;
    vendorPayable: string;
    shippingCostReserved: string;
    vendorDebt: string;
    netVendorPosition: string;
  };
  unknowns: string[];
  assumptions: string[];
  sourceFields: {
    orderId: string;
    orderNumber: string;
    allocationId: string;
    vendorId: string;
    lineItemCount: number;
    returnCount: number;
    refundCount: number;
    commissionProfile: 'configured' | 'unknown';
    shippingCost: 'confirmed' | 'provider_snapshot' | 'unknown';
    payoutAlreadyPaid: boolean;
  };
};

export type AllocationSplitSummary = {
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

export type AllocationSplitLineItem = {
  id: string;
  shopifyLineItemId: string;
  sourceLineItemId?: string | null;
  quantity: number;
  lineAmount: number;
  title?: string | null;
  sku?: string | null;
};

export type AllocationSplitBlocker = {
  code: string;
  message: string;
};

export type AllocationSplitWarning = AllocationSplitBlocker;

export type AllocationSplitPlannerResponse = {
  ok: true;
  writesPerformed: false;
  canSplit: boolean;
  decision: 'can_split' | 'use_full_allocation_reject' | 'blocked';
  blockers: AllocationSplitBlocker[];
  warnings: AllocationSplitWarning[];
  sourceAllocation: {
    id: string;
    allocationStatus: string;
    originalVendorId: string;
    assignedVendorId: string;
    sourceShopifyOrderId: string;
    sourceShopifyOrderNumber?: string | null;
  } | null;
  selectedLines: AllocationSplitLineItem[];
  remainingLines: AllocationSplitLineItem[];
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

export type AllocationSplitExecutionResponse = {
  ok: true;
  splitSummary: AllocationSplitSummary;
  sourceAllocationId: string;
  childAllocationId: string;
  sourceSaleLedgerId: string;
  remainingSaleLedgerId: string;
  childSaleLedgerId: string;
  idempotent: boolean;
};

export type OrderDetail = OrderSummary & {
  newOutboundEligibility?: NewOutboundEligibility | null;
  firstObservedDeliveredAt?: string | null;
  shippingAddress: string;
  notes: string;
  lineItems: OrderLineItem[];
  items: OrderLineItem[];
  orderSnapshot?: OrderIntegrationSnapshot | null;
  timeline: Array<{ label: string; at: string; assignmentHistoryId?: string }>;
  shipmentExecution?: ShipmentExecution | null;
  shopifyFulfillmentSync?: {
    status: 'synced' | 'pending' | 'failed' | 'not_available';
    fulfillmentOrderIdPresent: boolean;
    fulfillmentIdPresent: boolean;
    syncStatus: string | null;
    skippedReason: string | null;
    errorMessage: string | null;
    lastAttemptedAt: string | null;
  };
  shopifyDeliverySync?: {
    status: 'pending' | 'confirmed' | 'rejected' | 'outcome_unknown';
  } | null;
  shopifyReturnSignal?: {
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
  } | null;
  financeLedgerPreview?: FinanceLedgerPreview | null;
  allocationFinanceSummary?: AllocationFinanceSummary;
  splitSummary?: AllocationSplitSummary | null;
};

export type NewOutboundEligibility = {
  assessment: 'available' | 'unavailable' | 'not_evaluated';
  reasonCode: 'NO_TRACKING_EVIDENCE' | 'CARRIER_ONLY' | 'TRACKING_PAIR_PRESENT' | 'OUTSIDE_APPROVED_POLICY' | 'EXECUTION_EVIDENCE_NOT_LOADED';
  coverage: 'approved_frozen_kargonomi_no_execution' | 'outside_approved_policy';
  evidence: 'complete' | 'not_loaded';
};

export type AllocationFinanceSummary = {
  available: boolean;
  resolutionStatus: string;
  productValue: string | null;
  commission: string | null;
  commissionVat: string | null;
  shippingDeduction: string | null;
  shippingDeductionStatus: 'available' | 'pending' | 'unavailable';
  primaryPayable: {
    type: 'estimated' | 'approved' | 'paid_payout_contribution' | 'cashless_offset_contribution';
    amount: string;
  } | null;
  settlementStatus: 'pending' | 'accruing' | 'payable' | 'partially_refunded' | 'held' | 'settled' | 'disputed' | 'cashless_completed' | null;
  payoutStatus:
    | 'pending'
    | 'approved'
    | 'paid'
    | 'hold'
    | 'draft'
    | 'review'
    | 'execution_pending'
    | 'paid_placeholder'
    | 'cashless_completed'
    | null;
  paidAt: string | null;
};

export type EconomicTransferSummary = {
  id: string;
  status: string;
  fromVendorId: VendorId;
  toVendorId: VendorId;
  reason: string | null;
  completedAt: string | null;
  adminActorUserId: string | null;
};

export type CancelRefundReviewSummary = {
  status: string;
  reason: string | null;
  note: string | null;
  requestedAt: string | null;
  requestedByUserId: string | null;
};

export type OutboundRefundAttemptSummary = {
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

export type ProductPanelVariantDisableEventSummary = {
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

export type ProductPanelVariantDisableDryRunSendResult = {
  ok: true;
  attempted: number;
  resolved: number;
  failed: number;
  skipped: number;
  latestEventStatuses: ProductPanelVariantDisableEventSummary[];
};

export type ShopifyRefundPreviewRestockType = 'CANCEL' | 'NO_RESTOCK';

export type FulfillmentOrderCancellationClassification =
  | 'safe_to_cancel'
  | 'open_unsubmitted_refund_requires_post_check'
  | 'unsafe_mixed_fulfillment_order'
  | 'already_closed_or_cancelled'
  | 'unsupported_request_status'
  | 'quantity_mismatch'
  | 'unknown';

export type FulfillmentOrderCancellationOverallClassification =
  | 'safe_to_cancel'
  | 'no_cancellation_needed'
  | 'post_check_required'
  | 'blocked'
  | 'unknown';

export type FulfillmentOrderCancellationPreview = {
  affectedFulfillmentOrders: Array<{
    fulfillmentOrderId: string;
    status: string | null;
    requestStatus: string | null;
    supportedActions: string[] | null;
    assignedLocationId: string | null;
    classification: FulfillmentOrderCancellationClassification;
    blockers: string[];
    warnings: string[];
    lineItems: Array<{
      fulfillmentOrderLineItemId: string;
      shopifyLineItemId: string;
      selected: boolean;
      ownerAllocationId: string | null;
      selectedQuantity: number | null;
      remainingQuantity: number | null;
      totalQuantity: number | null;
    }>;
  }>;
  overallClassification: FulfillmentOrderCancellationOverallClassification;
  blockers: string[];
  warnings: string[];
  diagnosticCode?: string;
  diagnosticMessage?: string;
};

export type MixedFulfillmentOrderDirectRefundProbe = {
  eligible: boolean;
  code: 'mixed_fulfillment_order_direct_refund_probe';
  message: string;
  blockers: string[];
  warnings: string[];
  selectedLineItems: Array<{
    lineItemId: string;
    quantity: number;
  }>;
  sourceLineItems: Array<{
    lineItemId: string;
    preRefundRemainingQuantity: number;
  }>;
};

export type ShopifyRefundPreviewResult = {
  ok: true;
  writesPerformed: false;
  allocationId: string;
  shopifyOrderId: string;
  refundLineItemsPreview: Array<{
    lineItemId: string;
    quantity: number;
    restockType: ShopifyRefundPreviewRestockType;
  }>;
  suggestedRefund: {
    totalRefundAmount: string | null;
    productRefundAmount: string | null;
    currencyCode: string | null;
    totalTaxAmount: string | null;
    shippingAmount: string | null;
    shippingMaximumRefundableAmount: string | null;
    suggestedTransactions: Array<{
      gateway: string | null;
      amount: string | null;
      currencyCode: string | null;
      parentTransactionId: string | null;
    }>;
  } | null;
  refundMode: 'PRODUCT_ONLY' | 'PRODUCT_AND_SHIPPING' | 'SHIPPING_ONLY';
  shippingEligibility: {
    status: 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNRESOLVED';
    reasonCode: string;
  };
  fulfillmentOrderCancellation: FulfillmentOrderCancellationPreview;
  warnings: string[];
  blockers: string[];
  missingData: string[];
  mixedFulfillmentOrderDirectRefundProbe?: MixedFulfillmentOrderDirectRefundProbe;
};

export type ShopifyRefundExecutionPayload = {
  restockType: ShopifyRefundPreviewRestockType;
  refundShipping: false;
  notifyCustomer: boolean;
  note: string;
  confirmRefund: true;
  confirmPostRefundFulfillmentCheck?: boolean;
  confirmMixedFulfillmentOrderDirectRefundProbe?: boolean;
};

export type ShopifyRefundExecutionResult = {
  ok: true;
  writesPerformed: true;
  status: 'SHOPIFY_ACTION_PENDING';
  shopifyRefundId: string | null;
  attemptId: string;
  message: string;
};

export type VendorAllocationSummary = {
  originalVendorId: VendorId;
  assignedVendorId: VendorId;
  vendorId: VendorId;
  vendorName: string;
  allocationOrderId: string;
  status: OrderStatus;
  allocationStatus: AllocationStatus;
  isCancelled?: boolean;
  isCancellationConflict?: boolean;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  cancellationReason?: AllocationBlockReason;
  reassignmentRequired: boolean;
  assignmentBlockedAt?: string;
  reassignmentCandidateVendorIds: VendorId[];
  reassignmentNote?: string;
  reassignedAt?: string;
  reassignedBy?: string;
  assignmentHistory: AssignmentHistoryEntry[];
  fulfillmentActionState: FulfillmentActionState;
  fulfillmentActionAvailable: boolean;
  fulfilledAt?: string;
  fulfilledByVendorId?: VendorId;
  shipmentCreatedAt?: string;
  shipmentUpdatedAt?: string;
  fulfillmentStatus: FulfillmentStatus;
  shippingStatus: ShippingStatus;
  trackingNumber?: string;
  carrier?: string;
  sopyoShopifySync?: { status: string; conflictReasonCode: string | null } | null;
  trackingUrl?: string;
  estimatedDelivery?: string;
  allocationTotal: string;
  lineItems: OrderLineItem[];
  refundedItems: ReturnLineItem[];
  refundTotal: string;
  returnRecordCount?: number;
  returnRecords?: Array<{
    id: string;
    status: string;
    reason: string | null;
    createdAt: string;
    updatedAt?: string;
    returnOwnershipSummary?: ReturnOwnershipSummary | null;
  }>;
  financeIntegrityAlerts?: FinanceIntegrityAlertSummary[];
  transferSummary?: EconomicTransferSummary | null;
  splitSummary?: AllocationSplitSummary | null;
  cancelRefundReview?: CancelRefundReviewSummary | null;
  outboundRefundAttemptSummary?: OutboundRefundAttemptSummary | null;
  productPanelVariantDisableEvents?: ProductPanelVariantDisableEventSummary[];
};

export type FinanceIntegrityAlertSummary = {
  id: string;
  severity: string;
  category: string;
  reason: string;
  status: string;
  detectedAt: string;
  vendorAllocationId: string | null;
  allocationEconomicTransferId: string | null;
  affectedLedgerIds?: unknown;
  acknowledgedAt?: string | null;
  acknowledgedByUserId?: string | null;
  acknowledgmentNote?: string | null;
};

export type FinanceIntegrityAlertAcknowledgeResult = {
  ok: true;
  alert: FinanceIntegrityAlertSummary & {
    dedupeKey: string;
    acknowledgedAt: string | null;
    acknowledgedByUserId: string | null;
    acknowledgmentNote: string | null;
    resolvedAt: string | null;
    resolvedByUserId: string | null;
    resolutionNote: string | null;
    resolutionValidationJson?: unknown;
    resolutionType?: string | null;
    updatedAt: string;
  };
};

export type FinanceIntegrityAlertResolveResult = FinanceIntegrityAlertAcknowledgeResult;

export type FinanceIntegrityAlertFinding = {
  category: string;
  severity: string;
  reason: string;
  dedupeKey: string;
  vendorAllocationId: string;
  allocationEconomicTransferId: string | null;
  affectedLedgerIds: string[];
  createdAlertId: string | null;
};

export type FinanceIntegrityAlertRescanResult = {
  ok: true;
  alertId: string;
  dryRun: boolean;
  writesPerformed: boolean;
  matchingAlertStillDetected: boolean;
  scope: {
    vendorAllocationId: string | null;
    allocationEconomicTransferId: string | null;
  };
  findings: FinanceIntegrityAlertFinding[];
};

export type TransferRecoveryClassification =
  | 'healthy'
  | 'retry_candidate'
  | 'force_complete_candidate'
  | 'manual_investigation_required';

export type TransferRecoveryLedgerState = {
  id: string | null;
  exists: boolean;
  active: boolean;
  voided: boolean;
  supersededByLedgerId?: string | null;
};

export type TransferRecoveryDiagnostics = {
  transferId: string;
  transferStatus: string;
  sourceVendorId: string;
  targetVendorId: string;
  sourceLedger: TransferRecoveryLedgerState;
  targetLedger: TransferRecoveryLedgerState;
  assignment: {
    assignedVendorId: string | null;
    expectedVendorId: string;
    consistent: boolean;
  };
  economicOwner: {
    ownerVendorId: string | null;
    activeSaleLedgerId: string | null;
    resolutionStatus: string;
  };
  financeIntegrityAlerts: FinanceIntegrityAlertSummary[];
  recoveryClassification: TransferRecoveryClassification;
  recommendedAction: string;
};

export type EconomicTransferRetryResult = {
  ok: boolean;
  transfer?: unknown;
  diagnostics?: unknown;
  alertResolution?: unknown;
  message?: string;
};

export type ShopifyOrderBreakdown = {
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string | number;
  customer: string;
  financialStatus?: string | null;
  customerRefundCompletion?: CustomerRefundCompletion;
  refundWebhookStatus?: RefundWebhookStatus | null;
  createdAt: string;
  productPanelVariantDisableMode?: {
    enabled: boolean;
    dryRun: boolean;
  };
  customerCancellations?: CustomerCancellationRequestSummary[];
  allocations: VendorAllocationSummary[];
};

export type CustomerCancellationRequestSummary = {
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
};

export type RefundWebhookStatus = 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'FAILED';

export type CustomerRefundCompletion = {
  status:
    | 'NO_VERIFIED_MONETARY_REFUND'
    | 'VERIFIED_PARTIAL_CUSTOMER_REFUND'
    | 'VERIFIED_FULL_CUSTOMER_REFUND'
    | 'UNRESOLVED';
  reasonCode: string;
  displayFinancialStatus: string | null;
  currency: string | null;
  totalReceivedAmount: string | null;
  totalRefundedAmount: string | null;
  netPaymentAmount: string | null;
  totalOutstandingAmount: string | null;
  totalRefundedShippingAmount: string | null;
};

export type ReturnStatus =
  | 'Requested'
  | 'Approved'
  | 'Declined'
  | 'Cancelled'
  | 'Closed'
  | 'Processed'
  | 'Refunded'
  | 'Rejected'
  | 'Pending'
  | 'In Review';

export type ReturnOwnershipSummary = {
  originalVendorId: VendorId | null;
  originalVendorName: string | null;
  assignedVendorId: VendorId | null;
  assignedVendorName: string | null;
  returnOwnerVendorId: VendorId | null;
  returnOwnerVendorName: string | null;
  refundFinanceOwnerVendorId: VendorId | null;
  refundFinanceOwnerVendorName: string | null;
  economicOwnerVendorId: VendorId | null;
  economicOwnerVendorName: string | null;
  ownershipSource: 'assigned_vendor' | 'return_owner_snapshot' | 'active_sale_ledger' | 'unknown';
  transferSummary?: {
    fromVendorId: VendorId | null;
    fromVendorName: string | null;
    toVendorId: VendorId | null;
    toVendorName: string | null;
    transferCompletedAt: string | null;
  } | null;
};

export type ReturnSummary = {
  shopifyClosedAt?: string | null;
  shopifyClosureStatus?: string | null;
  originalVendorId: VendorId;
  assignedVendorId: VendorId;
  id: string;
  // Compatibility alias for current pages/hooks. Maps to assignedVendorId.
  vendorId: VendorId;
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string | number;
  sourceShopifyRefundId: string;
  sourceShopifyReturnId?: string | null;
  sourceShopifyReturnGid?: string | null;
  sourceType?: 'shopify_refund' | 'shopify_return_request';
  status: ReturnStatus;
  returnLifecycleStatus?: string | null;
  relatedOrderId: string;
  date: string;
  updatedAt?: string;
  customer: string;
  reason: string;
  returnReasonNote?: string | null;
  returnProvider?: string | null;
  returnProviderShipmentId?: string | null;
  returnLabel?: string | null;
  returnReferenceId?: string | null;
  navlungoReturnCreatedAt?: string | null;
  returnProviderSnapshot?: Record<string, unknown> | null;
  returnCarrierName?: string | null;
  returnTrackingNumber?: string | null;
  returnTrackingUrl?: string | null;
  vendorReceivedAt?: string | null;
  vendorReviewedAt?: string | null;
  vendorDecision?: 'approved' | 'rejected' | null;
  vendorDecisionReason?: string | null;
  amount: string;
  itemTitle?: string | null;
  displayTitle?: string | null;
  variantTitle?: string | null;
  refundedSkus?: string[];
  refundedItems?: ReturnLineItem[];
  returnOwnershipSummary?: ReturnOwnershipSummary | null;
};

export type DashboardReturnSummary = {
  id: string;
  status: string;
  sourceShopifyRefundId: string | null;
  createdAt: string;
};

export type ReturnLineItem = {
  originalVendorId: VendorId;
  assignedVendorId: VendorId;
  id: string;
  sku: string;
  variantTitle: string;
  name: string;
  imageUrl?: string | null;
  quantity: number;
  condition: 'New' | 'Opened' | 'Damaged';
  refundAmount: string;
  // Compatibility alias for current pages/hooks. Maps to assignedVendorId.
  vendorId: VendorId;
};

export type ReturnDetail = ReturnSummary & {
  resolution: string;
  refundMethod: string;
  processedBy: string;
  refundedItems: ReturnLineItem[];
  items: ReturnLineItem[];
  timeline: Array<{ label: string; at: string }>;
  settlementRefundAdjustments?: SettlementRefundAdjustmentReference[];
  returnOwnershipSummary?: ReturnOwnershipSummary | null;
};

export type KargonomiReturnPreview = {
  ok: true;
  provider: 'KARGONOMI';
  mode: 'return_preview';
  returnId: string;
  ready: boolean;
  missingFields: string[];
  direction: 'CUSTOMER_TO_VENDOR';
  senderSource: 'CUSTOMER_ORDER_ADDRESS';
  receiverSource: 'VENDOR_KARGONOMI_WAREHOUSE';
  previewPayload: Record<string, unknown>;
  notes: string[];
};

export type SupportTicketPriority = 'low' | 'normal' | 'high';
export type SupportTicketStatus = 'OPEN' | 'IN_REVIEW' | 'WAITING_FOR_VENDOR' | 'RESOLVED' | 'CLOSED';
export type SupportTicketCategory = 'ORDER' | 'RETURN' | 'REFUND' | 'SHIPMENT' | 'TRACKING' | 'PAYOUT' | 'INVOICE' | 'OTHER';
export type SupportTicketContextType = 'order' | 'return' | 'shipment' | 'general';

export type CreateSupportTicketInput = {
  subject: string;
  message: string;
  priority: SupportTicketPriority;
  category?: SupportTicketCategory;
  contextType: SupportTicketContextType;
  contextId?: string | null;
  contextSnapshot?: Record<string, unknown> | null;
};

export type SupportTicketNote = {
  id: string;
  supportTicketId: string;
  authorUserId: string;
  authorName: string;
  authorRole: string;
  content: string;
  createdAt: string;
};

export type SupportTicketReply = {
  id: string;
  supportTicketId: string;
  authorUserId: string;
  authorName: string;
  authorRole: 'ADMIN' | 'VENDOR';
  message: string;
  createdAt: string;
};

export type SupportTicketSla = {
  isOverdue: boolean;
  dueLabel: string;
  escalationLevel: 'none' | 'due_soon' | 'overdue' | 'escalated';
  dueAt: string | null;
  overdueByHours: number | null;
};

export type SupportTicketContextSummary = {
  route?: string;
  path?: string;
  orderNumber?: string;
  returnNumber?: string;
  status?: string;
  flags?: Record<string, boolean>;
};

export type SupportTicket = {
  id: string;
  createdAt: string;
  updatedAt: string;
  createdByUserId: string;
  createdByRole: string;
  vendorId: VendorId;
  vendorName: string | null;
  subject: string;
  message: string;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  category: SupportTicketCategory;
  assigneeUserId: string | null;
  assigneeName: string | null;
  vendorUnreadCount: number;
  adminUnreadCount: number;
  lastReplyAt: string | null;
  lastReplyByRole: 'ADMIN' | 'VENDOR' | null;
  firstResponseDueAt: string | null;
  nextResponseDueAt: string | null;
  escalatedAt: string | null;
  escalationReason: string | null;
  sla: SupportTicketSla | null;
  contextType: SupportTicketContextType;
  contextId: string | null;
  contextSummary?: SupportTicketContextSummary | null;
  contextSnapshot?: unknown;
  resolvedAt: string | null;
  closedAt: string | null;
  notes?: SupportTicketNote[];
  replies?: SupportTicketReply[];
};

export type SupportAttentionSeverity = 'info' | 'warning' | 'critical';

export type SupportAttentionTicket = {
  id: string;
  ticketReference: string;
  subject: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  category: SupportTicketCategory;
  vendorId: VendorId | string;
  vendorName: string | null;
  relatedOrderReference: string | null;
  contextType: SupportTicketContextType;
  contextId: string | null;
  sla: SupportTicketSla;
  severity: SupportAttentionSeverity;
  createdAt: string;
  updatedAt: string;
  waitingSince: string;
  ageHours: number;
  destinationPath: string;
};

export type SupportAttentionTicketsPage = {
  generatedAt: string;
  total: number;
  limit: number;
  offset: number;
  sort: 'updatedAt_asc_id_asc';
  items: SupportAttentionTicket[];
};

export type SupportTicketsPage = {
  items: SupportTicket[];
  total: number;
  hasNextPage: boolean;
  nextCursor: string | null;
  bucketCounts?: Record<'all' | 'needs_assignment' | 'needs_response' | 'escalated' | 'overdue' | 'waiting_vendor' | 'resolved', number>;
};

export type SupportPageFilters = {
  search?: string;
  cursor?: string | null;
  bucket?: string;
  status?: string;
  category?: string;
  priority?: string;
  assignee?: string;
  unresolvedOnly?: boolean;
  unreadOnly?: boolean;
  workflow?: string;
  timeZone?: string;
};

export type SupportAnalyticsKpis = {
  openTickets: number;
  overdueTickets: number;
  avgFirstResponseHours: number | null;
  avgResolutionHours: number | null;
  waitingOnVendor: number;
  resolvedToday: number;
};

export type SupportAnalyticsCategoryInsight = {
  category: SupportTicketCategory;
  ticketCount: number;
  overdueCount: number;
  overduePercent: number;
  avgResolutionHours: number | null;
};

export type SupportAnalyticsVendorInsight = {
  vendorId: VendorId;
  vendorName: string | null;
  ticketCount: number;
  unresolvedCount: number;
  overdueCount: number;
  overduePercent: number;
  avgResolutionHours: number | null;
  needsAttention: boolean;
};

export type SupportAnalyticsSla = {
  overdueTickets: number;
  overduePercent: number;
  avgResponseDelayHours: number | null;
  avgResolutionHours: number | null;
  breachesByCategory: Array<{
    category: SupportTicketCategory;
    overdueCount: number;
  }>;
};

export type SupportAnalyticsAssignmentInsight = {
  assigneeName: string;
  ticketCount: number;
  overdueCount: number;
  avgFirstResponseHours: number | null;
  unassignedOpenTickets: number;
};

export type SupportAnalyticsTrendPoint = {
  date: string;
  created: number;
  resolved: number;
  overdue: number;
};

export type SupportAnalytics = {
  generatedAt: string;
  kpis: SupportAnalyticsKpis;
  categoryInsights: SupportAnalyticsCategoryInsight[];
  vendorInsights: SupportAnalyticsVendorInsight[];
  slaInsights: SupportAnalyticsSla;
  assignmentInsights: SupportAnalyticsAssignmentInsight[];
  trends: SupportAnalyticsTrendPoint[];
};

export type FinanceTransactionStatus = 'Completed' | 'Pending' | 'Reconciled' | 'Failed' | 'Recorded';

export type FinanceSummary = {
  grossSales: string;
  refunds: string;
  netRevenue: string;
  platformFee: string;
  commissionVat?: string;
  shippingDeductions?: string;
  payoutEstimate: string;
  totalRevenue: string;
  availableBalance: string;
  pendingPayouts: string;
  refundsThisMonth: string;
  accruedBalance?: string;
  payableBalance?: string;
  heldBalance?: string;
  refundedBalance?: string;
  pendingSettlement?: string;
  vendorBalance?: string;
  outstandingVendorDebt?: string;
  netPayableAfterDebt?: string;
};

export type PayoutBatchStatus =
  | 'draft'
  | 'review'
  | 'approved'
  | 'cancelled'
  | 'execution_pending'
  | 'paid'
  | 'paid_placeholder'
  | 'cashless_completed';

export type PayoutBatch = {
  /** Admin-only detail projection; never inferred for historical payments. */
  compatiblePayment?: {settlementId:string;contract:string;status:string;amountMinor:number;currency:string;
    destination:null|{iban:string;beneficiary:string;profileId:string;version:number;recordedBy:string;recordedAt:string;capturedBy:string;capturedAt:string};
    paymentReference:string|null;cancelledBy:string|null;cancellationReason:string|null;confirmedEftNotSent:boolean};

  id: string;
  vendorId: string;
  status: PayoutBatchStatus;
  grossAmount: string;
  commissionAmount: string;
  commissionVatAmount: string;
  shippingDeductionAmount: string;
  refundAmount: string;
  correctionCreditAmount?: string;
  correctionDeductionAmount?: string;
  payableBeforeDebtOffset?: string;
  outstandingDebtAmount?: string;
  debtOffsetAmount?: string;
  netAmount: string;
  r1OffsetAmount?: string;
  r1RefundOffsetAmount?: string | null;
  r1DebtOffsetAmount?: string | null;
  r1ApprovedPayable?: string | null;
  remainingDebtAmount?: string;
  currency: string;
  createdByUserId: string | null;
  paidAt?: string | null;
  paidByUserId?: string | null;
  eftExecutedAt?: string | null;
  eftDeclaredAt?: string | null;
  eftAttestedAt?: string | null;
  eftAttestedByUserId?: string | null;
  paymentReference?: string | null;
  internalNote?: string | null;
  createdAt: string;
  updatedAt: string;
  lineCount: number;
  correctionCreditLines?: Array<{ id: string; settlementCreditLineId: string; amountMinor: number; status: string }>;
  warning: string | null;
};

export type SettlementRefundAdjustmentReference = {
  id: string;
  refundRecordId?: string;
  originalOrderId?: string;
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

export type PayoutBatchSummary = {
  eligibleRowCount: number;
  eligibleSettlementCount?: number;
  eligibleClosureCount?: number;
  eligibleCreditCount?: number;
  eligibleCreditAmount?: string;
  eligibleNetAmount: string;
  blockedRowCount: number;
  outstandingDebtAmount?: string;
  debtOffsetPreviewAmount?: string;
  netEligibleAfterDebtOffset?: string;
  remainingDebtAfterPreview?: string;
  latestBatch: PayoutBatch | null;
};

export type LatestCompletedPayment = {
  id: string;
  netAmount: string;
  currency: string;
  paidAt: string;
};

export type VendorDebtHistoryProduct = {
  title: string | null;
  sku: string | null;
  quantity: number;
};

export type VendorDebtHistoryOffset = {
  id: string;
  createdAt: string;
  payoutBatchId: string | null;
  payoutBatchStatus: string | null;
  offsetAmountMinor: number;
  remainingDebtAfterEventMinor: number;
};

export type VendorDebtHistoryEvent = {
  id: string;
  createdAt: string;
  type: string;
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
  products: VendorDebtHistoryProduct[];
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
  offsetHistory: VendorDebtHistoryOffset[];
};

export type VendorDebtHistory = {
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
  events: VendorDebtHistoryEvent[];
};

export type VendorFinancialProfile = {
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

export type SettlementScheduleFrequencyType = 'WEEKLY' | 'BIWEEKLY';
export type SettlementScheduleWeekday = 'MONDAY' | 'TUESDAY' | 'WEDNESDAY' | 'THURSDAY' | 'FRIDAY';

export type SettlementScheduleProfile = {
  settlementDelayDays: number;
  settlementFrequencyType: SettlementScheduleFrequencyType;
  weeklySettlementDay: SettlementScheduleWeekday;
  autoSettlementDraftEnabled: boolean;
  autoSettlementApproveEnabled: boolean;
  autoSettlementInvoiceEnabled: boolean;
};

export type SettlementScheduleState =
  | 'READY'
  | 'DRAFT_EXISTS'
  | 'SETTLEMENT_EXISTS'
  | 'NOT_DUE'
  | 'AUTO_DRAFT_DISABLED'
  | 'NO_ELIGIBLE_ROWS'
  | 'BLOCKED'
  | 'CONFIG_MISSING';

export type SettlementReplacementAssessmentResponse = {
  outcome: 'ELIGIBLE' | 'BLOCKED' | 'UNKNOWN';
  writesPerformed: false;
  safeForAdminConsideration: boolean;
  originalSettlementApprovalId: string;
  vendorId: string;
  originalCutoff: string | null;
  cancellationProvenance: 'VERIFIED_DRAFT' | 'UNVERIFIED' | 'INELIGIBLE';
  replacementLineage: 'CLEAR' | 'CLAIMED' | 'UNKNOWN';
  refundEvidence: Array<{ refundFinanceLedgerEntryId: string; historicalSaleFinanceLedgerEntryId: string;
    capturedAt: string; afterCutoff: boolean }>;
  blockers: Array<{ code: string; detail: string; sourceId?: string }>;
  unknowns: Array<{ code: string; detail: string; sourceId?: string }>;
  existingReplacement: { id: string; status: string; replacementRequestId: string | null } | null;
};

export type SettlementReplacementDraftResponse = {
  outcome: 'CREATED' | 'REPLAYED';
  replacementSettlementApprovalId: string;
  originalSettlementApprovalId: string;
  vendorId: string;
  requestId: string;
  status: string;
  writesPerformed: boolean;
};

export type SettlementScheduleDryRunVendor = {
  vendorId: string;
  vendorName: string | null;
  due: boolean;
  dueReason: string;
  schedule: SettlementScheduleProfile;
  state: SettlementScheduleState;
  scheduledCycleKey: string;
  existingSettlementApprovalId: string | null;
  existingSettlementApprovalStatus: 'draft' | 'approved' | 'cancelled' | null;
  preview?: Record<string, unknown> | null;
  eligibleLineCount: number;
  excludedActiveApprovalRowCount: number;
  netPayableMinor: number;
  pendingRefundAdjustmentCount: number;
  pendingRefundAdjustmentTotalMinor: number;
  netAfterPendingRefundAdjustmentsMinor: number;
  canCreateDraft: boolean;
  blockedReason: string | null;
  warnings: string[];
};

export type SettlementScheduleDryRunResponse = {
  ok: true;
  writesPerformed: false;
  runDate: string;
  periodEnd: string;
  scheduledDraftCreationAllowed: boolean;
  scheduledDraftAvailableAt: string;
  summary: {
    vendorsChecked: number;
    dueVendors: number;
    autoDraftEligibleVendors: number;
    totalEligibleLineCount: number;
    totalNetPayableMinor: number;
  };
  vendors: SettlementScheduleDryRunVendor[];
  notes: string[];
};

export type SettlementScheduleCreateDraftsResponse = {
  ok: true;
  writesPerformed: boolean;
  runDate: string;
  periodEnd: string;
  summary: {
    vendorsChecked: number;
    dueVendors: number;
    created: number;
    skipped: number;
    failed: number;
  };
  createdDrafts: Array<{
    vendorId: string;
    settlementApprovalId: string;
    status: string;
    lineCount: number;
    netPayableMinor: number;
  }>;
  skipped: Array<{
    vendorId: string;
    reason: string;
  }>;
  failed: Array<{
    vendorId: string;
    reason: string;
  }>;
  dryRun: SettlementScheduleDryRunResponse;
};

export type SettlementScheduleAutoDraftJobMode = 'DRY_RUN' | 'WRITE';

export type SettlementScheduleAutoDraftJobVendorResult = {
  vendorId: string;
  state: string;
  due: boolean | null;
  autoDraftEnabled: boolean | null;
  eligibleLineCount: number | null;
  pendingRefundAdjustmentCount: number | null;
  estimatedNetPayableMinor: number | null;
  createdSettlementApprovalId: string | null;
  skippedReason: string | null;
  blockers: string[];
};

export type SettlementScheduleAutoDraftJobResponse = {
  ok: boolean;
  writesPerformed: boolean;
  runDate: string;
  mode: SettlementScheduleAutoDraftJobMode;
  enabled: boolean;
  dryRun: boolean;
  summary: {
    vendorsChecked: number | null;
    dueVendors: number | null;
    readyVendors: number | null;
    createdDrafts: number | null;
    skipped: number | null;
    blocked: number | null;
    existingDrafts: number | null;
  };
  vendors: SettlementScheduleAutoDraftJobVendorResult[];
  notes: string[];
  jobRun: {
    id: string | null;
    status: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    recordedWritesPerformed?: boolean;
  } | null;
};

export type SettlementScheduleAutoDraftJobStatusResponse = {
  ok: true;
  writesPerformed: false;
  enabled: boolean;
  dryRun: boolean;
  mode: SettlementScheduleAutoDraftJobMode;
  lastRun: {
    id: string;
    runDate: string;
    status: string;
    writesPerformed: boolean;
    createdDraftCount: number;
    skippedCount: number;
    blockedCount: number;
    startedAt: string;
    finishedAt: string | null;
  } | null;
  evidence?: {
    runDate: string;
    recordsTruncated: boolean;
    createdClaimsAvailable: boolean;
    jobOutcomeMetadataComplete: boolean;
    jobOutcomesTruncated: boolean;
    jobError: string | null;
    jobVendorOutcomes: Array<{ vendorId: string; state: 'SKIPPED' | 'FAILED'; reason: string }>;
    settlements: Array<{
      id: string;
      vendorId: string;
      scheduledCycleKey: string | null;
      status: string;
      cycleAligned: boolean;
      jobProvenance: 'MATCHED_METADATA' | 'UNKNOWN';
      lineCount: number;
      sourceLines: Array<{ id: string; financeLedgerEntryId: string; lineType: string }>;
      sourceLinesTruncated: boolean;
    }>;
    jobCreatedClaims: Array<{
      vendorId: string;
      settlementApprovalId: string;
      evidence: 'MATCHED' | 'MISSING_OR_UNLISTED' | 'CONTRADICTORY';
    }>;
    notes: string[];
  } | null;
  notes: string[];
};

export type ScheduledJobRunRecord = {
  id:string;runDate:string;status:string;writesPerformed:boolean;startedAt:string;finishedAt:string|null;
  recordedCounters:{createdDrafts:number;skipped:number;blocked:number};
};
export type ScheduledJobHistoryPage<T> = {
  readOnly:true;asOf:string;records:T[];
  coverage:{available:boolean;totalRecords:number|null;knownRecords:number;returnedRecords:number;pageSize:50;hasNextPage:boolean;nextCursor:string|null};
};
export type ScheduledJobHistoryDetail = {
  readOnly:true;asOf:string;run:ScheduledJobRunRecord;jobError:string|null;
  counts:{outcomes:number|null;references:number|null;settlements:number};notes:string[];
};
export type ScheduledJobEvidenceKind = 'outcomes'|'references'|'settlements';
export type ScheduledJobEvidenceRow = {position:number;vendorId:string} & (
  {state:'SKIPPED'|'FAILED';reason:string} |
  {settlementApprovalId:string;evidence:'MATCHED'|'MISSING_OR_UNLISTED'|'CONTRADICTORY'} |
  {settlementApprovalId:string;status:string;lineCount:number;cycleAligned:boolean;jobProvenance:'MATCHED_METADATA'|'UNKNOWN'}
);
export type ScheduledJobEvidencePage = ScheduledJobHistoryPage<ScheduledJobEvidenceRow> & {jobRunId:string;kind:ScheduledJobEvidenceKind};

export type VendorBillingProfile = {
  id: string;
  vendorId: string;
  legalCompanyName: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  billingAddress: string | null;
  billingCity: string | null;
  billingDistrict: string | null;
  iban: string | null;
  bankBeneficiaryName?: string | null;
  authorizedPerson: string | null;
  billingEmail: string | null;
  billingPhone: string | null;
  legalEntityType: string | null;
  logoIsbasiCustomerCode: string | null;
  logoIsbasiCustomerId: string | null;
  logoIsbasiEinvoiceEligible: boolean | null;
  logoIsbasiLastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type VendorBillingLegalSelfView = {
  legalCompanyName: string | null;
  legalEntityType: string | null;
  taxNumber: string | null;
  taxOffice: string | null;
  billingAddress: string | null;
  billingCity: string | null;
  billingDistrict: string | null;
  authorizedPerson: string | null;
  billingEmail: string | null;
  billingPhone: string | null;
  iban: string | null;
  bankBeneficiaryName?: string | null;
};

export type VendorBillingProfileInput = {
  legalCompanyName: string;
  taxNumber: string;
  taxOffice: string;
  billingAddress: string;
  billingCity?: string | null;
  billingDistrict?: string | null;
  iban?: string | null;
  bankBeneficiaryName?: string | null;
  authorizedPerson?: string | null;
  billingEmail?: string | null;
  billingPhone?: string | null;
  legalEntityType?: string | null;
  logoIsbasiCustomerCode?: string | null;
};

export type VendorStatus = {
  vendorId: VendorId | string;
  vendorName: string;
  status: string;
  restricted: boolean;
  restrictionReason: string | null;
  changedByUserId: string | null;
  changedByEmail: string | null;
  changedAt: string | null;
};

export type VendorStatusInput = {
  status: 'active' | 'inactive';
  reason?: string;
};

export type VendorDirectoryStatusFilter = 'all' | 'active' | 'restricted';

export type VendorDirectoryItem = {
  vendorId: string;
  vendorName: string;
  status: string;
  statusLabel: 'Active' | 'Restricted';
  restrictionReason: string | null;
  restrictedAt: string | null;
  updatedAt: string;
  createdAt: string;
  profileUrl: string;
};

export type VendorDirectoryResponse = {
  vendors: VendorDirectoryItem[];
  hasMore?: boolean;
  nextCursor?: string | null;
  generatedAt: string;
  filters: {
    search: string | null;
    status: VendorDirectoryStatusFilter;
    limit: number;
  };
};

export type VendorProvisioningInput = {
  vendorId: string;
  vendorName: string;
  adminName: string;
  adminEmail: string;
  restrictionReason: string;
};

export type VendorProvisioningResult = {
  vendorId: string;
  vendorName: string;
  adminUserId: string;
  adminEmail: string;
  temporaryPassword: string;
  vendorStatus: string;
  restrictionReason: string;
};

export type VendorLoginUser = {
  userId: string;
  name: string;
  email: string;
  role: string;
  status: string;
  vendorMembershipCount: number;
  credentialVersion: number;
  resetEligible: boolean;
  ineligibilityReason: string | null;
};

export type VendorLoginUsersResponse = { vendorId: string; users: VendorLoginUser[] };
export type VendorPasswordResetInput = { operationId: string; expectedCredentialVersion: number };
export type VendorPasswordResetResult = {
  operationId: string;
  vendorId: string;
  targetUserId: string;
  credentialVersion: number;
  createdAt: string;
  temporaryPassword: string;
};
export type VendorPasswordResetOperation = Omit<VendorPasswordResetResult, 'temporaryPassword'> & {
  actorAdminUserId: string;
  eventType: 'PASSWORD_RESET';
  status: 'COMMITTED';
};

export type VendorProfileSnapshotImpact =
  | 'FUTURE_LEDGER_ROWS_ONLY'
  | 'FUTURE_SETTLEMENT_APPROVALS_ONLY'
  | 'FUTURE_COMMISSION_INVOICES_ONLY'
  | 'FUTURE_SHIPMENTS_ONLY'
  | 'FUTURE_RETURNS_ONLY'
  | 'FUTURE_SHIPMENTS_AND_RETURNS_ONLY'
  | 'EXISTING_SETTLEMENTS_UNCHANGED'
  | 'PROVIDER_REBIND_REQUIRED'
  | 'FUTURE_PAYOUT_RELEVANT'
  | 'DIAGNOSTIC_ONLY'
  | 'UNKNOWN';

export type VendorProfileAuditLog = {
  id: string;
  vendorId: string;
  section: string;
  fieldName: string;
  oldValue: unknown;
  newValue: unknown;
  changedByUserId: string | null;
  changedByEmail: string | null;
  changedAt: string;
  reason: string | null;
  snapshotImpact: VendorProfileSnapshotImpact;
  source: string;
};

export type LogoIsbasiLoginProbeResult = {
  ok: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'login_probe';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  missingEnv?: string[];
  missingSessionFields?: string[];
  httpStatus?: number;
  errorCode?: string;
  login?: {
    ok?: boolean;
    isError?: boolean;
    code?: string;
    message?: string;
    responseKeys: string[];
    accessTokenPresent: boolean;
    tenantIdPresent: boolean;
    userIdPresent: boolean;
    userEmailPresent: boolean;
    userNamePresent: boolean;
    tokenPreview?: string;
  };
  message?: string;
};

export type LogoIsbasiFirmSummary = {
  id: string | null;
  code: string | null;
  name: string | null;
  firmType: string | null;
  taxNumberMasked: string | null;
  eInvoiceResponsible: boolean | null;
  eArchiveResponsible: boolean | null;
};

export type LogoIsbasiFirmDetail = LogoIsbasiFirmSummary & {
  taxOffice: string | null;
  city: string | null;
  district: string | null;
  eDispatchResponsible: boolean | null;
};

export type LogoIsbasiFirmsDiscoveryResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'firms_discovery';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  count?: number;
  sampleFirms?: LogoIsbasiFirmSummary[];
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
};

export type LogoIsbasiFirmDetailProbeResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'firm_detail_discovery';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  firm?: LogoIsbasiFirmDetail;
  errorCode?: string;
  message?: string;
};

export type LogoIsbasiUpstreamRequestDiagnostic = {
  url: string | null;
  method: string | null;
  contentType: string | null;
  accept: string | null;
  queryParameters: string[];
};

export type LogoIsbasiUpstreamResponseDiagnostic = {
  status: number;
  contentType: string | null;
  bodySnippet: string | null;
};

export type LogoIsbasiInvoiceSummary = {
  id: string | null;
  invoiceNumber: string | null;
  date: string | null;
  amount: string | null;
  currency: string | null;
  scenario: string | null;
  status: string | null;
  invoiceType: string | null;
  customerName: string | null;
};

export type LogoIsbasiIncomingEinvoiceSummary = {
  invoiceId: string | null;
  uuId: string | null;
  type: string | null;
  typeDesc: string | null;
  issueDate: string | null;
  amount: string | null;
  currency: string | null;
  supplier: string | null;
  supplierTcknVknMasked: string | null;
  invoiceType: string | null;
  status: string | null;
  statusCode: string | null;
  eGovermentType: string | null;
  eGovermentTypeDesc: string | null;
};

export type LogoIsbasiProductServiceItem = {
  id: string | null;
  code: string | null;
  name: string | null;
  type: string | null;
  vat: string | null;
  unit: string | null;
};

export type LogoIsbasiInvoiceShape = {
  hasEGovernmentInvoice: boolean;
  eGovernmentInvoiceKeys: string[];
  hasEArchivePortalInvoice: boolean;
  eArchivePortalInvoiceKeys: string[];
  currency: string | null;
  invoiceType: string | null;
  scenario: string | null;
  lineItemShape: string[];
};

export type LogoIsbasiInvoiceListProbeResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'invoice_list_discovery';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  count?: number;
  sampleInvoices?: LogoIsbasiInvoiceSummary[];
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
  request?: LogoIsbasiUpstreamRequestDiagnostic;
  response?: LogoIsbasiUpstreamResponseDiagnostic;
};

export type LogoIsbasiIncomingEinvoiceListProbeResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'incoming_einvoice_discovery';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  count?: number;
  sampleInvoices?: LogoIsbasiIncomingEinvoiceSummary[];
  responseKeys?: string[];
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
  request?: LogoIsbasiUpstreamRequestDiagnostic;
  response?: LogoIsbasiUpstreamResponseDiagnostic;
};

export type LogoIsbasiProductServiceDiscoveryResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'product_service_discovery';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  count?: number;
  sampleItems?: LogoIsbasiProductServiceItem[];
  responseKeys?: string[];
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
  request?: LogoIsbasiUpstreamRequestDiagnostic;
  response?: LogoIsbasiUpstreamResponseDiagnostic;
};

export type LogoIsbasiInvoicePdfProbeResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'invoice_pdf_probe';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  contentType?: string | null;
  contentLength?: number | null;
  bodyKind?: 'base64' | 'pdf' | 'unknown';
  pdfDetected?: boolean;
  firstBytesPreview?: string | null;
  responseKeys?: string[];
  dataType?: string | null;
  dataLength?: number | null;
  jsonCode?: string | number | null;
  jsonIsError?: boolean | null;
  endpoint?: string | null;
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
  request?: LogoIsbasiUpstreamRequestDiagnostic;
};

export type LogoIsbasiInvoiceDetailProbeResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'invoice_detail_discovery';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  httpStatus?: number;
  invoice?: {
    invoiceId: string | null;
    currency: string | null;
    invoiceType: string | null;
    scenario: string | null;
    customer: Record<string, unknown>;
    lineItems: Array<Record<string, unknown>>;
    eGovernmentInvoice: unknown;
    eArchivePortalInvoice: unknown;
  };
  shape?: LogoIsbasiInvoiceShape;
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
  request?: LogoIsbasiUpstreamRequestDiagnostic;
  response?: LogoIsbasiUpstreamResponseDiagnostic;
};

export type LogoIsbasiFirmMatchResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'firm_match_probe';
  writesPerformed: false;
  externalApiCallAttempted: boolean;
  vendorId?: string;
  billingProfilePresent?: boolean;
  searchedBy?: {
    logoIsbasiCustomerCodePresent: boolean;
    taxNumberOrTcknPresent: boolean;
    legalCompanyNamePresent: boolean;
  };
  count?: number;
  matchStatus?: 'exact_match' | 'possible_matches' | 'none';
  matchMethod?: 'logoIsbasiCustomerCode' | 'taxNumberOrTckn' | 'legalCompanyName' | null;
  exactMatch?: LogoIsbasiFirmSummary | null;
  possibleMatches?: LogoIsbasiFirmSummary[];
  warnings?: string[];
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
};

export type LogoIsbasiFirmBindResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'firm_bind_probe';
  writesPerformed: boolean;
  externalApiCallAttempted: boolean;
  vendorId?: string;
  matchStatus?: 'exact_match' | 'possible_matches' | 'none';
  matchMethod?: 'logoIsbasiCustomerCode' | 'taxNumberOrTckn' | 'legalCompanyName' | null;
  logoIsbasiCustomerCode?: string | null;
  logoIsbasiCustomerId?: string | null;
  logoIsbasiEinvoiceEligible?: boolean | null;
  logoIsbasiLastCheckedAt?: string | null;
  previousBinding?: {
    logoIsbasiCustomerCode: string | null;
    logoIsbasiCustomerId: string | null;
  };
  newBinding?: {
    logoIsbasiCustomerCode: string | null;
    logoIsbasiCustomerId: string | null;
  };
  matchedFirm?: {
    name: string | null;
    code: string | null;
    taxNumberMasked: string | null;
  };
  exactMatch?: LogoIsbasiFirmSummary | null;
  possibleMatches?: LogoIsbasiFirmSummary[];
  warnings?: string[];
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
};

export type LogoIsbasiCommissionInvoicePreviewInput = {
  commissionAmount: string;
  vatRate: string;
  currency: string;
  description: string;
  invoiceDate?: string | null;
  sourceOrderIds?: string[];
  sourcePeriod?: string | null;
};

export type LogoIsbasiCommissionInvoicePreviewResult = {
  ok: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'commission_invoice_preview';
  writesPerformed: false;
  externalApiCallAttempted: false;
  payload?: Record<string, unknown>;
  warnings?: string[];
  message?: string;
};

export type LogoIsbasiTestInvoiceCreateResult = {
  ok: boolean;
  success?: boolean;
  provider: 'LOGO_ISBASI';
  mode: 'test_invoice_create';
  writesPerformed: boolean;
  externalApiCallAttempted: boolean;
  vendorId?: string;
  httpStatus?: number;
  upstreamStatus?: number;
  responseKeys?: string[];
  invoiceId?: string | null;
  uuid?: string | null;
  ettn?: string | null;
  requestPayload?: Record<string, unknown>;
  responseBody?: unknown;
  errorCode?: string;
  message?: string;
  missingEnv?: string[];
  missingFields?: string[];
  request?: LogoIsbasiUpstreamRequestDiagnostic;
  response?: LogoIsbasiUpstreamResponseDiagnostic;
};

export type PayoutCalculation = {
  grossAmount: string;
  commission: string;
  commissionVat: string;
  shippingDeduction: string;
  shippingVatAmount?: string;
  shippingDeductionSource?: 'none' | 'fixed' | 'external_provider';
  shippingCostProvider?: string | null;
  shippingCostSnapshot?: string | null;
  shippingCostStatus?: 'snapshot' | 'pending_provider_cost' | 'not_applicable';
  refundImpact: string;
  estimatedPayout: string;
  shippingApplied: boolean;
  shippingMode: 'disabled' | 'fixed' | 'external_provider';
  profileSource?: 'snapshot' | 'current' | 'default';
  commissionPercent?: string;
  commissionVatPercent?: string;
};

export type SplitFinanceSummary = {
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

export type FinanceTransactionReference = {
  type: 'localOrderId' | 'sourceShopifyOrderId' | 'refundRecordId' | 'sourceShopifyRefundId';
  id: string;
};

export type FinanceTransaction = {
  id: string;
  date: string;
  description: string;
  counterparty: string;
  category: 'Payout' | 'Refund' | 'Invoice' | 'Adjustment';
  amount: string;
  status: FinanceTransactionStatus;
  payoutStatus?: string;
  shopifyOrderNumber?: string;
  shopifyOrderId?: string;
  shopifyRefundId?: string;
  payoutCalculation?: PayoutCalculation | null;
  settlement?: {
    status: 'pending' | 'accruing' | 'payable' | 'partially_refunded' | 'held' | 'settled' | 'disputed' | 'cashless_completed';
    payoutReady: boolean;
    eligibleAt: string | null;
    accruedAt: string | null;
    payableAt: string | null;
    settledAt: string | null;
    holdReason: string | null;
    note: string;
    review?: {
      approvalId: string;
      approvalStatus: 'draft' | 'approved';
      commissionInvoiceId: string | null;
      commissionInvoiceStatus: string | null;
      invoiceNo: string | null;
      providerUuid: string | null;
    } | null;
  };
  payoutBatch?: {
    id: string;
    status: PayoutBatchStatus;
    netAmount: string;
    r1OffsetAmount?: string;
    r1ApprovedPayable?: string | null;
    createdAt: string;
    paidAt?: string | null;
    paymentReference?: string | null;
  } | null;
  settlementRefundAdjustments?: SettlementRefundAdjustmentReference[];
  splitFinanceSummary?: SplitFinanceSummary | null;
};

export type FinanceDashboard = {
  summary: FinanceSummary;
  profile?: VendorFinancialProfile;
  payoutBatchSummary?: PayoutBatchSummary;
  transactions: FinanceTransaction[];
};

export type FinanceDashboardSummary = {
  summary: Pick<FinanceSummary, 'grossSales' | 'refunds' | 'netRevenue' | 'payoutEstimate'>;
  latestCompletedPayment: LatestCompletedPayment | null;
};

export type ReturnFinanceRecord = Pick<FinanceTransaction, 'id' | 'category' | 'amount' | 'status' | 'date' | 'settlementRefundAdjustments'>;

export type ReturnFinanceRecordsResponse = {
  records: ReturnFinanceRecord[];
};

export type AutomationAlertType = 'Info' | 'Warning' | 'Critical';
export type AutomationAlertStatus = 'New' | 'In Progress' | 'Resolved';

export type AutomationAlert = {
  id: string;
  type: AutomationAlertType;
  message: string;
  status: AutomationAlertStatus;
  timestamp: string;
  source: string;
};

export type AutomationSuggestion = {
  title: string;
  description: string;
  actionLabel: string;
};

export type AutomationDashboard = {
  alerts: AutomationAlert[];
  suggestions: AutomationSuggestion[];
};

export type DashboardStat = {
  label: string;
  value: string;
};

export type DashboardPriorityItem = {
  label: string;
  value: string;
  tone: 'severity-normal' | 'severity-attention' | 'severity-warning' | 'severity-critical';
  description?: string;
};

export type DashboardOperationalSummary = {
  vendorId: string;
  orders: {
    total: number;
    awaitingShipment: number;
    blocked: number;
    pendingReassignment: number;
    vendorBlocked: number;
  };
  returns: {
    refundAttention: number;
  };
};

export type DashboardFinanceSnapshot = {
  grossSales: string;
  refunds: string;
  netRevenue: string;
  payoutEstimate: string;
  latestCompletedPayment?: LatestCompletedPayment | null;
};

export type DashboardDiagnosticsSummary = {
  failedWebhooks: number;
  stuckReceived: number;
  fulfillmentSyncFailures: number;
};

export type DashboardObservabilitySummary = {
  health: 'healthy' | 'warning' | 'degraded' | 'critical';
  retryPressureScore: number;
  deadLetterReady: number;
  failedWebhooks24h: number;
  successRate24h: number;
  reconciliationBacklog: number;
  staleStateCount: number;
  note: string;
};

export type OperationalSignalSeverity = 'info' | 'warning' | 'high' | 'critical';
export type OperationalSignalStatus = 'active' | 'acknowledged' | 'resolved' | 'ignored';
export type OperationalSignalSourceArea =
  | 'payout'
  | 'refund'
  | 'fulfillment'
  | 'diagnostics'
  | 'reconciliation'
  | 'shipping_cost'
  | 'settlement';

export type OperationalSignal = {
  id: string;
  type: string;
  severity: OperationalSignalSeverity;
  sourceArea: OperationalSignalSourceArea;
  vendorId: string | null;
  allocationId: string | null;
  financeLedgerEntryId: string | null;
  payoutBatchId: string | null;
  operationalJobId: string | null;
  title: string;
  description: string;
  suggestedAction: string | null;
  status: OperationalSignalStatus;
  ruleKey: string;
  triggeredAt: string;
  resolvedAt: string | null;
};

export type OperationalSignalsResponse = {
  summary: {
    total: number;
    critical: number;
    high: number;
    warning: number;
    info: number;
  };
  signals: OperationalSignal[];
};

export type DashboardOperationalSignal = Pick<
  OperationalSignal,
  | 'id'
  | 'status'
  | 'sourceArea'
  | 'ruleKey'
  | 'allocationId'
  | 'financeLedgerEntryId'
  | 'payoutBatchId'
  | 'operationalJobId'
  | 'title'
  | 'description'
>;

export type DashboardOperationalSignalsResponse = {
  signals: DashboardOperationalSignal[];
};

export type NotificationStatus = 'pending' | 'delivered' | 'read' | 'dismissed' | 'skipped' | 'failed';
export type NotificationRecipientRole = 'admin' | 'vendor';
export type NotificationChannel = 'in_app' | 'email_placeholder' | 'slack_placeholder';

export type NotificationIntent = {
  id: string;
  signalId: string | null;
  vendorId: string | null;
  recipientRole: NotificationRecipientRole;
  channel: NotificationChannel;
  status: NotificationStatus;
  title: string;
  message: string;
  severity: OperationalSignalSeverity;
  deliveredAt: string | null;
  readAt: string | null;
  metadata?: unknown;
  createdAt: string;
  updatedAt: string;
};

export type NotificationsResponse = {
  summary: {
    total: number;
    unread: number;
    critical: number;
    high: number;
    warning: number;
  };
  notifications: NotificationIntent[];
};

export type DashboardNotificationMetadata = Partial<Record<
  | 'signalSourceArea'
  | 'category'
  | 'linkedEntityType'
  | 'linkedEntityId'
  | 'orderId'
  | 'returnRequestId'
  | 'supportTicketId',
  string
>>;

export type DashboardNotificationIntent = Pick<
  NotificationIntent,
  | 'id'
  | 'signalId'
  | 'vendorId'
  | 'status'
  | 'title'
  | 'message'
  | 'severity'
  | 'deliveredAt'
  | 'createdAt'
  | 'updatedAt'
> & {
  metadata?: DashboardNotificationMetadata;
};

export type DashboardNotificationsResponse = {
  notifications: DashboardNotificationIntent[];
};

export type DashboardNotificationSummary = {
  unread: number;
  highPriority: number;
  latest: Array<{
    id: string;
    title: string;
    severity: OperationalSignalSeverity;
    status: NotificationStatus;
  }>;
};

export type DashboardOperationalCountMetadata = {
  label: string;
  source: string;
  rawCount: number | null;
  groupedCount: number | null;
};

export type DashboardNormalizedOperationalCounts = {
  openSupportIssueCount: number | null;
  groupedAutomationIssueCount: number | null;
  financeReviewItemCount: number | null;
  staleFulfillmentGroupCount: number | null;
  metadata: {
    openSupportIssueCount: DashboardOperationalCountMetadata;
    groupedAutomationIssueCount: DashboardOperationalCountMetadata;
    financeReviewItemCount: DashboardOperationalCountMetadata;
    staleFulfillmentGroupCount: DashboardOperationalCountMetadata;
  };
};

export type DashboardOverview = {
  vendorId: string;
  vendorName: string;
  title: string;
  description: string;
  loadPhase?: 'initial' | 'deferred';
  stats: DashboardStat[];
  recentActivity: string[];
  workspaceStatus: string;
  priorityWork: DashboardPriorityItem[];
  financeSnapshot?: DashboardFinanceSnapshot;
  diagnosticsSummary?: DashboardDiagnosticsSummary;
  observabilitySummary?: DashboardObservabilitySummary;
  notificationSummary?: DashboardNotificationSummary;
  normalizedOperationalCounts?: DashboardNormalizedOperationalCounts;
  partialDataWarnings?: string[];
};

export type OperationsQueueItemType =
  | 'pending_reassignment'
  | 'vendor_blocked'
  | 'awaiting_shipment'
  | 'refund_attention'
  | 'finance_review'
  | 'finance_integrity_alert'
  | 'customer_cancellation_exception'
  | 'operational_signal'
  | 'automation_action';
export type OperationsQueueTypeFilter =
  | 'vendor_blocked'
  | 'awaiting_shipment'
  | 'return_review'
  | 'finance_review'
  | 'finance_integrity_alert'
  | 'customer_cancellation_exception';
export type VendorBlockedQueueScope = 'active' | 'resolved';
export type OperationsQueueSeverity = 'low' | 'medium' | 'high' | 'critical';

export type OperationsQueueItem = {
  id: string;
  type: OperationsQueueItemType;
  severity: OperationsQueueSeverity;
  title: string;
  description: string;
  vendorId: VendorId;
  vendorName?: string;
  relatedOrderId?: string;
  relatedShopifyOrderId?: string;
  relatedShopifyOrderNumber?: string;
  status: string;
  createdAt: string;
  actionLabel?: string;
  actionTo?: string;
  reassignmentRequired?: boolean;
  splitChildAllocation?: boolean;
  financeIntegrityAlertId?: string;
  financeIntegrityCategory?: string;
  financeIntegrityReason?: string | null;
  financeLedgerEntryId?: string;
  financeReviewReason?: string | null;
  financeReviewAmount?: string | null;
  payoutStatus?: string | null;
  settlementStatus?: string | null;
  vendorAllocationId?: string | null;
  allocationEconomicTransferId?: string | null;
  customerCancellationRequestId?: string;
  customerCancellationItemId?: string;
  customerCancellationReason?: string;
  customerCancellationItemStatus?: string;
  customerCancellationExceptionReason?: string;
  requestedQuantity?: number;
  resolvedQuantity?: number | null;
  itemSku?: string | null;
  itemTitle?: string | null;
  requestedAt?: string;
  refundAttemptStatus?: string | null;
  operationalJobStatus?: string | null;
  shipmentHoldActive?: boolean;
  financeHoldActive?: boolean;
};

export type OperationsQueueSummary = {
  total: number;
  critical: number;
  warning: number;
  attention: number;
  normal: number;
  pendingReassignment: number;
  vendorBlocked: number;
  awaitingShipment: number;
  refundAttention: number;
  financeReview: number;
  financeIntegrityAlerts: number;
  customerCancellationExceptions?: number;
  operationalSignals: number;
  automationActions: number;
};

export type OperationsQueueDashboard = {
  summary: OperationsQueueSummary;
  items: OperationsQueueItem[];
};

export type OperationsAttentionSeverity = 'info' | 'warning' | 'critical';
export type OperationsAttentionType =
  | 'support'
  | 'shipment'
  | 'return'
  | 'finance'
  | 'vendor_blocked'
  | 'vendor_risk'
  | 'operational_signal'
  | 'automation';

export type OperationsAttentionItem = {
  id: string;
  type: OperationsAttentionType;
  severity: OperationsAttentionSeverity;
  vendorId: VendorId | string;
  vendorName: string;
  destinationVendorId?: string | null;
  objectType: string;
  objectReference: string;
  objectId: string | null;
  status: string;
  ageHours: number;
  title: string;
  description: string;
  recommendedAction: string;
  destinationPath: string | null;
  createdAt: string;
  reassignmentRequired?: boolean;
  sourceShopifyOrderId?: string | null;
  sourceShopifyOrderNumber?: string | null;
  cancellationReason?: string | null;
  splitChildAllocation?: boolean;
};

export type OperationsAttentionSection = {
  key: 'vendor_blocked' | 'support' | 'shipment' | 'return' | 'finance';
  title: string;
  count: number;
  critical: number;
  warning: number;
  items: OperationsAttentionItem[];
};

export type OperationsRecommendationType =
  | 'vendor_blocked_review'
  | 'support_escalation'
  | 'support_assignment'
  | 'shipment_tracking'
  | 'shipment_stale'
  | 'return_review'
  | 'return_refund'
  | 'finance_review'
  | 'invoice_retry'
  | 'vendor_risk'
  | 'automation_review';

export type OperationsRecommendation = {
  id: string;
  type: OperationsRecommendationType;
  severity: OperationsAttentionSeverity;
  title: string;
  description: string;
  recommendedAction: string;
  relatedObjectType: string;
  relatedObjectId: string | null;
  vendor: {
    id: VendorId | string;
    name: string;
  };
  createdFromSignal: string;
  deepLink: string | null;
  destinationVendorId?: string | null;
  vendorVisible: boolean;
  createdAt: string;
};

export type OperationsVendorRisk = {
  vendorId: VendorId | string;
  vendorName: string;
  riskLevel: OperationsAttentionSeverity;
  totalAttentionItems: number;
  criticalItems: number;
  warningItems: number;
  supportItems: number;
  shipmentItems: number;
  returnItems: number;
  financeItems: number;
  drivers: string[];
};

export type OperationsActivity = {
  id: string;
  type: OperationsAttentionType;
  severity: OperationsAttentionSeverity;
  vendorId: VendorId | string;
  vendorName: string;
  destinationVendorId?: string | null;
  title: string;
  description: string;
  occurredAt: string;
  destinationPath: string | null;
};

export type OperationsAttentionDashboard = {
  generatedAt: string;
  summary: {
    total: number;
    critical: number;
    warning: number;
    info: number;
    overdueSupport: number;
    shipmentIssues: number;
    returnBacklog: number;
    financeReview: number;
    vendorBlocked: number;
    vendorRisks: number;
  };
  queue: OperationsAttentionItem[];
  sections: OperationsAttentionSection[];
  recommendations: OperationsRecommendation[];
  vendorRisks: OperationsVendorRisk[];
  recentActivity: OperationsActivity[];
};

export type VendorIntegrationProviderAuditLog = {
  method: string;
  path: string;
  statusCode: number;
  requestId: string | null;
  createdAt: string;
};

export type VendorIntegrationProviderSummary = {
  clientId: string;
  providerName: string;
  providerCode: 'SOPYO' | null;
  vendorIdentifier: string;
  scopes: string[];
  enabled: boolean;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
  lastRequestAt: string | null;
  requestsLast24h: number;
  rateLimitedLast24h: number;
  authFailuresLast24h: number | null;
  recentAuditLogs: VendorIntegrationProviderAuditLog[];
};

export type VendorIntegrationProviderManagement = {
  generatedAt: string;
  providers: VendorIntegrationProviderSummary[];
};

export type VendorIntegrationProviderRevokeResult = {
  clientId: string;
  vendorIdentifier: string;
  providerName: string;
  enabled: boolean;
  revokedAt: string | null;
};

export type VendorIntegrationScope = 'orders:read' | 'status:write' | 'shipment:write' | 'invoice:write';

export type VendorIntegrationTokenCreateInput = {
  vendorIdentifier: string;
  providerName: string;
  providerCode: 'SOPYO';
  scopes: VendorIntegrationScope[];
};

export type VendorIntegrationTokenCreateResult = {
  clientId: string;
  vendorIdentifier: string;
  providerName: string;
  providerCode: 'SOPYO';
  scopes: string[];
  token: string;
  tokenWarning: string;
};

export type SopyoCredentialState = { configured: boolean };

// Shared pure DTOs: finance.types.ts contains no server/runtime imports.
// Type-only re-exports erase from the independent frontend bundle.
export type {
  FinancePositionDto as FinancePositionResponse,
  FinancePositionAmount,
  FinancePaymentPosition,
} from '../../../backend/src/modules/finance/finance.types';
export type FinancePositionScope =
  | {audience:'VENDOR';vendorId:string}
  | {audience:'ADMIN';vendorId:string|null};

export type {SettlementPaymentPreparation,SettlementOrderDetail,SettlementRegistry,SettlementOrderRow,SettlementQuantity} from '../../../backend/src/modules/finance/finance.types';

export type {FinancialSourceType,FinancialSourceRegistry,FinancialSourceHistoryDetail} from '../../../backend/src/modules/finance/finance.types';

export type {RegistryKind,RegistryQuery,NormalizedRegistryQuery,RegistryPage} from '../../../backend/src/modules/finance/finance.types';
import type {RegistryKind,RegistryQuery,NormalizedRegistryQuery,RegistryPage} from '../../../backend/src/modules/finance/finance.types';
/** Canonical client request identity. Server independently validates all values. */
export function registryRequest(kind:RegistryKind,input:RegistryQuery&{cursor?:string}={}){
 const query:NormalizedRegistryQuery={q:(input.q??'').trim().toLowerCase(),currency:input.currency??null,verification:input.verification??null,from:input.from??null,before:input.before??null,datePresence:(input.datePresence??'all') as NormalizedRegistryQuery['datePresence']};
 if(kind==='settlements')Object.assign(query,{status:input.status??null,contract:input.contract??null,dateField:input.dateField??'createdAt'});
 else Object.assign(query,{type:input.type??null,lifecycle:input.lifecycle??null,lifecycleMissing:input.lifecycleMissing===undefined?null:input.lifecycleMissing===true||input.lifecycleMissing==='true'});
 const cursor=input.cursor??null,params=new URLSearchParams();for(const [k,v]of Object.entries(query))if(v!==null&&v!=='')params.set(k,String(v));if(cursor)params.set('cursor',cursor);
 return {query,cursor,params};
}
export function assertRegistryPage(page:RegistryPage,coverage:{limit:number;returned:number;hasMore:boolean;complete:boolean},rows:number,expected:ReturnType<typeof registryRequest>){
 const stable=(q:unknown)=>JSON.stringify(Object.entries(q as object).sort(([a],[b])=>a<b?-1:a>b?1:0));
 if(!page||page.requestCursor!==expected.cursor||stable(page.query)!==stable(expected.query)||!Number.isSafeInteger(page.totalRecords)||!Number.isSafeInteger(page.matchingCount)||page.totalRecords<0||page.matchingCount<0||page.matchingCount>page.totalRecords||coverage.limit!==50||coverage.returned!==rows||rows>50||rows>page.matchingCount||typeof page.nextCursor!=='string'&&page.nextCursor!==null||coverage.hasMore!==Boolean(page.nextCursor)||page.nextCursor!==null&&page.nextCursor===expected.cursor||coverage.complete!==(!expected.cursor&&rows===page.totalRecords))throw new Error('Registry page/query identity mismatch.');
}

export type {FinanceHistoryPage,DebtEventHistoryPage,DebtOffsetHistoryPage} from '../../../backend/src/modules/finance/finance.types';
export type HistoryReadQuery=Record<string,string>;
export type PaymentHistoryPage=Omit<import('../../../backend/src/modules/finance/finance.types').PaymentQueueHistory,'ready'|'items'>&{items:PayoutBatch[];ready:FinanceDashboard|null};
export type RefundHistoryPage=RefundAdjustmentsPageContract;
type RefundAdjustmentsPageContract={scope:{vendorId:string;audience:'ADMIN'};asOf:string;page:import('../../../backend/src/modules/finance/finance.types').FinanceHistoryPage;count:number;statuses:Record<string,number>;workflowCounts:Record<string,number>;records:import('../../features/finance/refundAdjustmentsApi').RefundAdjustmentRecord[]};
export function assertHistoryResponse(data:{scope:{vendorId:string;audience:string};page:import('../../../backend/src/modules/finance/finance.types').FinanceHistoryPage},vendorId:string,audience:string,query:HistoryReadQuery,rows:number){
 const stable=(q:object)=>JSON.stringify(Object.entries(q).sort(([a],[b])=>a<b?-1:a>b?1:0));const {cursor,pagination,view,vendorId:ignored,...filters}=query;
 if(!data||data.scope.vendorId!==vendorId||data.scope.audience!==audience||!data.page||data.page.requestCursor!==(cursor??null)||stable(data.page.query)!==stable(filters)||!Number.isSafeInteger(data.page.totalRecords)||!Number.isSafeInteger(data.page.matchingCount)||data.page.totalRecords<0||data.page.matchingCount<rows||data.page.matchingCount>data.page.totalRecords||rows>50||typeof data.page.nextCursor!=='string'&&data.page.nextCursor!==null||data.page.nextCursor!==null&&data.page.nextCursor===cursor)throw Error('History page scope/query identity mismatch.');
}

export type {PaymentHistoryRow,PaymentHistoryRegistry,PaymentEvidence} from '../../../backend/src/modules/finance/finance.types';
