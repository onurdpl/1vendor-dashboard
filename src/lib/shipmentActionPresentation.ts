import type { NewOutboundEligibility, OrderSummary, ShipmentCustomerField } from './api/contracts';
import { getOperationalStory, isIntegrationOutboundCreationBlocked } from './orderOperationalStory';

export const SHIPMENT_CUSTOMER_FIELD_LABELS: Record<ShipmentCustomerField, string> = {
  name: 'Name', surname: 'Surname', phone: 'Phone', email: 'Email', country: 'Country',
  postcode: 'Postcode', city: 'City', district: 'District', address: 'Address',
};

export function getMissingShipmentCustomerFields(message: string, provider?: string | null): ShipmentCustomerField[] {
  const allowedFields = new Set(Object.keys(SHIPMENT_CUSTOMER_FIELD_LABELS));
  const fields = Array.from(message.matchAll(/customer\.([a-zA-Z0-9_]+)/g))
    .map((match) => match[1])
    .filter((field): field is ShipmentCustomerField => Boolean(field && allowedFields.has(field)));
  for (const match of message.matchAll(/recipient\.([a-zA-Z0-9_]+)/g)) {
    const field = match[1];
    if (field && allowedFields.has(field)) fields.push(field as ShipmentCustomerField);
  }
  const normalizedMessage = message.toLocaleLowerCase('tr-TR');
  const isKargonomiLocationMessage = provider === 'kargonomi' || normalizedMessage.includes('kargonomi') ||
    normalizedMessage.includes('buyer.buyer_state_id') || normalizedMessage.includes('buyer.buyer_city_id');
  const isNavlungoRecipientDistrictMessage = provider === 'navlungo' &&
    (normalizedMessage.includes('recipient.district') || normalizedMessage.includes('posts.0.recipient.district') ||
      normalizedMessage.includes('alıcı ilçe') || normalizedMessage.includes('alici ilce'));
  if ((isKargonomiLocationMessage || provider === 'hepsijet' || isNavlungoRecipientDistrictMessage) &&
    (/\bdistrict\b/.test(normalizedMessage) || normalizedMessage.includes('ilçe') || normalizedMessage.includes('ilce'))) {
    fields.push('district');
  }
  return Array.from(new Set(fields));
}

export function getApprovedNewOutboundAssessment(eligibility: NewOutboundEligibility | null | undefined) {
  return eligibility?.coverage === 'approved_frozen_kargonomi_no_execution' ? eligibility : null;
}

export type DirectShipmentAction = 'create' | 'open' | 'none';

/** Read-side presentation only. The backend rechecks every create request. */
export function getDirectShipmentAction(order: OrderSummary, options: {
  canMutate: boolean; restricted: boolean; vendorId: string;
}): DirectShipmentAction {
  const evidence = order.shipmentActionEvidence;
  const execution = evidence?.currentVendorExecution;
  if (order.assignedVendorId !== options.vendorId ||
    !getOperationalStory(order).actionVisibility.canCreateShipment) return 'none';
  if (execution?.hasLabel) return options.restricted ? 'none' : 'open';
  if (!options.canMutate || options.restricted || !order.fulfillmentActionAvailable ||
    !order.operationalActionability.actionable || !evidence ||
    evidence.allocationExecutionEvidence !== 'absent' || execution ||
    order.allocationStatus !== 'active' || order.outboundMethodSnapshot !== 'KARGONOMI' ||
    isIntegrationOutboundCreationBlocked(order)) return 'none';
  const assessment = getApprovedNewOutboundAssessment(evidence.newOutboundEligibility);
  return assessment?.evidence === 'complete' && assessment.assessment === 'available' ? 'create' : 'none';
}
