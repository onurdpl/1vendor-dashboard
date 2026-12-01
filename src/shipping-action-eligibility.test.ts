import { describe, expect, it } from 'vitest';
import { evaluateNewOutboundEligibility, type NewOutboundEligibilityFacts } from '../backend/src/modules/shipping/shipping-action-eligibility';

const base: NewOutboundEligibilityFacts = {
  outboundMethodSnapshot: 'KARGONOMI', executionEvidence: 'absent',
  carrier: null, trackingNumber: null, trackingUrl: null,
};

describe('approved new outbound Kargonomi tracking eligibility', () => {
  it('assesses A as a candidate, B as blocked with or without URL, and C as a candidate', () => {
    expect(evaluateNewOutboundEligibility(base)).toMatchObject({ assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE' });
    expect(evaluateNewOutboundEligibility({ ...base, carrier: 'Kargonomi', trackingNumber: '123' }))
      .toMatchObject({ assessment: 'unavailable', reasonCode: 'TRACKING_PAIR_PRESENT' });
    expect(evaluateNewOutboundEligibility({ ...base, carrier: 'Kargonomi', trackingNumber: '123', trackingUrl: 'https://example.test' }))
      .toMatchObject({ assessment: 'unavailable', reasonCode: 'TRACKING_PAIR_PRESENT' });
    expect(evaluateNewOutboundEligibility({ ...base, carrier: 'Kargonomi' }))
      .toMatchObject({ assessment: 'available', reasonCode: 'CARRIER_ONLY' });
  });

  it.each([
    { trackingNumber: '123' },
    { trackingUrl: 'https://example.test' },
    { carrier: 'Carrier', trackingUrl: 'https://example.test' },
    { trackingNumber: '123', trackingUrl: 'https://example.test' },
  ])('does not make a new rule for an unapproved combination', (fields) => {
    expect(evaluateNewOutboundEligibility({ ...base, ...fields })).toMatchObject({
      assessment: 'not_evaluated', coverage: 'outside_approved_policy', evidence: 'complete',
    });
  });

  it.each(['VENDOR_INTEGRATION', null])('preserves frozen integration and legacy coverage', (outboundMethodSnapshot) => {
    expect(evaluateNewOutboundEligibility({ ...base, outboundMethodSnapshot }))
      .toMatchObject({ assessment: 'not_evaluated', coverage: 'outside_approved_policy' });
  });

  it('distinguishes an existing execution from evidence not loaded', () => {
    expect(evaluateNewOutboundEligibility({ ...base, executionEvidence: 'present', carrier: 'Carrier', trackingNumber: '123' }))
      .toMatchObject({ assessment: 'not_evaluated', reasonCode: 'OUTSIDE_APPROVED_POLICY' });
    expect(evaluateNewOutboundEligibility({ ...base, executionEvidence: 'not_loaded' }))
      .toMatchObject({ assessment: 'not_evaluated', reasonCode: 'EXECUTION_EVIDENCE_NOT_LOADED', evidence: 'not_loaded' });
  });
});
