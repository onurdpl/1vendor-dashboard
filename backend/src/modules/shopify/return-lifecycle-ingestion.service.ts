import { observeReturnDetailClosure, persistReturnClosure } from '../returns/return-closure-evidence.js';
import { prisma } from '../../db/prisma.js';
import { createShopifyAdminService } from './shopify-admin.service.js';
import type { AppEnv } from '../../config/env.js';
import {
  autoCreateKargonomiReturnShipmentForApprovedReturn,
} from '../returns/returns.service.js';
import { assertResolvedEconomicOwnerForMoneyMovement } from '../finance/economic-owner-resolution.service.js';
import { resolveAllocationForShopifyOrderLineItem } from '../orders/allocation-ownership-resolution.service.js';
import type {
  ReturnLifecycleIngestionInput,
  ReturnLifecycleIngestionResult,
  ReturnLifecycleTopic,
} from './return-lifecycle-ingestion.types.js';

function toIdString(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }

  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }

  return null;
}

function extractShopifyGidTail(gid: string) {
  const tail = gid.split('/').at(-1)?.trim() ?? '';
  return tail || null;
}

function resolveReturnIdentity(payload: Record<string, unknown>) {
  const gidRaw = toIdString(payload.admin_graphql_api_id);
  if (gidRaw && gidRaw.startsWith('gid://shopify/Return/')) {
    const idTail = extractShopifyGidTail(gidRaw);
    if (idTail) {
      return {
        sourceShopifyReturnId: idTail,
        sourceShopifyReturnGid: gidRaw,
      };
    }
  }

  const numericId = toIdString(payload.id);
  if (numericId) {
    return {
      sourceShopifyReturnId: numericId,
      sourceShopifyReturnGid: `gid://shopify/Return/${numericId}`,
    };
  }

  return null;
}

function mapLifecycleStatus(topic: ReturnLifecycleTopic) {
  switch (topic) {
    case 'returns/request':
      return 'requested';
    case 'returns/approve':
      return 'approved';
    case 'returns/decline':
      return 'declined';
    case 'returns/close':
      return 'closed';
    case 'returns/cancel':
      return 'cancelled';
    default:
      return 'requested';
  }
}

const SHOPIFY_RETURN_STATUS_FOR_TOPIC: Record<ReturnLifecycleTopic, string> = {
  'returns/request': 'REQUESTED',
  'returns/approve': 'OPEN',
  'returns/decline': 'DECLINED',
  'returns/close': 'CLOSED',
  'returns/cancel': 'CANCELED',
};

function conflictsWithFreshShopifyReturnStatus(topic: ReturnLifecycleTopic, status: string | undefined) {
  const normalized = status?.trim().toUpperCase();
  return Boolean(normalized && Object.values(SHOPIFY_RETURN_STATUS_FOR_TOPIC).includes(normalized) &&
    normalized !== SHOPIFY_RETURN_STATUS_FOR_TOPIC[topic]);
}

function deriveReasonFromPayload(payload: Record<string, unknown>) {
  const status = toIdString(payload.status);
  if (status) {
    return `Shopify return lifecycle status: ${status}`;
  }

  return 'Shopify return lifecycle event';
}

function readReturnReason(value: string | null | undefined) {
  const text = value?.trim();
  if (!text || text.toLowerCase() === 'unknown') {
    return null;
  }

  return text;
}

function resolveReturnReasonNote(lineItem: { returnReasonNote: string | null; customerNote: string | null }) {
  return readReturnReason(lineItem.customerNote) ?? readReturnReason(lineItem.returnReasonNote);
}

function toReturnTrackingUpdate(returnDetails: {
  returnTracking: {
    carrierName: string | null;
    trackingNumber: string | null;
    trackingUrl: string | null;
  } | null;
}) {
  return {
    returnCarrierName: returnDetails.returnTracking?.carrierName ?? null,
    returnTrackingNumber: returnDetails.returnTracking?.trackingNumber ?? null,
    returnTrackingUrl: returnDetails.returnTracking?.trackingUrl ?? null,
  };
}

