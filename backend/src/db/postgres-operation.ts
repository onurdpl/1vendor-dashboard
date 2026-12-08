import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
const require = createRequire(import.meta.url);
export const POSTGRES_AUTHORITY_RUNTIME = Object.freeze({ client: require('@prisma/client/package.json').version as string,
  adapter: JSON.parse(readFileSync(resolve(dirname(require.resolve('@prisma/adapter-pg')), '../package.json'), 'utf8')).version as string,
  pg: require('pg/package.json').version as string });

export type OperationIdentity = {
  owner: 'settlement-approval' | 'ordinary-payout' | 'diagnostic' | 'vendor-password-reset';
  operationId: string; vendorId?: string; attemptId?: string;
};
type Observation = { sqlState: string | null; phase: 'STATEMENT' | 'COMMIT' | 'ROLLBACK' | 'BEGIN'; serverError: boolean };
export const REPLACEMENT_BRIDGE_HELPER = 'replacement-late-refund-fresh-bridge' as const;
type Helper = { id: string; name: typeof REPLACEMENT_BRIDGE_HELPER; executionId: string; mainTransactionId: string;
  transactionIds: string[]; status: 'RUNNING' | 'SUCCEEDED' | 'REJECTED'; closed: boolean; rejection?: object };
type Transaction = { id: string; connectionId: string; context: Context; helperId?: string; observations: Observation[];
  status: 'OPEN' | 'COMMITTED' | 'ROLLED_BACK' | 'COMMIT_ABORTED' | 'UNRESOLVED'; valid: boolean };
type Context = { identity: OperationIdentity; executionId: string; transactions: Transaction[]; helpers: Helper[]; closed: boolean; valid: boolean };
export type OperationReport = { identity: OperationIdentity; executionId: string; rejected: boolean;
  valid: boolean; transactions: Array<Omit<Transaction, 'context'>>;
  helpers: Array<Omit<Helper, 'rejection'> & { sameRejectionObject: boolean }> };
const local = new AsyncLocalStorage<{ root: Context; helper?: Helper }>();
const reports = new WeakMap<object, OperationReport>();

/** Read-only evidence for the exact rejected object; never inspects Prisma metadata. */
export function postgresOperationReport(error: unknown): OperationReport | null {
  const report = error !== null && typeof error === 'object' ? reports.get(error) : undefined;
  return report ? structuredClone(report) : null;
}
export function confirmedPostgresAbort(error: unknown, owner: OperationIdentity['owner']) {
  const report = postgresOperationReport(error);
  const main = report?.transactions[0];
  if (POSTGRES_AUTHORITY_RUNTIME.client !== '7.10.1' || POSTGRES_AUTHORITY_RUNTIME.adapter !== '7.10.1' || POSTGRES_AUTHORITY_RUNTIME.pg !== '8.16.3' ||
      !report?.rejected || !report.valid || report.identity.owner !== owner || !main?.valid ||
      !['ROLLED_BACK', 'COMMIT_ABORTED'].includes(main.status)) return null;
  const aborts = main.observations.filter(o => o.serverError && (o.sqlState === '40001' || o.sqlState === '40P01') &&
    (o.phase === 'STATEMENT' || o.phase === 'COMMIT'));
  // Cleanup, transport, or an additional unrelated failure never becomes an abort grant.
  if (aborts.length === 1 && !main.observations.some(o => o !== aborts[0] && o.sqlState !== '25P02')) {
    return { ...aborts[0], identity: report.identity, executionId: report.executionId,
      transactionId: main.id, connectionId: main.connectionId, closure: main.status, helper: undefined };
  }
  // Only this existing, source-verified read-only dependency can compose a grant.
  // Shared context or child rollback alone is insufficient: the SAME rejected object
  // must escape the complete helper transaction and complete canonical owner.
  if (owner !== 'settlement-approval' || main.status !== 'ROLLED_BACK' || main.observations.length || main.helperId ||
      report.helpers.length !== 1 || report.transactions.length !== 2) return null;
  const helper = report.helpers[0];
  const child = report.transactions.find(t => t.id === helper.transactionIds[0]);
  if (helper.name !== REPLACEMENT_BRIDGE_HELPER || !helper.closed || helper.status !== 'REJECTED' || !helper.sameRejectionObject ||
      helper.executionId !== report.executionId || helper.mainTransactionId !== main.id || helper.transactionIds.length !== 1 ||
      !child?.valid || child.helperId !== helper.id || child.connectionId === main.connectionId ||
      child.status !== 'ROLLED_BACK') return null;
  const cause = child.observations.filter(o => o.serverError && o.sqlState === '40001' &&
    o.phase === 'STATEMENT');
  if (cause.length !== 1 || child.observations.some(o => o !== cause[0] && o.sqlState !== '25P02')) return null;
  return { ...cause[0], identity: report.identity, executionId: report.executionId,
    transactionId: child.id, connectionId: child.connectionId, closure: child.status,
    helper: { id: helper.id, name: helper.name, executionId: helper.executionId,
      outerTransactionId: main.id, outerConnectionId: main.connectionId, outerClosure: 'ROLLED_BACK' as const,
      causalAssociation: 'EXACT_HELPER_REJECTION_OBJECT' as const, durableEffects: 'READ_ONLY_EXISTING_BRIDGE' as const } };
}

