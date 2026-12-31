import {describe, expect, it} from 'vite-plus/test';
import {
  assertDatasetWithinLimits,
  buildReportDataset,
  canonicalJson,
  computeContentHash,
  type IBuildDatasetInput,
  type IReportRawExecution,
  type IReportRawTransaction,
} from '../lib/reports/dataset';
import {formatReportMonth, getPreviousMonthPeriod, isPeriodEligible} from '../lib/reports/period';
import {ReportError} from '../lib/reports/types';
import {createPaymentSnapshot} from '../utils/recurringPaymentSnapshot';

const period = getPreviousMonthPeriod(new Date('2026-12-25T12:00:00.000Z'), 'Europe/Berlin');

const baseInput = (): IBuildDatasetInput => ({
  ownerId: 'user-a',
  period,
  language: 'en_US',
  currency: 'EUR',
  timeZone: 'Europe/Berlin',
  transactions: [
    {
      id: 'tx-2',
      ownerId: 'user-a',
      processedAt: '2026-11-20T10:00:00.000Z',
      receiver: 'Store',
      transferAmount: -25.556,
      information: 'Groceries',
      categoryId: '11111111-1111-4111-8111-111111111111',
      category: {name: 'Food'},
      paymentMethodId: '44444444-4444-4444-8444-444444444444',
      paymentMethod: {name: 'Card'},
      attachmentCount: 2,
    },
    {
      id: 'tx-1',
      ownerId: 'user-a',
      processedAt: '2026-11-05T10:00:00.000Z',
      receiver: 'Employer',
      transferAmount: 1000,
      information: null,
      categoryId: '22222222-2222-4222-8222-222222222222',
      category: null,
      paymentMethodId: '55555555-5555-4555-8555-555555555555',
      paymentMethod: {name: 'Bank'},
    },
    {
      id: 'tx-other-owner',
      ownerId: 'user-b',
      processedAt: '2026-11-10T10:00:00.000Z',
      receiver: 'Other',
      transferAmount: -99,
      information: null,
      categoryId: '11111111-1111-4111-8111-111111111111',
      category: {name: 'Food'},
      paymentMethodId: '44444444-4444-4444-8444-444444444444',
      paymentMethod: {name: 'Card'},
    },
    {
      id: 'tx-outside',
      ownerId: 'user-a',
      processedAt: '2026-10-31T22:59:59.000Z',
      receiver: 'Outside',
      transferAmount: -1,
      information: null,
      categoryId: '11111111-1111-4111-8111-111111111111',
      category: {name: 'Food'},
      paymentMethodId: '44444444-4444-4444-8444-444444444444',
      paymentMethod: {name: 'Card'},
    },
  ] as IReportRawTransaction[],
  executions: [
    {
      ownerId: 'user-a',
      transactionId: null,
      scheduledFor: '2026-11-10',
      executedAt: '2026-11-10T08:00:00.000Z',
      content: null,
    },
    {
      ownerId: 'user-a',
      transactionId: 'tx-2',
      scheduledFor: '2026-11-02',
      executedAt: '2026-11-02T08:00:00.000Z',
      content: createPaymentSnapshot(
        {
          ownerId: 'user-a',
          categoryId: '11111111-1111-4111-8111-111111111111',
          paymentMethodId: '66666666-6666-4666-8666-666666666666',
          receiver: 'Rent',
          transferAmount: -500,
          information: 'Monthly',
        },
        '2026-11-02',
      ),
      transactionExists: true,
    },
    {
      ownerId: 'user-a',
      transactionId: null,
      scheduledFor: '2026-11-03',
      executedAt: '2026-11-03T08:00:00.000Z',
      content: createPaymentSnapshot(
        {
          ownerId: 'user-a',
          categoryId: '33333333-3333-4333-8333-333333333333',
          paymentMethodId: '44444444-4444-4444-8444-444444444444',
          receiver: 'Gym',
          transferAmount: -20,
          information: null,
        },
        '2026-11-03',
      ),
    },
    {
      ownerId: 'user-a',
      transactionId: 'tx-outside',
      scheduledFor: '2026-12-01',
      executedAt: '2026-12-01T08:00:00.000Z',
      content: '{}',
      transactionExists: true,
    },
  ] as IReportRawExecution[],
  budgets: [
    {
      id: 'budget-food',
      ownerId: 'user-a',
      name: 'Food budget',
      type: 'i',
      budget: 20,
      categories: [{categoryId: '11111111-1111-4111-8111-111111111111'}],
    },
    {
      id: 'budget-other',
      ownerId: 'user-a',
      name: 'Other budget',
      type: 'e',
      budget: 100,
      categories: [{categoryId: '11111111-1111-4111-8111-111111111111'}],
    },
    {
      id: 'budget-empty',
      ownerId: 'user-a',
      name: 'Empty budget',
      type: 'e',
      budget: 0,
      categories: [],
    },
  ],
  categoryNames: new Map([
    ['11111111-1111-4111-8111-111111111111', 'Food'],
    ['22222222-2222-4222-8222-222222222222', 'Salary'],
  ]),
  paymentMethodNames: new Map([
    ['44444444-4444-4444-8444-444444444444', 'Card'],
    ['55555555-5555-4555-8555-555555555555', 'Bank'],
  ]),
});

