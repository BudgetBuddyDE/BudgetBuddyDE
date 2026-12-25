import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {db, dbQuery} from './mocks/db';
import {loadBatchSourceData, loadReportDatasets} from '../lib/reports/dataset';
import {getPreviousMonthPeriod} from '../lib/reports/period';
import {createPaymentSnapshot} from '../utils/recurringPaymentSnapshot';

const period = getPreviousMonthPeriod(new Date('2026-12-25T12:00:00.000Z'), 'Europe/Berlin');
const limits = {maxTransactions: 10, maxExecutions: 10};

function selectChain(rows: unknown[]) {
  const chain: Record<string, any> = {};
  for (const method of ['from', 'innerJoin', 'where', 'groupBy']) {
    chain[method] = vi.fn(() => chain);
  }
  chain.groupBy = vi.fn(async () => rows);
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(rows).then(resolve, reject);
  return chain;
}

describe('report dataset loader', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns empty source data without querying for an empty batch', async () => {
    const result = await loadBatchSourceData([], limits);
    expect(result.transactions).toEqual([]);
    expect(result.failures.size).toBe(0);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(dbQuery.transactions.findMany).not.toHaveBeenCalled();
  });

  it('loads set-based rows, attaches counts and resolves current names', async () => {
    const users = [
      {
        ownerId: 'user-a',
        language: 'en_US',
        currency: 'EUR',
        timeZone: 'Europe/Berlin',
        period,
      },
      {
        ownerId: 'user-b',
        language: 'de_DE',
        currency: 'USD',
        timeZone: 'America/New_York',
        period: getPreviousMonthPeriod(new Date('2026-12-25T12:00:00.000Z'), 'America/New_York'),
      },
    ];
    const snapshot = createPaymentSnapshot(
      {
        ownerId: 'user-a',
        categoryId: '77777777-7777-4777-8777-777777777777',
        paymentMethodId: '88888888-8888-4888-8888-888888888888',
        receiver: 'Rent',
        transferAmount: -500,
        information: null,
      },
      '2026-11-02',
    );
    db.select
      .mockReturnValueOnce(selectChain([{ownerId: 'user-a', count: '1'}]) as never)
      .mockReturnValueOnce(selectChain([{ownerId: 'user-a', count: '2'}]) as never)
      .mockReturnValueOnce(
        selectChain([
          {transactionId: 'tx-a', ownerId: 'user-a', count: '3'},
          {transactionId: 'tx-a', ownerId: 'user-b', count: '5'},
          {transactionId: null, ownerId: 'user-a', count: '1'},
        ]) as never,
      )
      .mockReturnValueOnce(selectChain([{id: 'tx-a', ownerId: 'user-a'}]) as never);
    dbQuery.transactions.findMany.mockResolvedValueOnce([
      {
        id: 'tx-a',
        ownerId: 'user-a',
        processedAt: new Date('2026-11-10T10:00:00.000Z'),
        receiver: 'Shop',
        transferAmount: -10,
        information: null,
        categoryId: '77777777-7777-4777-8777-777777777777',
        category: {name: 'Stale', ownerId: 'user-b'},
        paymentMethodId: '88888888-8888-4888-8888-888888888888',
        paymentMethod: {name: 'Stale', ownerId: 'user-b'},
      },
      {
        id: 'tx-b',
        ownerId: 'user-b',
        processedAt: new Date('2026-11-10T10:00:00.000Z'),
        receiver: 'Shop B',
        transferAmount: -20,
        information: null,
        categoryId: 'cat-b',
        category: {name: 'Essen'},
        paymentMethodId: 'pm-b',
        paymentMethod: {name: 'Bargeld'},
      },
    ]);
    dbQuery.recurringPaymentExecutions.findMany.mockResolvedValueOnce([
      {
        ownerId: 'user-a',
        recurringPaymentId: 'rp-a',
        contentHash: 'hash-a',
        transactionId: 'tx-a',
        scheduledFor: '2026-11-02',
        executedAt: new Date('2026-11-02T08:00:00.000Z'),
        content: snapshot,
        transaction: {id: 'tx-a'},
      },
      {
        ownerId: 'user-a',
        recurringPaymentId: 'rp-b',
        contentHash: 'hash-b',
        transactionId: null,
        scheduledFor: '2026-11-03',
        executedAt: new Date('2026-11-03T08:00:00.000Z'),
        content: null,
        transaction: null,
      },
    ]);
    dbQuery.budgets.findMany.mockResolvedValueOnce([
      {
        id: 'budget-a',
        ownerId: 'user-a',
        name: 'Food',
        type: 'i',
        budget: 100,
        categories: [{budgetId: 'budget-a', categoryId: '77777777-7777-4777-8777-777777777777'}],
      },
    ]);
    dbQuery.categories.findMany.mockResolvedValueOnce([
      {id: '77777777-7777-4777-8777-777777777777', ownerId: 'user-a', name: 'Food'},
      {id: 'cat-b', ownerId: 'user-b', name: 'Essen'},
    ]);
    dbQuery.paymentMethods.findMany.mockResolvedValueOnce([
      {id: '88888888-8888-4888-8888-888888888888', ownerId: 'user-a', name: 'Card'},
      {id: 'pm-b', ownerId: 'user-b', name: 'Bargeld'},
    ]);

    const result = await loadReportDatasets(users, limits);
    const a = result.datasets.get('user-a')!;
    expect(result.failures.size).toBe(0);
    expect(db.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'repeatable read',
      accessMode: 'read only',
    });
    expect(dbQuery.transactions.findMany.mock.calls[0][0].with).toBeUndefined();
    expect(dbQuery.recurringPaymentExecutions.findMany.mock.calls[0][0].with).toBeUndefined();
    expect(a.transactions).toHaveLength(1);
    expect(a.transactions[0]).toMatchObject({id: 'tx-a', attachmentCount: 3, categoryName: 'Food'});
    expect(a.recurringPayments[0]).toMatchObject({status: 'booked', receiver: 'Rent', categoryName: 'Food'});
    expect(a.recurringPayments[1]).toMatchObject({status: 'legacy'});
    expect(a.recurringPayments.every(execution => !('identity' in execution))).toBe(true);
    expect(a.budgets[0]).toMatchObject({id: 'budget-a', target: 100});
    const b = result.datasets.get('user-b')!;
    expect(b.transactions[0]).toMatchObject({id: 'tx-b', categoryName: 'Essen', paymentMethodName: 'Bargeld'});
    expect(b.language).toBe('de_DE');
    expect(b.recurringPayments).toEqual([]);
  });

  it('does not trust cross-owner transaction relations or mismatched snapshots', async () => {
    const users = [{ownerId: 'user-a', language: 'en_US', currency: 'EUR', timeZone: 'Europe/Berlin', period}];
    const validSnapshot = createPaymentSnapshot(
      {
        ownerId: 'user-a',
        categoryId: '77777777-7777-4777-8777-777777777777',
        paymentMethodId: '88888888-8888-4888-8888-888888888888',
        receiver: 'Rent',
        transferAmount: -500,
        information: null,
      },
      '2026-11-02',
    );
    const mismatchedSnapshot = createPaymentSnapshot(
      {
        ownerId: 'user-a',
        categoryId: '77777777-7777-4777-8777-777777777777',
        paymentMethodId: '88888888-8888-4888-8888-888888888888',
        receiver: 'Mismatched',
        transferAmount: -10,
        information: null,
      },
      '2026-11-04',
    );
    db.select
      .mockReturnValueOnce(selectChain([{ownerId: 'user-a', count: '1'}]) as never)
      .mockReturnValueOnce(selectChain([{ownerId: 'user-a', count: '2'}]) as never)
      .mockReturnValueOnce(selectChain([]) as never)
      .mockReturnValueOnce(selectChain([{id: 'tx-other-owner', ownerId: 'user-b'}]) as never);
    dbQuery.transactions.findMany.mockResolvedValueOnce([]);
    dbQuery.recurringPaymentExecutions.findMany.mockResolvedValueOnce([
      {
        ownerId: 'user-a',
        transactionId: 'tx-other-owner',
        scheduledFor: '2026-11-02',
        executedAt: new Date('2026-11-02T08:00:00.000Z'),
        content: validSnapshot,
      },
      {
        ownerId: 'user-a',
        transactionId: null,
        scheduledFor: '2026-11-03',
        executedAt: new Date('2026-11-03T08:00:00.000Z'),
        content: mismatchedSnapshot,
      },
    ]);
    dbQuery.budgets.findMany.mockResolvedValueOnce([]);
    dbQuery.categories.findMany.mockResolvedValueOnce([]);
    dbQuery.paymentMethods.findMany.mockResolvedValueOnce([]);

    const result = await loadReportDatasets(users, limits);
    const dataset = result.datasets.get('user-a')!;
    expect(dataset.recurringPayments[0]).toMatchObject({status: 'transaction_deleted'});
    expect(dataset.recurringPayments[1]).toMatchObject({status: 'legacy', receiver: null});
  });

  it('fails oversized owners during the count preflight without loading their rows', async () => {
    const users = [
      {ownerId: 'user-a', language: 'en_US', currency: 'EUR', timeZone: 'Europe/Berlin', period},
      {ownerId: 'user-b', language: 'en_US', currency: 'EUR', timeZone: 'Europe/Berlin', period},
      {ownerId: 'user-c', language: 'en_US', currency: 'EUR', timeZone: 'Europe/Berlin', period},
    ];
    db.select
      .mockReturnValueOnce(
        selectChain([
          {ownerId: 'user-a', count: '11'},
          {ownerId: 'user-b', count: '2'},
        ]) as never,
      )
      .mockReturnValueOnce(
        selectChain([
          {ownerId: 'user-b', count: '2'},
          {ownerId: 'user-c', count: '11'},
        ]) as never,
      )
      .mockReturnValueOnce(selectChain([]) as never);
    dbQuery.transactions.findMany.mockResolvedValueOnce([]);
    dbQuery.recurringPaymentExecutions.findMany.mockResolvedValueOnce([]);
    dbQuery.budgets.findMany.mockResolvedValueOnce([]);
    dbQuery.categories.findMany.mockResolvedValueOnce([]);
    dbQuery.paymentMethods.findMany.mockResolvedValueOnce([]);

    const result = await loadReportDatasets(users, limits);

    expect(result.failures.get('user-a')).toBe('TRANSACTION_LIMIT_EXCEEDED');
    expect(result.failures.get('user-c')).toBe('EXECUTION_LIMIT_EXCEEDED');
    expect(result.failures.has('user-b')).toBe(false);
    expect(result.datasets.has('user-b')).toBe(true);
    const transactionWhere = dbQuery.transactions.findMany.mock.calls[0][0].where;
    expect(transactionWhere).toBeDefined();
  });
});
