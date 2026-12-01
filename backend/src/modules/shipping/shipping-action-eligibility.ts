/** The narrow tracking rule for a new outbound Kargonomi execution. */
export type NewOutboundEligibility = {
  assessment: 'available' | 'unavailable' | 'not_evaluated';
  reasonCode: 'NO_TRACKING_EVIDENCE' | 'CARRIER_ONLY' | 'TRACKING_PAIR_PRESENT' | 'OUTSIDE_APPROVED_POLICY' | 'EXECUTION_EVIDENCE_NOT_LOADED';
  coverage: 'approved_frozen_kargonomi_no_execution' | 'outside_approved_policy';
  evidence: 'complete' | 'not_loaded';
};

export type NewOutboundEligibilityFacts = {
  outboundMethodSnapshot: string | null;
  executionEvidence: 'absent' | 'present' | 'not_loaded';
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
};

export function evaluateNewOutboundEligibility(facts: NewOutboundEligibilityFacts): NewOutboundEligibility {
  const outside: NewOutboundEligibility = {
    assessment: 'not_evaluated',
    reasonCode: 'OUTSIDE_APPROVED_POLICY',
    coverage: 'outside_approved_policy',
    evidence: 'complete',
  };
  if (facts.outboundMethodSnapshot !== 'KARGONOMI') return outside;
  if (facts.executionEvidence === 'not_loaded') {
    return {
      assessment: 'not_evaluated',
      reasonCode: 'EXECUTION_EVIDENCE_NOT_LOADED',
      coverage: 'approved_frozen_kargonomi_no_execution',
      evidence: 'not_loaded',
    };
  }
  if (facts.executionEvidence === 'present') return outside;

  const carrier = Boolean(facts.carrier?.trim());
  const number = Boolean(facts.trackingNumber?.trim());
  const url = Boolean(facts.trackingUrl?.trim());
  if (carrier && number) {
    return {
      assessment: 'unavailable', reasonCode: 'TRACKING_PAIR_PRESENT',
      coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete',
    };
  }
  if (!carrier && !number && !url) {
    return {
      assessment: 'available', reasonCode: 'NO_TRACKING_EVIDENCE',
      coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete',
    };
  }
  if (carrier && !number && !url) {
    return {
      assessment: 'available', reasonCode: 'CARRIER_ONLY',
      coverage: 'approved_frozen_kargonomi_no_execution', evidence: 'complete',
    };
  }
  return outside;
}
