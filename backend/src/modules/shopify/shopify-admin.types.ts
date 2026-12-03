export type SellerInfoMap = Record<string, string>;

export type RecentShopifyOrderIdentity = {
  orderGid: string;
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string;
  shopifyCreatedAt: string;
};

export type FetchRecentShopifyOrdersPageResult = {
  orders: RecentShopifyOrderIdentity[];
  nodesCount: number;
  malformedNodes: number;
  hasNextPage: boolean;
  endCursor: string | null;
};

export type FetchOrderSellerInfoResult = {
  sellerInfo: SellerInfoMap | null;
  source: 'mock' | 'shopify_admin';
  orderGid?: string | null;
  createdAtUtc?: string | null;
};

export type ShopifyOrderLineItemImage = {
  lineItemGid: string;
  sourceLineItemId: string;
  sku: string | null;
  imageUrl: string | null;
  imageSource: 'line_item' | 'variant' | 'product_featured_media' | null;
  altText: string | null;
};

export type FetchOrderLineItemImagesResult = {
  orderGid: string;
  sourceShopifyOrderId: string;
  lineItems: ShopifyOrderLineItemImage[];
  source: 'mock' | 'shopify_admin';
};

export type ShopifyMoneySnapshot = {
  amount: string | null;
  currencyCode: string | null;
};

export type ShopifyRefundRestockType = 'CANCEL' | 'NO_RESTOCK';

export type PreviewSuggestedRefundLineItemInput = {
  sourceLineItemId: string;
  quantity: number;
  restockType: ShopifyRefundRestockType;
};

export type PreviewSuggestedRefundInput = {
  shopifyOrderId: string;
  refundLineItems: PreviewSuggestedRefundLineItemInput[];
  refundShipping: boolean;
  shippingAmount?: string | null;
};

export type ShopifySuggestedRefundTransactionPreview = {
  gateway: string | null;
  formattedGateway: string | null;
  amount: string | null;
  currencyCode: string | null;
  parentTransactionId: string | null;
};

export type ShopifySuggestedRefundLineItemPreview = {
  lineItemId: string;
  quantity: number;
  restockType: ShopifyRefundRestockType | null;
  subtotalAmount: string | null;
  totalTaxAmount: string | null;
  currencyCode: string | null;
};

export type ShopifySuggestedRefundPreview = {
  totalRefundAmount: string | null;
  currencyCode: string | null;
  subtotalAmount: string | null;
  totalTaxAmount: string | null;
  shippingAmount: string | null;
  shippingMaximumRefundableAmount: string | null;
  shippingCurrencyCode: string | null;
  maximumRefundableAmount: string | null;
  suggestedTransactions: ShopifySuggestedRefundTransactionPreview[];
  refundLineItems: ShopifySuggestedRefundLineItemPreview[];
};

export type PreviewSuggestedRefundResult = {
  orderGid: string;
  sourceShopifyOrderId: string;
  refundLineItemsPreview: Array<{
    lineItemId: string;
    quantity: number;
    restockType: ShopifyRefundRestockType;
  }>;
  suggestedRefund: ShopifySuggestedRefundPreview | null;
  graphqlErrors: string[];
  source: 'shopify_admin';
};

export type CreateShopifyRefundInput = {
  orderId: string;
  refundLineItems: Array<{
    lineItemId: string;
    quantity: number;
    restockType: ShopifyRefundRestockType;
    locationId?: string | null;
  }>;
  transactions: Array<{
    parentTransactionId: string;
    amount: string;
    gateway: string;
  }>;
  shipping?: {
    amount: string;
  } | null;
  note?: string | null;
  notify: boolean;
  idempotencyKey: string;
};

export type CreateShopifyRefundResult = {
  refundId: string | null;
  userErrors: ShopifyUserError[];
  rawResponse?: unknown;
};

export type ShopifyTaxLineSnapshot = {
  title: string | null;
  rate: number | null;
  ratePercentage: number | null;
  price: ShopifyMoneySnapshot;
};

