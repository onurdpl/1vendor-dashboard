import { describe, expect, it, vi } from 'vitest';
// These unit cases exercise the managed worker's input validation. The outer
// connection/session owner is covered by the real PostgreSQL worker suites.
vi.mock('../backend/src/modules/finance/settlement-execution-ownership.js', async original => ({
  ...await original<typeof import('../backend/src/modules/finance/settlement-execution-ownership.js')>(),
  withExecutionOwner: async <T>(_vendorId: string, run: () => Promise<T>) => run(),
}));
import { runAutomaticSettlementApprovalWorker } from '../backend/src/modules/finance/settlement-auto-approval-worker.service.js';

describe('locally callable automatic settlement approval worker', () => {
  it('rejects a missing vendor identity before any database operation', async () => {
    await expect(runAutomaticSettlementApprovalWorker({ vendorId: '' }))
      .rejects.toThrow('requires an exact vendor identity');
  });

  it('rejects a whitespace-altered vendor identity', async () => {
    await expect(runAutomaticSettlementApprovalWorker({ vendorId: ' vendor ' }))
      .rejects.toThrow('requires an exact vendor identity');
  });
});