/** Attribution only: same existing independent transaction, SQL and return/error. */
export async function observeReplacementBridge<T>(operation: () => Promise<T>): Promise<T> {
  const parent = local.getStore();
  if (!parent || parent.root.closed) return operation();
  const root = parent.root, main = root.transactions[0];
  if (parent.helper || root.identity.owner !== 'settlement-approval' || !main?.valid || main.status !== 'OPEN' || root.helpers.length) {
    root.valid = false; return operation();
  }
  const helper: Helper = { id: randomUUID(), name: REPLACEMENT_BRIDGE_HELPER, executionId: root.executionId,
    mainTransactionId: main.id, transactionIds: [], status: 'RUNNING', closed: false };
  root.helpers.push(helper);
  return local.run({ root, helper }, async () => {
    try { const result = await operation(); helper.status = 'SUCCEEDED'; return result; }
    catch (error) { helper.status = 'REJECTED'; if (error !== null && typeof error === 'object') helper.rejection = error; throw error; }
    finally { helper.closed = true; }
  });
}

/** Surround the COMPLETE awaited owner; a query observation alone grants nothing. */
export async function observePostgresOperation<T>(identity: OperationIdentity, operation: () => Promise<T>): Promise<T> {
  const context: Context = { identity: { ...identity }, executionId: randomUUID(), transactions: [], helpers: [], closed: false, valid: true };
  return local.run({ root: context }, async () => {
    try { return await operation(); }
    catch (error) {
      if (error !== null && typeof error === 'object') reports.set(error, {
        identity: context.identity, executionId: context.executionId, rejected: true, valid: context.valid,
        helpers: context.helpers.map(({ rejection, ...helper }) => ({ ...helper, transactionIds: [...helper.transactionIds],
          sameRejectionObject: rejection === error })),
        transactions: context.transactions.map(({ context: _context, ...transaction }) => ({ ...transaction,
          observations: transaction.observations.map(o => ({ ...o })) })),
      });
      throw error;
    } finally { context.closed = true; }
  });
}

/** Explicit Client constructor selected by pg.Pool; no global or dependency patch. */
export class ObservedPostgresClient extends pg.Client {
  private readonly observationConnectionId = randomUUID();
  private observationTransaction: Transaction | null = null;

  override query(...incoming: any[]): any {
    const args = [...incoming];
    const scope = local.getStore();
    const context = scope?.root;
    const config = args[0];
    const text = typeof config === 'string' ? config : config?.text;
    // Streaming/custom Query objects are delegated intact, but cannot provide authority.
    if (typeof text !== 'string' || typeof config?.submit === 'function') {
      if (context) context.valid = false;
      return (super.query as (...a: any[]) => any)(...args);
    }
    const command = text.trim().replace(/;$/, '').toUpperCase();
    const phase: Observation['phase'] = command === 'COMMIT' ? 'COMMIT' : command === 'ROLLBACK' ? 'ROLLBACK' :
      command === 'BEGIN' || command === 'START TRANSACTION' ? 'BEGIN' : 'STATEMENT';
    if (phase === 'BEGIN') {
      if (this.observationTransaction) this.observationTransaction.valid = false;
      this.observationTransaction = context && !context.closed ? {
        id: randomUUID(), connectionId: this.observationConnectionId, context, helperId: scope?.helper?.id,
        observations: [], status: 'OPEN', valid: true,
      } : null;
      if (this.observationTransaction) {
        if (context!.transactions.length >= 16) context!.valid = false;
        else { context!.transactions.push(this.observationTransaction); scope?.helper?.transactionIds.push(this.observationTransaction.id); }
      }
    }
    const transaction = this.observationTransaction;
    if (transaction && (transaction.context !== context || context?.closed || transaction.helperId !== scope?.helper?.id || scope?.helper?.closed)) transaction.valid = false;
    const complete = (error?: unknown) => {
      if (!transaction) return;
      if (error) {
        if (transaction.observations.length < 16) transaction.observations.push({
          serverError: error instanceof pg.DatabaseError,
          sqlState: error instanceof pg.DatabaseError ? error.code ?? null : null, phase,
        });
        else transaction.valid = false;
        if (phase === 'COMMIT') {
          transaction.status = error instanceof pg.DatabaseError && ['40001', '40P01'].includes(error.code ?? '')
            ? 'COMMIT_ABORTED' : 'UNRESOLVED';
          this.observationTransaction = null;
        } else if (phase === 'ROLLBACK' || phase === 'BEGIN') {
          transaction.status = 'UNRESOLVED'; this.observationTransaction = null;
        }
      } else if (phase === 'COMMIT' || phase === 'ROLLBACK') {
        transaction.status = phase === 'COMMIT' ? 'COMMITTED' : 'ROLLED_BACK';
        this.observationTransaction = null;
      }
    };
    let callbackIndex = typeof args[2] === 'function' ? 2 : typeof args[1] === 'function' ? 1 : -1;
    if (callbackIndex >= 0) {
      const callback = args[callbackIndex];
      args[callbackIndex] = function (this: unknown, error: unknown, result: unknown) {
        complete(error); return callback.call(this, error, result);
      };
    } else if (config && typeof config === 'object' && typeof config.callback === 'function') {
      const callback = config.callback;
      args[0] = { ...config, callback: function (this: unknown, error: unknown, result: unknown) {
        complete(error); return callback.call(this, error, result);
      } };
      callbackIndex = 0;
    }
    try {
      const result = (super.query as (...a: any[]) => any)(...args);
      if (callbackIndex >= 0 || !result || typeof result.then !== 'function') return result;
      return result.then((value: unknown) => { complete(); return value; }, (error: unknown) => { complete(error); throw error; });
    } catch (error) { complete(error); throw error; }
  }
}

export function createObservedPostgresPool(config: pg.PoolConfig): pg.Pool {
  return new pg.Pool({ ...config, Client: ObservedPostgresClient } as pg.PoolConfig);
}