export type ShopifyOrderLineItemTaxSnapshot = {
  lineItemGid: string;
  sourceLineItemId: string;
  sku: string | null;
  quantity: number;
  originalUnitPrice: ShopifyMoneySnapshot;
  discountedTotal: ShopifyMoneySnapshot;
  taxLines: ShopifyTaxLineSnapshot[];
};

export type FetchOrderTaxSnapshotResult = {
  orderGid: string;
  sourceShopifyOrderId: string;
  taxesIncluded: boolean | null;
  orderTaxAmount: ShopifyMoneySnapshot;
  currentTaxLines: ShopifyTaxLineSnapshot[];
  lineItems: ShopifyOrderLineItemTaxSnapshot[];
  source: 'mock' | 'shopify_admin';
};

export type CanonicalShopifyOrderLineItemSnapshot = {
  lineItemGid: string;
  sourceLineItemId: string;
  shopifyProductId: string | null;
  sourceVariantId: string | null;
  sku: string | null;
  title: string | null;
  imageUrl: string | null;
  quantity: number;
  currentQuantity: number | null;
  refundableQuantity: number | null;
  unitPrice: string | null;
  unitPriceVatIncluded: string | null;
  lineTotalVatIncluded: string | null;
  lineTaxAmount: string | null;
  vatRate: string | null;
};

export type CanonicalShopifyOrderSnapshot = {
  orderGid: string;
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string;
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
  totalPrice: string | null;
  orderNote: string | null;
  orderTags: string[];
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  billingFullName: string | null;
  billingCompany: string | null;
  billingPhone: string | null;
  billingCity: string | null;
  billingDistrict: string | null;
  billingAddress1: string | null;
  billingAddress2: string | null;
  billingPostcode: string | null;
  shippingCountry: string | null;
  shippingPostcode: string | null;
  shippingCity: string | null;
  shippingDistrict: string | null;
  shippingAddress: string | null;
  sellerInfo: SellerInfoMap | null;
  lineItems: CanonicalShopifyOrderLineItemSnapshot[];
  fulfillmentOrders: Array<{
    id: string;
    status: string | null;
    requestStatus: string | null;
    lineItems: Array<{
      id: string;
      lineItemId: string | null;
      remainingQuantity: number | null;
      totalQuantity: number | null;
    }>;
  }>;
  source: 'mock' | 'shopify_admin';
};

export type FetchCanonicalShopifyOrderSnapshotResult = CanonicalShopifyOrderSnapshot | null;

export type CustomerCancellationCanonicalOrderSnapshot = {
  orderGid: string;
  sourceShopifyOrderId: string;
  sourceShopifyOrderNumber: string;
  customerGid: string | null;
  cancelledAt: string | null;
  lineItems: Array<{
    lineItemGid: string;
    sourceLineItemId: string;
    title: string | null;
    variantTitle: string | null;
    imageUrl: string | null;
    quantity: number;
    currentQuantity: number | null;
    refundableQuantity: number | null;
  }>;
  fulfillmentOrders: CanonicalShopifyOrderSnapshot['fulfillmentOrders'];
  source: 'mock' | 'shopify_admin';
};

export type FetchCustomerCancellationCanonicalOrderSnapshotResult =
  CustomerCancellationCanonicalOrderSnapshot | null;

export type CanonicalShopifyRefundLineItemSnapshot = {
  refundLineItemGid: string;
  sourceRefundLineItemId: string;
  lineItemGid: string | null;
  sourceLineItemId: string | null;
  sku: string | null;
  title: string | null;
  name: string | null;
  variantTitle: string | null;
  observedQuantity: number | null;
  quantity: number;
  observedSubtotalAmount: string | null;
  subtotalAmount: string | null;
  currencyCode: string | null;
};

export type CanonicalShopifyRefundTransactionSnapshot = {
  transactionGid: string;
  kind: string | null;
  status: string | null;
  amount: string | null;
  currencyCode: string | null;
  parentTransactionGid: string | null;
  createdAt: string | null;
  processedAt: string | null;
};

