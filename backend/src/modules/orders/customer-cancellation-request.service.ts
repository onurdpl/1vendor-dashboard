import { coordinateAllocationFinancialVendors } from '../finance/financial-vendor-coordination.service.js';
import { CustomerCancellationStatus, OperationalJobStatus, OperationalJobType, Prisma } from '@prisma/client';
import { prisma } from '../../db/prisma.js';
import { acquireShopifyOrderTransactionLock } from '../shopify/orders-create-ownership.service.js';
import { FINANCE_INTEGRITY_ALERT_BLOCKING_STATUSES } from '../finance/finance-integrity-alert.service.js';
import { OUTBOUND_SHOPIFY_REFUND_ATTEMPT_STATUSES } from './outbound-shopify-refund-attempt.service.js';
import {
  ACTIVE_CUSTOMER_CANCELLATION_HOLD_ITEM_STATUSES,
  ACTIVE_CUSTOMER_CANCELLATION_REQUEST_STATUSES,
  CUSTOMER_CANCELLATION_PENDING_ITEM_STATUS,
} from './customer-cancellation-hold.service.js';

const requestWithItems = Prisma.validator<Prisma.CustomerCancellationRequestDefaultArgs>()({
  include: {
    items: true,
  },
});

export type CustomerCancellationRequestWithItems = Prisma.CustomerCancellationRequestGetPayload<
  typeof requestWithItems
>;

export type VerifiedCustomerCancellationRequestItemInput = {
  shopifyOrderLineItemId: string;
  vendorAllocationId: string;
  requestedQuantity: number;
};

export type CreateVerifiedCustomerCancellationRequestInput = {
  shopifyOrderId: string;
  shopDomain: string;
  shopifyCustomerId: string;
  reasonCode: string;
  customerNote?: string | null;
  idempotencyKey: string;
  items: VerifiedCustomerCancellationRequestItemInput[];
};

export type CreateCustomerCancellationRequestResult = {
  request: CustomerCancellationRequestWithItems;
  idempotent: boolean;
};

export class CustomerCancellationRequestValidationError extends Error {}
export class CustomerCancellationRequestConflictError extends Error {}

const CUSTOMER_CANCELLATION_SAFE_SETTLEMENT_STATUSES = new Set(['PENDING', 'ACCRUING']);

export function isCustomerCancellationSettlementStatusSafe(status: string) {
  return CUSTOMER_CANCELLATION_SAFE_SETTLEMENT_STATUSES.has(status);
}

export type ApproveCustomerCancellationItemForRefundInput = {
  requestId: string;
  itemId: string;
  reviewedByUserId: string;
  reviewReason: string;
};

function normalizeRequiredText(value: string, field: string) {
  const normalized = value.trim();
  if (!normalized) {
    throw new CustomerCancellationRequestValidationError(`${field} is required.`);
  }
  return normalized;
}

function normalizeOptionalText(value: string | null | undefined) {
  const normalized = value?.trim();
  return normalized || null;
}

function aggregateCustomerCancellationRequestStatus(statuses: CustomerCancellationStatus[]) {
  if (statuses.length === 0) {
    throw new CustomerCancellationRequestValidationError('Customer cancellation request has no items.');
  }
  const uniqueStatuses = new Set(statuses);
  return uniqueStatuses.size === 1
    ? statuses[0] ?? CustomerCancellationStatus.CONFLICTED
    : CustomerCancellationStatus.PARTIALLY_RESOLVED;
}