async function failWebhook(eventId: string, errorMessage: string): Promise<ReturnLifecycleIngestionResult> {
  await prisma.webhookEvent.update({
    where: { id: eventId },
    data: {
      status: 'FAILED',
      errorMessage,
    },
  });

  return {
    ok: false,
    action: 'received_needs_attention',
    processingStatus: 'needs_attention',
    error: errorMessage,
  };
}

async function autoCreateReturnPickupsForApprovedRecords(env: AppEnv, returnRecordIds: string[]) {
  let attempted = 0;
  let skipped = 0;

  for (const returnRecordId of returnRecordIds) {
    const result = await autoCreateKargonomiReturnShipmentForApprovedReturn(returnRecordId, env);
    if (result.attempted) {
      attempted += 1;
    } else {
      skipped += 1;
    }
  }

  return {
    attempted,
    skipped,
  };
}

export async function ingestReturnRequestWebhook(
  env: AppEnv,
  input: ReturnLifecycleIngestionInput,
): Promise<ReturnLifecycleIngestionResult> {
  const identity = resolveReturnIdentity(input.payload);
  if (!identity) {
    return failWebhook(input.event.id, 'Shopify returns/request payload did not include a return id.');
  }

  const shopifyAdminService = createShopifyAdminService(env);

  try {
    const returnDetails = await observeReturnDetailClosure(() => shopifyAdminService.fetchReturnDetails(identity.sourceShopifyReturnGid), env.SHOPIFY_API_VERSION, identity.sourceShopifyReturnGid);
    const returnTrackingUpdate = toReturnTrackingUpdate(returnDetails);
    const sourceShopifyOrderId = extractShopifyGidTail(returnDetails.orderGid);
    if (!sourceShopifyOrderId) {
      throw new Error('Shopify return detail did not include a usable order id.');
    }

    const result = await prisma.$transaction(async (tx) => {
      await tx.webhookEvent.update({
        where: { id: input.event.id },
        data: {
          status: 'PROCESSING',
          errorMessage: null,
        },
      });

      const shopifyOrder = await tx.shopifyOrder.findUnique({
        where: {
          sourceShopifyOrderId,
        },
        include: {
          allocations: true,
          lineItems: true,
        },
      });
      if (!shopifyOrder) {
        throw new Error(`No ingested Shopify order found for return request order id ${sourceShopifyOrderId}.`);
      }

      const mappedItems = [];
      for (const lineItem of returnDetails.lineItems) {
        if (!lineItem.sku) {
          throw new Error(`Return line item ${lineItem.returnLineItemGid} is missing SKU.`);
        }

        const sourceLineItemId = lineItem.lineItemGid
          ? extractShopifyGidTail(lineItem.lineItemGid) ?? lineItem.lineItemGid
          : extractShopifyGidTail(lineItem.returnLineItemGid) ?? lineItem.returnLineItemGid;
        const matchingOrderLineItems = shopifyOrder.lineItems.filter((orderLineItem) => orderLineItem.sku === lineItem.sku);
        const matchedOrderLineItem = sourceLineItemId
          ? matchingOrderLineItems.find((orderLineItem) => orderLineItem.sourceLineItemId === sourceLineItemId)
          : matchingOrderLineItems.length === 1
            ? matchingOrderLineItems[0]
            : null;

        if (!matchedOrderLineItem) {
          if (matchingOrderLineItems.length > 1) {
            throw new Error(`Return SKU ${lineItem.sku} matched multiple original order line items and could not be resolved safely.`);
          }

          throw new Error(`No original order mapping found for return SKU ${lineItem.sku}.`);
        }

        const ownership = await resolveAllocationForShopifyOrderLineItem({
          shopifyOrderId: shopifyOrder.id,
          shopifyOrderLineItemId: matchedOrderLineItem.id,
          sourceLineItemId: matchedOrderLineItem.sourceLineItemId ?? sourceLineItemId,
        }, tx);

        mappedItems.push({
          lineItem,
          allocation: ownership.allocation,
          vendorId: ownership.allocation.originalVendorId,
          sourceLineItemId,
          authoritativeOrderLineItemId: matchedOrderLineItem.sourceLineItemId,
        });
      }

      // Only a complete canonical page with exact Shopify identities and quantities
      // can populate the new decision evidence. The legacy scalar path remains below.
      const authoritativeItemEvidence = returnDetails.source === 'shopify_admin' &&
        env.SHOPIFY_API_VERSION === '2026-01' && returnDetails.lineItemsComplete === true &&
        mappedItems.length > 0 && mappedItems.every(({ lineItem, sourceLineItemId, authoritativeOrderLineItemId }) =>
          lineItem.returnLineItemGid.startsWith('gid://shopify/ReturnLineItem/') &&
          Boolean(extractShopifyGidTail(lineItem.returnLineItemGid)) &&
          Boolean(authoritativeOrderLineItemId) && sourceLineItemId === authoritativeOrderLineItemId &&
          Number.isSafeInteger(lineItem.requestedQuantity) && (lineItem.requestedQuantity ?? 0) > 0) &&
        new Set(mappedItems.map(({ lineItem }) => lineItem.returnLineItemGid)).size === mappedItems.length;

      let affectedRecordCount = 0;
      const affectedReturnRecordIds: string[] = [];
      const lifecycleStatus = mapLifecycleStatus('returns/request');
      const localRecordIds = mappedItems.map((item) =>
        `return-request-${identity.sourceShopifyReturnId}-${item.vendorId}-${item.sourceLineItemId}`);

      for (const [index, mappedItem] of mappedItems.entries()) {
        const id = localRecordIds[index];
        const lineItemGid = mappedItem.lineItem.returnLineItemGid;
        const requestedQuantity = mappedItem.lineItem.requestedQuantity;
        const hasAuthoritativeItemEvidence = returnDetails.source === 'shopify_admin' &&
          returnDetails.lineItemsComplete === true &&
          localRecordIds.filter((recordId) => recordId === id).length === 1 &&
          typeof lineItemGid === 'string' && lineItemGid.startsWith('gid://shopify/ReturnLineItem/') &&
          Boolean(extractShopifyGidTail(lineItemGid)) &&
          typeof requestedQuantity === 'number' &&
          Number.isSafeInteger(requestedQuantity) && requestedQuantity > 0;
        const ownerResolution = await assertResolvedEconomicOwnerForMoneyMovement({
          vendorAllocationId: mappedItem.allocation.id,
          db: tx,
        });

        await tx.returnRecord.upsert({
          where: {
            id,
          },
          update: {
            vendorAllocationId: mappedItem.allocation.id,
            sourceShopifyOrderId,
            sourceShopifyOrderNumber: mappedItem.allocation.sourceShopifyOrderNumber,
            sourceShopifyReturnId: identity.sourceShopifyReturnId,
            sourceShopifyReturnGid: identity.sourceShopifyReturnGid,
            sourceShopifyLineItemId: mappedItem.sourceLineItemId,
            returnRequestSource: 'shopify_return_request',
            reason: readReturnReason(mappedItem.lineItem.returnReason) ?? deriveReasonFromPayload(input.payload),
            returnReasonNote: resolveReturnReasonNote(mappedItem.lineItem),
            ...(returnTrackingUpdate.returnCarrierName !== null
              ? { returnCarrierName: returnTrackingUpdate.returnCarrierName }
              : {}),
            ...(returnTrackingUpdate.returnTrackingNumber !== null
              ? { returnTrackingNumber: returnTrackingUpdate.returnTrackingNumber }
              : {}),
            ...(returnTrackingUpdate.returnTrackingUrl !== null
              ? { returnTrackingUrl: returnTrackingUpdate.returnTrackingUrl }
              : {}),
          },
          create: {
            id,
            vendorAllocationId: mappedItem.allocation.id,
            ownerVendorId: ownerResolution.economicOwnerVendorId,
            sourceShopifyOrderId,
            sourceShopifyOrderNumber: mappedItem.allocation.sourceShopifyOrderNumber,
            sourceShopifyRefundId: null,
            sourceShopifyReturnId: identity.sourceShopifyReturnId,
            sourceShopifyReturnGid: identity.sourceShopifyReturnGid,
            sourceShopifyLineItemId: mappedItem.sourceLineItemId,
            sourceShopifyReturnLineItemGid: null,
            requestedReturnQuantity: null,
            returnLifecycleStatus: lifecycleStatus,
            returnRequestSource: 'shopify_return_request',
            requestCreatedAt: new Date(),
            requestUpdatedAt: new Date(),
            status: lifecycleStatus,
            reason: readReturnReason(mappedItem.lineItem.returnReason) ?? deriveReasonFromPayload(input.payload),
            returnReasonNote: resolveReturnReasonNote(mappedItem.lineItem),
            ...returnTrackingUpdate,
          },
        });

        if (authoritativeItemEvidence) {
          const existingItem = await tx.returnItemEvidence.findUnique({
            where: { sourceShopifyReturnLineItemGid: lineItemGid },
          });
          if (existingItem && (existingItem.returnRecordId !== id ||
              existingItem.sourceShopifyLineItemId !== mappedItem.authoritativeOrderLineItemId)) {
            throw new Error('Shopify ReturnLineItem identity conflicts with the existing Return item owner.');
          }
          if (existingItem) {
            if (existingItem.requestedQuantity !== requestedQuantity) {
              // The I04B trigger rejects a quantity change once a decision exists.
              await tx.returnItemEvidence.update({
                where: { id: existingItem.id }, data: { requestedQuantity: requestedQuantity! },
              });
            }
          } else {
            await tx.returnItemEvidence.create({
              data: {
                returnRecordId: id,
                sourceShopifyReturnLineItemGid: lineItemGid,
                sourceShopifyLineItemId: mappedItem.authoritativeOrderLineItemId!,
                requestedQuantity: requestedQuantity!,
              },
            });
          }
        }

        if (hasAuthoritativeItemEvidence) {
          const evidenceUpdate = await tx.returnRecord.updateMany({
            where: {
              id,
              OR: [
                { sourceShopifyReturnLineItemGid: null },
                { sourceShopifyReturnLineItemGid: lineItemGid },
              ],
            },
            data: {
              sourceShopifyReturnLineItemGid: lineItemGid,
              requestedReturnQuantity: requestedQuantity,
            },
          });
          if (evidenceUpdate.count !== 1) {
            throw new Error('Shopify ReturnLineItem identity conflicts with the existing Return record.');
          }
        }

        await persistReturnClosure(tx, returnDetails, returnDetails.orderGid);

        affectedRecordCount += 1;
        affectedReturnRecordIds.push(id);
      }

      if (authoritativeItemEvidence) {
        const existingItems = await tx.returnItemEvidence.findMany({
          where: { returnRecordId: { in: affectedReturnRecordIds } },
          select: { sourceShopifyReturnLineItemGid: true },
        });
        const currentIds = new Set(mappedItems.map(({ lineItem }) => lineItem.returnLineItemGid));
        if (existingItems.some(({ sourceShopifyReturnLineItemGid }) => !currentIds.has(sourceShopifyReturnLineItemGid))) {
          throw new Error('Complete Shopify Return item evidence conflicts with previously stored item identity.');
        }
      }

      await tx.webhookEvent.update({
        where: { id: input.event.id },
        data: {
          status: 'PROCESSED',
          processedAt: new Date(),
          errorMessage: null,
          shopifyOrderId: shopifyOrder.id,
        },
      });

      return {
        shopifyReturnGid: identity.sourceShopifyReturnGid,
        affectedRecordCount,
        affectedReturnRecordIds,
      };
    });

    const autoCreateResult = await autoCreateReturnPickupsForApprovedRecords(env, result.affectedReturnRecordIds);

    return {
      ok: true,
      action: 'accepted',
      processingStatus: 'processed',
      shopifyReturnGid: result.shopifyReturnGid,
      affectedRecordCount: result.affectedRecordCount,
      navlungoReturnAutoCreateAttemptedCount: autoCreateResult.attempted,
      navlungoReturnAutoCreateSkippedCount: autoCreateResult.skipped,
    };
  } catch (error) {
    return failWebhook(
      input.event.id,
      error instanceof Error ? error.message : 'Shopify return request ingestion failed.',
    );
  }
}