export type CanonicalShopifyRefundSnapshot = {
  refundGid: string;
  sourceShopifyRefundId: string;
  createdAt: string | null;
  updatedAt: string | null;
  note: string | null;
  observedTotalRefundedAmount: string | null;
  totalRefundedAmount: string | null;
  totalRefundedCurrencyCode: string | null;
  transactionPaginationComplete: boolean;
  lineItemPaginationComplete: boolean;
  transactions: CanonicalShopifyRefundTransactionSnapshot[];
  refundLineItems: CanonicalShopifyRefundLineItemSnapshot[];
};

export type FetchCanonicalShopifyRefundsForOrderResult = {
  orderGid: string;
  sourceShopifyOrderId: string;
  displayFinancialStatus?: string | null;
  orderTotalReceivedAmount?: string | null;
  orderTotalReceivedCurrencyCode?: string | null;
  orderTotalRefundedAmount: string | null;
  orderTotalRefundedCurrencyCode: string | null;
  orderNetPaymentAmount?: string | null;
  orderNetPaymentCurrencyCode?: string | null;
  orderTotalOutstandingAmount?: string | null;
  orderTotalOutstandingCurrencyCode?: string | null;
  orderTotalRefundedShippingAmount?: string | null;
  orderTotalRefundedShippingCurrencyCode?: string | null;
  refundsListComplete: boolean;
  refunds: CanonicalShopifyRefundSnapshot[];
  source: 'mock' | 'shopify_admin';
} | null;

export type CanonicalShopifyReturnLineItemSnapshot = {
  returnLineItemGid: string;
  fulfillmentLineItemGid: string | null;
  lineItemGid: string | null;
  sourceLineItemId: string | null;
  sku: string | null;
  returnReason: string | null;
  returnReasonNote: string | null;
  customerNote: string | null;
};

export type CanonicalShopifyReturnSnapshot = {
  returnGid: string;
  sourceShopifyReturnId: string;
  status: string;
  createdAt: string | null;
  requestApprovedAt: string | null;
  closedAt?: string | null;
  closureObservation?: import('../returns/return-closure-evidence.js').ReturnClosureObservation;
  returnLineItems: CanonicalShopifyReturnLineItemSnapshot[];
};

export type FetchCanonicalShopifyReturnsForOrderResult = {
  orderGid: string;
  sourceShopifyOrderId: string;
  returns: CanonicalShopifyReturnSnapshot[];
  source: 'mock' | 'shopify_admin';
} | null;

export type ShopifyReturnLineItem = {
  returnLineItemGid: string;
  requestedQuantity?: number | null;
  fulfillmentLineItemGid: string | null;
  lineItemGid: string | null;
  sku: string | null;
  returnReason: string | null;
  returnReasonNote: string | null;
  customerNote: string | null;
};

export type ShopifyReturnTrackingInfo = {
  carrierName: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
};

export type ShopifyReverseDeliveryLineItem = {
  id: string;
  quantity: number;
  lineItemGid: string | null;
  sku: string | null;
};

export type ShopifyReverseDeliveryInfo = {
  id: string;
  labelPublicFileUrl: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  carrierName: string | null;
};

export type ShopifyReverseFulfillmentOrderInfo = {
  id: string;
  status: string | null;
  lineItems: ShopifyReverseDeliveryLineItem[];
  reverseDeliveries: ShopifyReverseDeliveryInfo[];
};

export type FetchShopifyReturnReverseDeliveryInputsResult = {
  returnGid: string;
  reverseFulfillmentOrders: ShopifyReverseFulfillmentOrderInfo[];
  source: 'mock' | 'shopify_admin';
};

export type FetchShopifyReturnDetailsResult = {
  status?: string;
  closedAt?: string | null;
  closureObservation?: import('../returns/return-closure-evidence.js').ReturnClosureObservation;
  returnGid: string;
  orderGid: string;
  lineItems: ShopifyReturnLineItem[];
  lineItemsComplete?: boolean;
  returnTracking: ShopifyReturnTrackingInfo | null;
  source: 'mock' | 'shopify_admin';
};

