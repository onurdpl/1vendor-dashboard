import { describe, expect, it } from 'vitest';
import type { OrderSummary } from './api/contracts';
import { getDirectShipmentAction, getMissingShipmentCustomerFields } from './shipmentActionPresentation';

const base = {
  id: 'allocation-a', assignedVendorId: 'vendor-a', allocationStatus: 'active',
  fulfillmentActionAvailable: true, operationalActionability: { actionable: true, reason: null },
  outboundMethodSnapshot: 'KARGONOMI', carrier: null, trackingNumber: null, trackingUrl: null,
  shipmentActionEvidence: {
    allocationExecutionEvidence: 'absent', currentVendorExecution: null,
    newOutboundEligibility: { assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE',
      coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete' },
  },
} as unknown as OrderSummary;
const actor = { canMutate: true, restricted: false, vendorId: 'vendor-a' };

describe('I09 direct shipment presentation', () => {
  it('consumes the backend A/C assessment and blocks B without reimplementing tracking rules', () => {
    expect(getDirectShipmentAction(base, actor)).toBe('create');
    expect(getDirectShipmentAction({ ...base, shipmentActionEvidence: {
      ...base.shipmentActionEvidence!, newOutboundEligibility: { assessment: 'available', reasonCode: 'CARRIER_ONLY',
        coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete' },
    } }, actor)).toBe('create');
    expect(getDirectShipmentAction({ ...base, shipmentActionEvidence: {
      ...base.shipmentActionEvidence!, newOutboundEligibility: { assessment: 'unavailable', reasonCode: 'TRACKING_PAIR_PRESENT',
        coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete' },
    } }, actor)).toBe('none');
  });

  it('never treats missing or previous-Vendor execution evidence as absence', () => {
    expect(getDirectShipmentAction({ ...base, shipmentActionEvidence: undefined }, actor)).toBe('none');
    expect(getDirectShipmentAction({ ...base, shipmentActionEvidence: {
      ...base.shipmentActionEvidence!, allocationExecutionEvidence: 'present',
    } }, actor)).toBe('none');
    expect(getDirectShipmentAction({ ...base, shipmentActionEvidence: {
      ...base.shipmentActionEvidence!, allocationExecutionEvidence: 'not_loaded',
    } }, actor)).toBe('none');
  });

  it('separates read-only label access from creation permission and preserves role/state guards', () => {
    const withLabel: OrderSummary = { ...base, shipmentActionEvidence: {
      ...base.shipmentActionEvidence!, allocationExecutionEvidence: 'present',
      currentVendorExecution: { id: 'execution-a', provider: 'kargonomi', shipmentStatus: 'created', hasLabel: true },
    } };
    expect(getDirectShipmentAction(withLabel, { ...actor, canMutate: false })).toBe('open');
    expect(getDirectShipmentAction(withLabel, { ...actor, restricted: true })).toBe('none');
    expect(getDirectShipmentAction(withLabel, { ...actor, vendorId: 'vendor-b' })).toBe('none');
    expect(getDirectShipmentAction({ ...base, allocationStatus: 'pending_reassignment' }, actor)).toBe('none');
    expect(getDirectShipmentAction({ ...base, outboundMethodSnapshot: 'VENDOR_INTEGRATION' }, actor)).toBe('none');
    expect(getDirectShipmentAction(base, { ...actor, canMutate: false })).toBe('none');
  });

  it('allows only recognized customer fields in continuation', () => {
    expect(getMissingShipmentCustomerFields('Missing customer.phone and customer.district and customer.secret'))
      .toEqual(['phone', 'district']);
  });
});