function normalizeInput(input: CreateVerifiedCustomerCancellationRequestInput) {
  if (!Array.isArray(input.items) || input.items.length === 0) {
    throw new CustomerCancellationRequestValidationError('At least one cancellation request item is required.');
  }

  const itemKeys = new Set<string>();
  const items = input.items.map((item) => {
    const shopifyOrderLineItemId = normalizeRequiredText(
      item.shopifyOrderLineItemId,
      'shopifyOrderLineItemId',
    );
    const vendorAllocationId = normalizeRequiredText(item.vendorAllocationId, 'vendorAllocationId');
    if (!Number.isSafeInteger(item.requestedQuantity) || item.requestedQuantity <= 0) {
      throw new CustomerCancellationRequestValidationError('requestedQuantity must be a positive integer.');
    }

    const itemKey = `${shopifyOrderLineItemId}:${vendorAllocationId}`;
    if (itemKeys.has(itemKey)) {
      throw new CustomerCancellationRequestValidationError(
        'Cancellation request items must be unique by Shopify line item and allocation.',
      );
    }
    itemKeys.add(itemKey);

    return {
      shopifyOrderLineItemId,
      vendorAllocationId,
      requestedQuantity: item.requestedQuantity,
    };
  });

  return {
    shopifyOrderId: normalizeRequiredText(input.shopifyOrderId, 'shopifyOrderId'),
    shopDomain: normalizeRequiredText(input.shopDomain, 'shopDomain').toLowerCase(),
    shopifyCustomerId: normalizeRequiredText(input.shopifyCustomerId, 'shopifyCustomerId'),
    reasonCode: normalizeRequiredText(input.reasonCode, 'reasonCode'),
    customerNote: normalizeOptionalText(input.customerNote),
    idempotencyKey: normalizeRequiredText(input.idempotencyKey, 'idempotencyKey'),
    items,
  };
}