export type ShopifyReturnCancellationState = {
  returnGid: string;
  status: string;
  requestApprovedAt: string | null;
  closedAt: string | null;
  refundIds: string[];
  transactionIds: string[];
  reverseFulfillmentOrders: ShopifyReverseFulfillmentOrderInfo[];
  source: 'shopify_admin';
};

export type ShopifyUserError = {
  field: string[];
  message: string;
};

export type ShopifyOrderCancelUserError = ShopifyUserError & {
  code: string | null;
};

export type CancelShopifyOrderInput = {
  orderId: string;
  notifyCustomer: boolean;
  staffNote?: string | null;
};

export type CancelShopifyOrderResult = {
  orderId: string;
  jobId: string | null;
  jobDone: boolean | null;
  orderCancelUserErrors: ShopifyOrderCancelUserError[];
  userErrors: ShopifyUserError[];
  rawResponse?: unknown;
};

export type ShopifyJobStatusResult = {
  jobId: string;
  done: boolean;
  source: 'shopify_admin';
};

export type CancelShopifyReturnResult = {
  returnGid: string | null;
  status: string | null;
  userErrors: ShopifyUserError[];
  source: 'shopify_admin';
};

export type ProbeShopifyReturnLabelUploadInput = {
  returnGid: string;
  trackingNumber: string;
  trackingUrl?: string | null;
  labelUrl?: string | null;
  carrierName?: string | null;
};

export type ProbeShopifyReturnLabelUploadResult = {
  mutationUsed: 'reverseDeliveryCreateWithShipping' | 'reverseDeliveryShippingUpdate';
  reverseFulfillmentOrderIdPresent: boolean;
  reverseLineItemIdsPresent: boolean;
  reverseDeliveryId: string | null;
  trackingAccepted: boolean;
  labelAccepted: boolean;
  returnedCarrierName: string | null;
  userErrors: ShopifyUserError[];
  source: 'mock' | 'shopify_admin';
};

export type SyncShopifyReturnShippingInput = {
  returnGid: string;
  sourceLineItemId: string;
  trackingNumber: string;
  trackingUrl?: string | null;
  labelUrl?: string | null;
  notifyCustomer: boolean;
};

export type SyncShopifyReturnShippingResult = {
  mutationUsed: 'reverseDeliveryCreateWithShipping' | 'reverseDeliveryShippingUpdate';
  reverseFulfillmentOrderId: string | null;
  reverseDeliveryId: string | null;
  trackingAccepted: boolean;
  labelAccepted: boolean;
  returnedCarrierName: string | null;
  userErrors: ShopifyUserError[];
  labelInputSent: boolean;
  labelUploadAttempted: boolean;
  labelUploadSucceeded: boolean;
  labelUploadSkippedReason: string | null;
  labelUploadSource: 'public_url' | 'staged_upload' | 'missing' | 'unsupported';
  source: 'mock' | 'shopify_admin';
};

export type ShopifyGraphqlResponse<T> = {
  data?: T;
  errors?: Array<{
    message: string;
  }>;
};

export type ShopifyFulfillmentOrderLineItem = {
  id: string;
  lineItemId: string;
  quantity: number;
};

export type ShopifyFulfillmentOrder = {
  id: string;
  status: string;
  lineItems: ShopifyFulfillmentOrderLineItem[];
};

export type ShopifyFulfillmentOrdersResponse = {
  fulfillmentOrders: ShopifyFulfillmentOrder[];
  source: 'mock' | 'shopify_admin';
};

export type ShopifyFulfillmentOrderCancellationLineItem = {
  id: string;
  lineItemId: string;
  remainingQuantity: number | null;
  totalQuantity: number | null;
};

export type ShopifyFulfillmentOrderForCancellationClassification = {
  id: string;
  status: string | null;
  requestStatus: string | null;
  supportedActions: string[] | null;
  assignedLocationId: string | null;
  lineItems: ShopifyFulfillmentOrderCancellationLineItem[];
};