describe('report period utilities', () => {
  it('calculates the previous month in the user timezone', () => {
    expect(period).toMatchObject({
      key: '2026-11',
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      from: new Date('2026-10-31T23:00:00.000Z'),
      to: new Date('2026-11-30T22:59:59.999Z'),
    });
    const utc = getPreviousMonthPeriod(new Date('2026-03-01T00:30:00.000Z'), 'UTC');
    expect(utc.key).toBe('2026-02');
    expect(utc.endDate).toBe('2026-02-28');
  });

  it('formats localized month labels and checks opt-in eligibility', () => {
    expect(formatReportMonth('2026-11', 'en_US')).toBe('November 2026');
    expect(formatReportMonth('2026-11', 'de_DE')).toBe('November 2026');
    expect(isPeriodEligible(period, null)).toBe(false);
    expect(isPeriodEligible(period, new Date('2026-12-01T00:00:00.000Z'))).toBe(false);
    expect(isPeriodEligible(period, new Date('2026-11-30T22:59:59.999Z'))).toBe(true);
  });
});

describe('report dataset', () => {
  it('builds owner-scoped deterministic data, totals, statuses and budgets', () => {
    const dataset = buildReportDataset(baseInput());

    expect(dataset.transactions.map(transaction => transaction.id)).toEqual(['tx-1', 'tx-2']);
    expect(dataset.transactions[0]).toMatchObject({
      categoryName: 'Salary',
      paymentMethodName: 'Bank',
      attachmentCount: 0,
      amount: 1000,
    });
    expect(dataset.transactions[1].amount).toBe(-25.56);
    expect(dataset.recurringPayments.map(execution => execution.status)).toEqual([
      'booked',
      'transaction_deleted',
      'legacy',
    ]);
    expect(dataset.recurringPayments[0]).toMatchObject({
      receiver: 'Rent',
      categoryName: 'Food',
      paymentMethodName: null,
      amount: -500,
    });
    expect(dataset.recurringPayments[1]).toMatchObject({
      receiver: 'Gym',
      categoryName: null,
      paymentMethodName: 'Card',
    });
    expect(dataset.categoryTotals).toEqual([
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Food',
        incomeTotal: 0,
        expenseTotal: 25.56,
        netTotal: -25.56,
        transactionCount: 1,
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Salary',
        incomeTotal: 1000,
        expenseTotal: 0,
        netTotal: 1000,
        transactionCount: 1,
      },
    ]);
    expect(dataset.paymentMethodTotals.map(total => total.id)).toEqual([
      '55555555-5555-4555-8555-555555555555',
      '44444444-4444-4444-8444-444444444444',
    ]);
    expect(dataset.overview).toEqual({
      transactionCount: 2,
      incomeTotal: 1000,
      expenseTotal: 25.56,
      netTotal: 974.44,
      executionCount: 3,
      executionTotal: -520,
      budgetCount: 3,
      budgetsOverTarget: 1,
    });
    expect(dataset.budgets.find(budget => budget.id === 'budget-food')).toMatchObject({
      actual: 25.56,
      remaining: -5.56,
      usedPercent: 127.8,
      overBudget: true,
    });
    expect(dataset.budgets.find(budget => budget.id === 'budget-other')).toMatchObject({
      actual: 0,
      remaining: 100,
      overBudget: false,
    });
    expect(dataset.budgets.find(budget => budget.id === 'budget-empty')).toMatchObject({
      actual: 0,
      usedPercent: 0,
      overBudget: false,
    });
  });

  it('normalizes invalid snapshots as legacy and falls back to category IDs', () => {
    const input = baseInput();
    input.executions = [
      {
        ownerId: 'user-a',
        transactionId: null,
        scheduledFor: '2026-11-04',
        executedAt: '2026-11-04T08:00:00.000Z',
        content: 'not-json',
      },
      {
        ownerId: 'user-a',
        transactionId: null,
        scheduledFor: '2026-11-04',
        executedAt: '2026-11-04T09:00:00.000Z',
        content: createPaymentSnapshot(
          {
            ownerId: 'user-a',
            categoryId: '11111111-1111-4111-8111-111111111111',
            paymentMethodId: '44444444-4444-4444-8444-444444444444',
            receiver: 'A',
            transferAmount: 5,
            information: null,
          },
          '2026-11-04',
        ),
      },
    ];
    input.categoryNames = undefined;
    input.paymentMethodNames = undefined;
    const dataset = buildReportDataset(input);
    expect(dataset.recurringPayments.map(execution => execution.status)).toEqual(['legacy', 'transaction_deleted']);
    expect(dataset.transactions[0].categoryName).toBe('22222222-2222-4222-8222-222222222222');
    expect(dataset.transactions[0].paymentMethodName).toBe('55555555-5555-4555-8555-555555555555');
  });

  it('rejects cross-owner relations and mismatched snapshots', () => {
    const input = baseInput();
    input.transactions = [
      {
        ...input.transactions[0],
        category: {name: 'Leaked category', ownerId: 'user-b'},
        paymentMethod: {name: 'Leaked method', ownerId: 'user-b'},
      },
    ];
    input.categoryNames = new Map([['11111111-1111-4111-8111-111111111111', 'Owned category']]);
    input.paymentMethodNames = new Map();
    input.executions = [
      {
        ownerId: 'user-a',
        transactionId: null,
        scheduledFor: '2026-11-04',
        executedAt: '2026-11-04T08:00:00.000Z',
        content: createPaymentSnapshot(
          {
            ownerId: 'user-b',
            categoryId: '11111111-1111-4111-8111-111111111111',
            paymentMethodId: '44444444-4444-4444-8444-444444444444',
            receiver: 'Wrong owner',
            transferAmount: -10,
            information: null,
          },
          '2026-11-04',
        ),
      },
      {
        ownerId: 'user-a',
        transactionId: null,
        scheduledFor: '2026-11-05',
        executedAt: '2026-11-05T08:00:00.000Z',
        content: createPaymentSnapshot(
          {
            ownerId: 'user-a',
            categoryId: '11111111-1111-4111-8111-111111111111',
            paymentMethodId: '44444444-4444-4444-8444-444444444444',
            receiver: 'Wrong date',
            transferAmount: -10,
            information: null,
          },
          '2026-11-06',
        ),
      },
    ];
    input.budgets = [
      {
        id: 'budget-cross-owner',
        ownerId: 'user-a',
        name: 'Cross owner category',
        type: 'i',
        budget: 10,
        categories: [
          {categoryId: '11111111-1111-4111-8111-111111111111'},
          {categoryId: '33333333-3333-4333-8333-333333333333'},
        ],
      },
    ];

    const dataset = buildReportDataset(input);
    expect(dataset.transactions[0]).toMatchObject({
      categoryName: 'Owned category',
      paymentMethodName: '44444444-4444-4444-8444-444444444444',
    });
    expect(dataset.recurringPayments.map(execution => execution.status)).toEqual(['legacy', 'legacy']);
    expect(dataset.recurringPayments.every(execution => execution.receiver === null)).toBe(true);
    expect(dataset.budgets[0].categoryIds).toEqual(['11111111-1111-4111-8111-111111111111']);
  });

  it('orders identical-timestamp executions by visible fields without exposing raw identity', () => {
    const makeExecution = (receiver: string, recurringPaymentId: string, contentHash: string): IReportRawExecution => ({
      ownerId: 'user-a',
      recurringPaymentId,
      contentHash,
      transactionId: null,
      scheduledFor: '2026-11-10',
      executedAt: '2026-11-10T08:00:00.000Z',
      content: createPaymentSnapshot(
        {
          ownerId: 'user-a',
          categoryId: '11111111-1111-4111-8111-111111111111',
          paymentMethodId: '44444444-4444-4444-8444-444444444444',
          receiver,
          transferAmount: -10,
          information: null,
        },
        '2026-11-10',
      ),
    });
    const first = baseInput();
    first.executions = [makeExecution('Alpha', 'rp-1', 'hash-1'), makeExecution('Beta', 'rp-2', 'hash-2')];
    const second = baseInput();
    second.executions = [makeExecution('Beta', 'rp-9', 'hash-9'), makeExecution('Alpha', 'rp-8', 'hash-8')];
    const firstDataset = buildReportDataset(first);
    const secondDataset = buildReportDataset(second);
    expect(firstDataset.recurringPayments.map(execution => execution.receiver)).toEqual(['Alpha', 'Beta']);
    expect(secondDataset.recurringPayments.map(execution => execution.receiver)).toEqual(['Alpha', 'Beta']);
    expect(firstDataset.recurringPayments.every(execution => !('identity' in execution))).toBe(true);
    expect(computeContentHash(firstDataset)).toBe(computeContentHash(secondDataset));
  });

  it('produces canonical hashes independent of key order and enforces limits', () => {
    const dataset = buildReportDataset(baseInput());
    expect(canonicalJson({b: 1, a: {d: [2, {z: 1, y: 2}]}})).toBe('{"a":{"d":[2,{"y":2,"z":1}]},"b":1}');
    expect(canonicalJson(null)).toBe('null');
    expect(computeContentHash(dataset)).toBe(computeContentHash(JSON.parse(JSON.stringify(dataset))));
    expect(computeContentHash({...dataset, language: 'de_DE'})).not.toBe(computeContentHash(dataset));
    expect(() =>
      assertDatasetWithinLimits(dataset, {maxTransactions: 2, maxExecutions: 3, maxWorkbookBytes: 100}),
    ).not.toThrow();
    expect(() =>
      assertDatasetWithinLimits(dataset, {maxTransactions: 1, maxExecutions: 3, maxWorkbookBytes: 100}),
    ).toThrow(ReportError);
    expect(() =>
      assertDatasetWithinLimits(dataset, {maxTransactions: 2, maxExecutions: 2, maxWorkbookBytes: 100}),
    ).toThrow(ReportError);
  });
});