function isUniqueConstraintError(error: unknown) {
  return (
    (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') ||
    (error !== null && typeof error === 'object' && Reflect.get(error, 'code') === 'P2002')
  );
}

function hasClaimedProviderCall(snapshot: Prisma.JsonValue | null) {
  return Boolean(
    snapshot &&
      typeof snapshot === 'object' &&
      !Array.isArray(snapshot) &&
      typeof snapshot.providerCallClaimedAt === 'string',
  );
}

function classifyExistingShipmentAuthority(allocation: {
  id: string;
  trackingNumber: string | null;
  carrier: string | null;
  vendorIntegrationTrackingUrl: string | null;
  vendorIntegrationShippedAt: Date | null;
  fulfillment: {
    shopifyFulfillmentId: string | null;
    trackingNumber: string | null;
    fulfilledAt: Date | null;
    shipmentCreatedAt: Date | null;
    syncStatus: string | null;
  } | null;
  shipmentExecutions: Array<{
    shipmentStatus: string;
    providerShipmentId: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
    labelUrl: string | null;
    responseSnapshot: Prisma.JsonValue | null;
  }>;
  vendorIntegrationShipmentEvents: Array<{ id: string }>;
}) {
  const hasExistingShipmentTruth = Boolean(
    allocation.trackingNumber ||
      allocation.carrier ||
      allocation.vendorIntegrationTrackingUrl ||
      allocation.vendorIntegrationShippedAt ||
      allocation.vendorIntegrationShipmentEvents.length > 0 ||
      allocation.fulfillment?.shopifyFulfillmentId ||
      allocation.fulfillment?.trackingNumber ||
      allocation.fulfillment?.fulfilledAt ||
      allocation.fulfillment?.shipmentCreatedAt ||
      allocation.shipmentExecutions.some((execution) =>
        Boolean(
          execution.providerShipmentId ||
            execution.trackingNumber ||
            execution.trackingUrl ||
            execution.labelUrl ||
            ['CREATED', 'IN_TRANSIT', 'DELIVERED', 'RETURNED'].includes(execution.shipmentStatus),
        ),
      ),
  );
  if (hasExistingShipmentTruth) {
    return CustomerCancellationStatus.TOO_LATE;
  }

  const hasCommittedShipmentIntent = Boolean(
    allocation.fulfillment?.syncStatus === 'fulfillment_submission_pending' ||
      allocation.fulfillment?.syncStatus === 'fulfillment_sync_failed' ||
      allocation.shipmentExecutions.some((execution) => hasClaimedProviderCall(execution.responseSnapshot)),
  );

  return hasCommittedShipmentIntent
    ? CustomerCancellationStatus.CONFLICTED
    : CustomerCancellationStatus.PENDING;
}

function idempotencyWhere(input: {
  shopDomain: string;
  shopifyCustomerId: string;
  idempotencyKey: string;
}) {
  return {
    shopDomain_shopifyCustomerId_idempotencyKey: {
      shopDomain: input.shopDomain,
      shopifyCustomerId: input.shopifyCustomerId,
      idempotencyKey: input.idempotencyKey,
    },
  };
}

async function ensureCustomerCancellationRefundJobs(
  tx: Prisma.TransactionClient,
  request: CustomerCancellationRequestWithItems,
  sourceShopifyOrderId: string,
) {
  for (const item of request.items) {
    if (item.status !== CustomerCancellationStatus.PENDING) continue;
    await tx.operationalJob.upsert({
      where: { customerCancellationRequestItemId: item.id },
      create: {
        jobType: OperationalJobType.REFUND_SYNC,
        status: OperationalJobStatus.PENDING,
        priority: 20,
        payloadRef: item.id,
        payload: { authority: 'CUSTOMER_CANCELLATION_REQUEST_ITEM', requestId: request.id },
        sourceShopifyOrderId,
        vendorAllocationId: item.vendorAllocationId,
        customerCancellationRequestItemId: item.id,
        maxRetries: 8,
      },
      update: {},
    });
  }
}

async function findIdempotentRequest(
  db: Pick<Prisma.TransactionClient, 'customerCancellationRequest'>,
  input: { shopDomain: string; shopifyCustomerId: string; idempotencyKey: string },
) {
  return db.customerCancellationRequest.findUnique({
    where: idempotencyWhere(input),
    ...requestWithItems,
  });
}
async function createPendingCustomerCancellationRequestInTransaction(
  tx: Prisma.TransactionClient,
  input: ReturnType<typeof normalizeInput>,
): Promise<CreateCustomerCancellationRequestResult> {
  const order = await tx.shopifyOrder.findUnique({
    where: {
      id: input.shopifyOrderId,
    },
    select: {
      id: true,
      sourceShopifyOrderId: true,
      lineItems: {
        select: {
          id: true,
          quantity: true,
          allocationLineItems: {
            select: { vendorAllocationId: true, quantity: true },
          },
        },
      },
    },
  });
  if (!order) {
    throw new CustomerCancellationRequestValidationError('Shopify order was not found.');
  }

  await acquireShopifyOrderTransactionLock(tx, order.sourceShopifyOrderId);

  const existingRequest = await findIdempotentRequest(tx, input);
  if (existingRequest) {
    await ensureCustomerCancellationRefundJobs(tx, existingRequest, order.sourceShopifyOrderId);
    return {
      request: existingRequest,
      idempotent: true,
    };
  }

  const expectedScope = order.lineItems.map((line) => {
    if (line.allocationLineItems.length !== 1 || line.allocationLineItems[0]!.quantity !== line.quantity) {
      throw new CustomerCancellationRequestValidationError(
        'The complete Shopify order does not have an exact one-allocation mapping.',
      );
    }
    return `${line.id}:${line.allocationLineItems[0]!.vendorAllocationId}:${line.quantity}`;
  }).sort();
  const requestedScope = input.items
    .map((item) => `${item.shopifyOrderLineItemId}:${item.vendorAllocationId}:${item.requestedQuantity}`)
    .sort();
  if (expectedScope.length === 0 || JSON.stringify(expectedScope) !== JSON.stringify(requestedScope)) {
    throw new CustomerCancellationRequestValidationError(
      'Customer cancellation must cover every Shopify order line at its full quantity.',
    );
  }

  for (const item of input.items) {
    const allocationLineItem = await tx.vendorAllocationLineItem.findFirst({
      where: {
        vendorAllocationId: item.vendorAllocationId,
        shopifyLineItemId: item.shopifyOrderLineItemId,
        vendorAllocation: {
          sourceShopifyOrderId: order.id,
        },
        shopifyOrderLineItem: {
          shopifyOrderId: order.id,
        },
      },
      select: {
        quantity: true,
      },
    });
    if (!allocationLineItem) {
      throw new CustomerCancellationRequestValidationError(
        'Cancellation request item does not belong to the verified Shopify order allocation.',
      );
    }
    if (item.requestedQuantity > allocationLineItem.quantity) {
      throw new CustomerCancellationRequestValidationError(
        'requestedQuantity exceeds the verified allocation line-item quantity.',
      );
    }
  }

  await coordinateAllocationFinancialVendors(tx, input.items.map(item => item.vendorAllocationId));

  const affectedAllocations = await tx.vendorAllocation.findMany({
    where: {
      id: {
        in: [...new Set(input.items.map((item) => item.vendorAllocationId))],
      },
      sourceShopifyOrderId: order.id,
    },
    select: {
      id: true,
      allocationStatus: true,
      cancellationReason: true,
      reassignmentRequired: true,
      cancelRefundReviewStatus: true,
      trackingNumber: true,
      carrier: true,
      vendorIntegrationTrackingUrl: true,
      vendorIntegrationShippedAt: true,
      fulfillment: {
        select: {
          shopifyFulfillmentId: true,
          trackingNumber: true,
          fulfilledAt: true,
          shipmentCreatedAt: true,
          syncStatus: true,
        },
      },
      shipmentExecutions: {
        select: {
          shipmentStatus: true,
          providerShipmentId: true,
          trackingNumber: true,
          trackingUrl: true,
          labelUrl: true,
          responseSnapshot: true,
        },
      },
      vendorIntegrationShipmentEvents: {
        select: {
          id: true,
        },
        take: 1,
      },
      returnRecords: { select: { id: true }, take: 1 },
      refundRecords: { select: { id: true }, take: 1 },
      economicTransfers: { select: { status: true } },
      financeIntegrityAlerts: {
        where: {
          status: { in: [...FINANCE_INTEGRITY_ALERT_BLOCKING_STATUSES] },
          severity: { in: ['critical', 'warning'] },
        },
        select: { id: true },
        take: 1,
      },
      financeEntries: {
        where: { entryType: 'sale', voidedAt: null },
        select: {
          payoutStatus: true,
          settlementStatus: true,
          payoutBatchLines: { select: { payoutBatch: { select: { status: true } } } },
          settlementApprovalLines: {
            select: {
              settlementApproval: {
                select: {
                  status: true,
                  commissionInvoices: { select: { status: true } },
                },
              },
            },
          },
        },
      },
      outboundShopifyRefundAttempts: {
        where: {
          status: {
            in: [
              OUTBOUND_SHOPIFY_REFUND_ATTEMPT_STATUSES.PREVIEWED,
              OUTBOUND_SHOPIFY_REFUND_ATTEMPT_STATUSES.READY_TO_SUBMIT,
              OUTBOUND_SHOPIFY_REFUND_ATTEMPT_STATUSES.SHOPIFY_ACTION_PENDING,
            ],
          },
        },
        select: { id: true },
      },
    },
  });
  const affectedAllocationIds = new Set(input.items.map((item) => item.vendorAllocationId));
  const locallyUnsafe = affectedAllocations.length !== affectedAllocationIds.size || affectedAllocations.some((allocation) =>
    classifyExistingShipmentAuthority(allocation) !== CustomerCancellationStatus.PENDING ||
    allocation.allocationStatus !== 'ACTIVE' ||
    allocation.reassignmentRequired ||
    Boolean(allocation.cancellationReason) ||
    Boolean(allocation.cancelRefundReviewStatus) ||
    allocation.returnRecords.length > 0 ||
    allocation.refundRecords.length > 0 ||
    allocation.outboundShopifyRefundAttempts.length > 0 ||
    allocation.economicTransfers.some((transfer) => transfer.status === 'COMPLETED') ||
    allocation.financeIntegrityAlerts.length > 0 ||
    allocation.financeEntries.some((entry) =>
      entry.payoutStatus !== 'PENDING' ||
      !isCustomerCancellationSettlementStatusSafe(entry.settlementStatus) ||
      entry.payoutBatchLines.some((line) => line.payoutBatch.status.toLowerCase() !== 'cancelled') ||
      entry.settlementApprovalLines.some((line) => {
        const status = line.settlementApproval.status.toLowerCase();
        return status !== 'cancelled' ||
          line.settlementApproval.commissionInvoices.some((invoice) => invoice.status.toLowerCase() !== 'cancelled');
      }),
    )
  );
  if (locallyUnsafe) {
    throw new CustomerCancellationRequestValidationError(
      'The complete order changed and is no longer safely cancellable.',
    );
  }

  const existingPendingItem = await tx.customerCancellationRequestItem.findFirst({
    where: {
      vendorAllocationId: {
        in: [...new Set(input.items.map((item) => item.vendorAllocationId))],
      },
      status: {
        in: [...ACTIVE_CUSTOMER_CANCELLATION_HOLD_ITEM_STATUSES],
      },
      request: {
        status: {
          in: [...ACTIVE_CUSTOMER_CANCELLATION_REQUEST_STATUSES],
        },
      },
    },
    select: {
      id: true,
    },
  });
  if (existingPendingItem) {
    throw new CustomerCancellationRequestConflictError(
      'An unresolved customer cancellation request already affects this allocation.',
    );
  }

  const request = await tx.customerCancellationRequest.create({
    data: {
      shopifyOrderId: order.id,
      shopDomain: input.shopDomain,
      shopifyCustomerId: input.shopifyCustomerId,
      status: CustomerCancellationStatus.PENDING,
      reasonCode: input.reasonCode,
      customerNote: input.customerNote,
      idempotencyKey: input.idempotencyKey,
      items: {
        create: input.items.map((item) => ({
          shopifyOrderLineItemId: item.shopifyOrderLineItemId,
          vendorAllocationId: item.vendorAllocationId,
          requestedQuantity: item.requestedQuantity,
          status: CustomerCancellationStatus.PENDING,
        })),
      },
    },
    ...requestWithItems,
  });

  await ensureCustomerCancellationRefundJobs(tx, request, order.sourceShopifyOrderId);

  return {
    request,
    idempotent: false,
  };
}

export async function createPendingCustomerCancellationRequest(
  rawInput: CreateVerifiedCustomerCancellationRequestInput,
): Promise<CreateCustomerCancellationRequestResult> {
  const input = normalizeInput(rawInput);

  try {
    return await prisma.$transaction((tx) => createPendingCustomerCancellationRequestInTransaction(tx, input));
  } catch (error) {
    if (!isUniqueConstraintError(error)) {
      throw error;
    }

    const existingRequest = await findIdempotentRequest(prisma, input);
    if (!existingRequest) {
      throw error;
    }
    return {
      request: existingRequest,
      idempotent: true,
    };
  }
}

export async function approveCustomerCancellationItemForRefund(
  rawInput: ApproveCustomerCancellationItemForRefundInput,
) {
  const input = {
    requestId: normalizeRequiredText(rawInput.requestId, 'requestId'),
    itemId: normalizeRequiredText(rawInput.itemId, 'itemId'),
    reviewedByUserId: normalizeRequiredText(rawInput.reviewedByUserId, 'reviewedByUserId'),
    reviewReason: normalizeRequiredText(rawInput.reviewReason, 'reviewReason'),
  };

  return prisma.$transaction(async (tx) => {
    const initialItem = await tx.customerCancellationRequestItem.findUnique({
      where: { id: input.itemId },
      select: {
        requestId: true,
        request: {
          select: {
            order: {
              select: {
                sourceShopifyOrderId: true,
              },
            },
          },
        },
      },
    });
    if (!initialItem || initialItem.requestId !== input.requestId) {
      throw new CustomerCancellationRequestValidationError('Customer cancellation request item was not found.');
    }

    await acquireShopifyOrderTransactionLock(tx, initialItem.request.order.sourceShopifyOrderId);

    const siblings = await tx.customerCancellationRequestItem.findMany({
      where: { requestId: input.requestId }, select: { vendorAllocationId: true },
    });
    await coordinateAllocationFinancialVendors(tx, siblings.map(item => item.vendorAllocationId));

    const currentItem = await tx.customerCancellationRequestItem.findUnique({
      where: { id: input.itemId },
      select: {
        id: true,
        requestId: true,
        status: true,
        request: {
          select: {
            status: true,
            items: {
              select: {
                id: true,
                status: true,
              },
              orderBy: { id: 'asc' },
            },
          },
        },
      },
    });
    if (!currentItem || currentItem.requestId !== input.requestId) {
      throw new CustomerCancellationRequestValidationError('Customer cancellation request item was not found.');
    }
    if (
      currentItem.status !== CustomerCancellationStatus.PENDING ||
      !(
        ACTIVE_CUSTOMER_CANCELLATION_REQUEST_STATUSES as readonly CustomerCancellationStatus[]
      ).includes(currentItem.request.status)
    ) {
      throw new CustomerCancellationRequestConflictError(
        'Only a pending customer cancellation item can be approved for refund.',
      );
    }

    const reviewedAt = new Date();
    const item = await tx.customerCancellationRequestItem.update({
      where: { id: currentItem.id },
      data: {
        status: CustomerCancellationStatus.APPROVED_FOR_REFUND,
        reviewedByUserId: input.reviewedByUserId,
        reviewReason: input.reviewReason,
        reviewedAt,
      },
    });
    const requestStatus = aggregateCustomerCancellationRequestStatus(
      currentItem.request.items.map((candidate) =>
        candidate.id === currentItem.id
          ? CustomerCancellationStatus.APPROVED_FOR_REFUND
          : candidate.status,
      ),
    );
    const request = await tx.customerCancellationRequest.update({
      where: { id: currentItem.requestId },
      data: {
        status: requestStatus,
        resolvedAt: null,
      },
    });

    return { request, item };
  });
}

export async function loadActiveCustomerCancellationRequestsForOrder(shopifyOrderId: string) {
  const normalizedOrderId = normalizeRequiredText(shopifyOrderId, 'shopifyOrderId');
  return prisma.customerCancellationRequest.findMany({
    where: {
      shopifyOrderId: normalizedOrderId,
      status: {
        in: [...ACTIVE_CUSTOMER_CANCELLATION_REQUEST_STATUSES],
      },
    },
    orderBy: [
      { requestedAt: 'asc' },
      { id: 'asc' },
    ],
    ...requestWithItems,
  });
}

export async function loadPendingCustomerCancellationItemsForAllocation(vendorAllocationId: string) {
  const normalizedAllocationId = normalizeRequiredText(vendorAllocationId, 'vendorAllocationId');
  return prisma.customerCancellationRequestItem.findMany({
    where: {
      vendorAllocationId: normalizedAllocationId,
      status: {
        in: [...ACTIVE_CUSTOMER_CANCELLATION_HOLD_ITEM_STATUSES],
      },
      request: {
        status: {
          in: [...ACTIVE_CUSTOMER_CANCELLATION_REQUEST_STATUSES],
        },
      },
    },
    include: {
      request: true,
    },
    orderBy: [
      { createdAt: 'asc' },
      { id: 'asc' },
    ],
  });
}


/** Parent status changes affect all request allocations. The order advisory lock
 * remains the caller's first ownership lock; acquire sorted economic Vendors
 * before changing any child/parent hold state. No payment/cancellation policy.
 */
export async function coordinateCustomerCancellationFinancialHold(tx: Prisma.TransactionClient, itemId: string) {
  const read = () => tx.customerCancellationRequestItem.findUnique({
    where: { id: itemId }, select: { requestId: true, request: { select: {
      items: { select: { id: true, vendorAllocationId: true }, orderBy: { id: 'asc' } },
    } } },
  });
  const initial = await read();
  if (!initial) throw new CustomerCancellationRequestValidationError('Customer cancellation request item was not found.');
  await coordinateAllocationFinancialVendors(tx, initial.request.items.map(item => item.vendorAllocationId));
  if (JSON.stringify(initial) !== JSON.stringify(await read())) {
    throw new CustomerCancellationRequestConflictError('Customer cancellation financial scope changed.');
  }
}