export type ShopifyFulfillmentOrderCancellationClassificationResponse = {
  fulfillmentOrders: ShopifyFulfillmentOrderForCancellationClassification[];
  source: 'mock' | 'shopify_admin';
};

export type ShopifySopyoFulfillmentPlanRead = {
  orderGid: string;
  fulfillmentOrders: Array<ShopifyFulfillmentOrderForCancellationClassification & {
    existingFulfillmentIds: string[];
  }>;
  source: 'shopify_admin';
};

/** Canonical Shopify identity used only for Sopyo fulfillment confirmation. */
export type ShopifySopyoFulfillmentEvidence = {
  id: string;
  orderGid: string;
  locationGid: string;
  fulfillmentOrderGids: string[];
  lines: Array<{ shopifyOrderLineItemGid: string; quantity: number }>;
  tracking: Array<{ company: string | null; number: string | null }>;
  status: string;
};

export type ShopifySopyoFulfillmentCreateInput = {
  orderGid: string;
  lineItemsByFulfillmentOrder: Array<{
    fulfillmentOrderId: string;
    fulfillmentOrderLineItems: Array<{ id: string; quantity: number }>;
  }>;
  company: string;
  trackingNumber: string;
};

export type ShopifySopyoFulfillmentCreateResult =
  | { outcome: 'success'; fulfillment: ShopifySopyoFulfillmentEvidence }
  | { outcome: 'rejected' }
  | { outcome: 'unknown' };

export type CancelFulfillmentOrderResult = {
  fulfillmentOrderId: string | null;
  fulfillmentOrderStatus: string | null;
  replacementFulfillmentOrderId: string | null;
  replacementFulfillmentOrderStatus: string | null;
  userErrors: ShopifyUserError[];
};

export type CancelFulfillmentResult = {
  fulfillmentId: string;
  fulfillmentStatus: string;
  shopifyOrderId: string;
  outcome: 'cancelled' | 'already_cancelled' | 'rejected' | 'ambiguous';
  confirmed: boolean;
  mutationAttempted: boolean;
  reason:
    | 'canonical_cancelled'
    | 'canonical_not_cancelled'
    | 'already_cancelled'
    | 'shopify_user_errors'
    | 'mutation_result_unconfirmed'
    | 'mutation_request_failed';
  userErrors: ShopifyUserError[];
  source: 'shopify_admin';
};

export type CreateFulfillmentTrackingInput = {
  allocationId: string;
  shopifyOrderId: string;
  trackingNumber: string;
  carrier: string;
  trackingUrl?: string | null;
  notifyCustomer: boolean;
  lineItemsByFulfillmentOrder: Array<{
    fulfillmentOrderId: string;
    fulfillmentOrderLineItems: Array<{
      id: string;
      quantity: number;
    }>;
  }>;
};

export type CreateFulfillmentTrackingResult = {
  fulfillmentId: string;
  status: 'submitted' | 'mock_submitted';
  source: 'mock' | 'shopify_admin';
  fulfillmentCreated: boolean;
  skippedReason: string | null;
  fulfillmentOrderIdPresent: boolean;
  fulfillmentIdPresent: boolean;
};

export type ShopifyOrderFulfillmentLineItem = {
  lineItemGid: string;
  sourceLineItemId: string;
  sku: string | null;
  quantity: number;
};

export type ShopifyOrderFulfillment = {
  id: string;
  sourceFulfillmentId: string;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
  events: Array<{
    status: string | null;
    happenedAt: string | null;
  }>;
  trackingInfo: Array<{
    company: string | null;
    number: string | null;
    url: string | null;
  }>;
  lineItems: ShopifyOrderFulfillmentLineItem[];
};

export type ShopifyOrderFulfillmentState = {
  orderGid: string;
  sourceShopifyOrderId: string;
  orderName: string | null;
  displayFulfillmentStatus: string | null;
  fulfillments: ShopifyOrderFulfillment[];
  fulfillmentOrders: ShopifyFulfillmentOrder[];
  source: 'mock' | 'shopify_admin';
};
