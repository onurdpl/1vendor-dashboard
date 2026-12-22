import '@testing-library/jest-dom/vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// PostgreSQL concurrency fixtures publish evidence even in the default CI
// invocation. Keep explicit campaign destinations, otherwise use task-local
// files rather than failing before a transaction barrier can be announced.
if (process.env.TEST_DATABASE_URL) {
  const directory = mkdtempSync(path.join(tmpdir(), 'finance-ci-test-evidence-'));
  for (const key of ['CORRECTION_LIFECYCLE_EVIDENCE', 'COMBINED_WRITER_EVIDENCE', 'R1_LIFECYCLE_EVIDENCE', 'HOLD_LIFECYCLE_EVIDENCE', 'SETTLEMENT_MONETARY_EVIDENCE']) {
    process.env[key] ??= path.join(directory, `${key}.jsonl`);
  }
}

const storageState = new Map<string, string>();

const localStorageMock = {
  getItem(key: string) {
    return storageState.has(key) ? storageState.get(key)! : null;
  },
  setItem(key: string, value: string) {
    storageState.set(key, value);
  },
  removeItem(key: string) {
    storageState.delete(key);
  },
  clear() {
    storageState.clear();
  },
};

Object.defineProperty(window, 'localStorage', {
  value: localStorageMock,
  configurable: true,
});
