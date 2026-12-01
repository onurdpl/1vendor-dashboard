import { captureSessionOwner, isCurrentSessionOwner } from './api-client';
import { getCurrentVendorContext } from './auth';

export type OrdersListContext = {
  vendorId: string;
  ownerId: string;
  workflow: string | null;
  search: string;
  status: string;
  fulfillment: string;
  shipping: string;
  quick: 'all' | 'tracking_missing';
  page: number;
};

let currentOwner: { snapshot: ReturnType<typeof captureSessionOwner>; vendorId: string; id: string } | null = null;

/** An opaque, in-memory session identity; credentials never enter router state. */
export function getOrdersListOwnerId() {
  const vendorId = getCurrentVendorContext().vendorId;
  if (!currentOwner || !isCurrentSessionOwner(currentOwner.snapshot) || currentOwner.vendorId !== vendorId) {
    currentOwner = { snapshot: captureSessionOwner(), vendorId, id: crypto.randomUUID() };
  }
  return currentOwner.id;
}

export function readOrdersListContext(value: unknown, vendorId: string): OrdersListContext | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = (value as { ordersListContext?: unknown }).ordersListContext;
  if (!candidate || typeof candidate !== 'object') return null;
  const context = candidate as Partial<OrdersListContext>;
  if (context.vendorId !== vendorId || context.ownerId !== getOrdersListOwnerId() ||
    (context.workflow !== null && typeof context.workflow !== 'string') ||
    typeof context.search !== 'string' || typeof context.status !== 'string' ||
    typeof context.fulfillment !== 'string' || typeof context.shipping !== 'string' ||
    (context.quick !== 'all' && context.quick !== 'tracking_missing') ||
    typeof context.page !== 'number' || !Number.isSafeInteger(context.page) || context.page < 0) return null;
  return context as OrdersListContext;
}
