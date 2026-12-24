import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {db, dbQuery} from './mocks/db';
import {loadBatchSourceData, loadReportDatasets} from '../lib/reports/dataset';
import {getPreviousMonthPeriod} from '../lib/reports/period';
import {createPaymentSnapshot} from '../utils/recurringPaymentSnapshot';

const period = getPreviousMonthPeriod(new Date('2026-12-25T12:00:00.000Z'), 'Europe/Berlin');

function attachmentChain(rows: unknown[]) {
  const chain: Record<string, any> = {};
  for (const method of ['from', 'innerJoin', 'innerJoin', 'where', 'groupBy']) {
    chain[method] = vi.fn(() => chain);
  }
  chain.groupBy = vi.fn(async () => rows);
  return chain;
}

describe('report dataset loader', () => {
  beforeEach(() => vi.clearAllMocks());

  it('returns empty source data without querying for an empty batch', async () => {
    const result = await loadBatchSourceData([]);
    expect(result.transactions).toEqual([]);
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
    dbQuery.transactions.findMany.mockResolvedValueOnce([
      {
        id: 'tx-a',
        ownerId: 'user-a',
        processedAt: new Date('2026-11-10T10:00:00.000Z'),
        receiver: 'Shop',
        transferAmount: -10,
        information: null,
        categoryId: '77777777-7777-4777-8777-777777777777',
        category: {name: 'Food'},
        paymentMethodId: '88888888-8888-4888-8888-888888888888',
        paymentMethod: {name: 'Card'},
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
        transactionId: 'tx-a',
        scheduledFor: '2026-11-02',
        executedAt: new Date('2026-11-02T08:00:00.000Z'),
        content: snapshot,
        transaction: {id: 'tx-a'},
      },
      {
        ownerId: 'user-a',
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
    db.select.mockReturnValueOnce(
      attachmentChain([
        {transactionId: 'tx-a', ownerId: 'user-a', count: '3'},
        {transactionId: null, ownerId: 'user-a', count: '1'},
      ]) as never,
    );

    const datasets = await loadReportDatasets(users);
    const a = datasets.get('user-a')!;
    expect(a.transactions).toHaveLength(1);
    expect(a.transactions[0]).toMatchObject({id: 'tx-a', attachmentCount: 3, categoryName: 'Food'});
    expect(a.recurringPayments[0]).toMatchObject({status: 'booked', receiver: 'Rent', categoryName: 'Food'});
    expect(a.recurringPayments[1]).toMatchObject({status: 'legacy'});
    expect(a.budgets[0]).toMatchObject({id: 'budget-a', target: 100});
    const b = datasets.get('user-b')!;
    expect(b.transactions[0]).toMatchObject({id: 'tx-b', categoryName: 'Essen', paymentMethodName: 'Bargeld'});
    expect(b.language).toBe('de_DE');
    expect(b.recurringPayments).toEqual([]);
  });
});