export async function applyReturnLifecycleStatusWebhook(
  env: AppEnv,
  topic: ReturnLifecycleTopic,
  input: ReturnLifecycleIngestionInput,
): Promise<ReturnLifecycleIngestionResult> {
  const identity = resolveReturnIdentity(input.payload);
  if (!identity) {
    return failWebhook(input.event.id, `Shopify ${topic} payload did not include a return id.`);
  }

  try {
    const lifecycleStatus = mapLifecycleStatus(topic);
    const shopifyAdminService = createShopifyAdminService(env);
    const returnDetails = await observeReturnDetailClosure(() => shopifyAdminService.fetchReturnDetails(identity.sourceShopifyReturnGid), env.SHOPIFY_API_VERSION, identity.sourceShopifyReturnGid)
      .catch(() => null);
    const returnTrackingUpdate = returnDetails ? toReturnTrackingUpdate(returnDetails) : null;
    const obsoleteTopic = returnDetails?.source === 'shopify_admin' &&
      conflictsWithFreshShopifyReturnStatus(topic, returnDetails.status);
    const updateResult = await prisma.$transaction(async (tx) => {
      await tx.webhookEvent.update({
        where: { id: input.event.id },
        data: {
          status: 'PROCESSING',
          errorMessage: null,
        },
      });

      if (obsoleteTopic) {
        await tx.webhookEvent.update({
          where: { id: input.event.id },
          data: { status: 'PROCESSED', processedAt: new Date(), errorMessage: null },
        });
        return { count: 0, returnRecordIds: [] };
      }

      const updated = await tx.returnRecord.updateMany({
        where: {
          OR: [
            { sourceShopifyReturnGid: identity.sourceShopifyReturnGid },
            { sourceShopifyReturnId: identity.sourceShopifyReturnId },
          ],
        },
        data: {
          returnLifecycleStatus: lifecycleStatus,
          requestUpdatedAt: new Date(),
          status: lifecycleStatus,
          ...(returnTrackingUpdate?.returnCarrierName != null
            ? { returnCarrierName: returnTrackingUpdate.returnCarrierName }
            : {}),
          ...(returnTrackingUpdate?.returnTrackingNumber != null
            ? { returnTrackingNumber: returnTrackingUpdate.returnTrackingNumber }
            : {}),
          ...(returnTrackingUpdate?.returnTrackingUrl != null
            ? { returnTrackingUrl: returnTrackingUpdate.returnTrackingUrl }
            : {}),
        },
      });

      if (updated.count === 0) {
        throw new Error(`No pending return request records found for Shopify return ${identity.sourceShopifyReturnGid}.`);
      }

      const updatedRecords = await tx.returnRecord.findMany({
        where: {
          OR: [
            { sourceShopifyReturnGid: identity.sourceShopifyReturnGid },
            { sourceShopifyReturnId: identity.sourceShopifyReturnId },
          ],
        },
        select: {
          id: true,
        },
      });

      await tx.webhookEvent.update({
        where: { id: input.event.id },
        data: {
          status: 'PROCESSED',
          processedAt: new Date(),
          errorMessage: null,
        },
      });

      return {
        count: updated.count,
        returnRecordIds: updatedRecords.map((record) => record.id),
      };
    });

    const autoCreateResult = lifecycleStatus === 'approved'
      ? await autoCreateReturnPickupsForApprovedRecords(env, updateResult.returnRecordIds)
      : { attempted: 0, skipped: updateResult.returnRecordIds.length };

    return {
      ok: true,
      action: 'accepted',
      processingStatus: 'processed',
      shopifyReturnGid: identity.sourceShopifyReturnGid,
      affectedRecordCount: updateResult.count,
      navlungoReturnAutoCreateAttemptedCount: autoCreateResult.attempted,
      navlungoReturnAutoCreateSkippedCount: autoCreateResult.skipped,
    };
  } catch (error) {
    return failWebhook(
      input.event.id,
      error instanceof Error ? error.message : `Shopify ${topic} lifecycle update failed.`,
    );
  }
}
