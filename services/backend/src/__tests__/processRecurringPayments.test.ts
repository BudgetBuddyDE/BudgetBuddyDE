import {afterEach, beforeEach, describe, expect, it, vi} from 'vite-plus/test';

const {findMany, createTransaction, info, error, invalidateUserCaches} = vi.hoisted(() => ({
  findMany: vi.fn(),
  createTransaction: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
  invalidateUserCaches: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../db', () => ({
  db: {query: {recurringPayments: {findMany}}},
}));

vi.mock('../utils/executeScheduledRecurringPayment', () => ({
  executeScheduledRecurringPayment: createTransaction,
}));

vi.mock('../lib', () => ({logger: {child: () => ({info, error, debug: vi.fn()})}}));
vi.mock('../middleware/cache.middleware', () => ({invalidateUserCaches}));

import {processRecurringPayments} from '../jobs/processRecurringPayments';

describe('processRecurringPayments', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-08-28T12:00:00.000Z'));
    vi.resetAllMocks();
    invalidateUserCaches.mockResolvedValue(undefined);
    createTransaction.mockResolvedValue({status: 'created', transaction: {id: 'transaction'}});
  });

  afterEach(async () => {
    await vi.runAllTimersAsync();
    vi.useRealTimers();
  });

  it('executes only plans occurring on today in the configured timezone', async () => {
    const daily = {id: 'daily', ownerId: 'user-1', executionPlan: 'daily', startsOn: '2026-08-01'};
    const weeklyDue = {id: 'weekly-due', ownerId: 'user-1', executionPlan: 'weekly', startsOn: '2026-08-21'};
    const weeklyNotDue = {id: 'weekly-not-due', ownerId: 'user-1', executionPlan: 'weekly', startsOn: '2026-08-22'};
    findMany.mockResolvedValue([daily, weeklyDue, weeklyNotDue]);

    await processRecurringPayments();

    expect(createTransaction).toHaveBeenCalledTimes(2);
    expect(createTransaction.mock.calls.map(([payment]) => payment.id)).toEqual(['daily', 'weekly-due']);
    expect(createTransaction).toHaveBeenCalledWith(daily, '2026-08-28', expect.any(Date));
    expect(info).toHaveBeenCalledWith('Recurring payments due', {dueCount: 2});
  });

  it('does not create a catch-up transaction when no candidate is due', async () => {
    findMany.mockResolvedValue([{id: 'weekly', ownerId: 'user-1', executionPlan: 'weekly', startsOn: '2026-08-27'}]);

    await processRecurringPayments();

    expect(createTransaction).not.toHaveBeenCalled();
  });

  it('passes changed payments to the content-aware executor on every run', async () => {
    const payment = {
      id: 'daily',
      ownerId: 'user-1',
      executionPlan: 'daily',
      startsOn: '2026-08-01',
      transferAmount: -100,
    };
    findMany.mockResolvedValue([payment]);
    createTransaction.mockResolvedValueOnce({status: 'skipped'});
    await processRecurringPayments();
    const changed = {...payment, transferAmount: -120};
    findMany.mockResolvedValue([changed]);
    await processRecurringPayments();
    expect(createTransaction).toHaveBeenCalledTimes(2);
    expect(createTransaction).toHaveBeenLastCalledWith(changed, '2026-08-28', expect.any(Date));
    expect(invalidateUserCaches).toHaveBeenCalledTimes(1);
  });

  it('preserves monthly anchor days when February clamps a month-end occurrence', async () => {
    vi.setSystemTime(new Date('2026-02-28T12:00:00Z'));
    const payment = {id: 'month-end', ownerId: 'user-1', executionPlan: 'monthly', startsOn: '2026-01-31'};
    findMany.mockResolvedValue([payment]);

    await processRecurringPayments();

    expect(createTransaction).toHaveBeenCalledWith(payment, '2026-02-28', expect.any(Date));
    createTransaction.mockClear();
    vi.setSystemTime(new Date('2026-03-28T12:00:00Z'));
    await processRecurringPayments();
    expect(createTransaction).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-03-31T12:00:00Z'));
    await processRecurringPayments();
    expect(createTransaction).toHaveBeenCalledWith(payment, '2026-03-31', expect.any(Date));
  });

  it('invalidates affected owner caches after successful processing', async () => {
    findMany.mockResolvedValueOnce([
      {id: 'daily-a', ownerId: 'user-a', executionPlan: 'daily', startsOn: '2026-08-01'},
      {id: 'daily-b', ownerId: 'user-a', executionPlan: 'daily', startsOn: '2026-08-01'},
      {id: 'daily-c', ownerId: 'user-b', executionPlan: 'daily', startsOn: '2026-08-01'},
    ]);

    await processRecurringPayments();

    expect(invalidateUserCaches).toHaveBeenCalledTimes(2);
    expect(invalidateUserCaches).toHaveBeenCalledWith('user-a', [
      '/api/transaction',
      '/api/budget',
      '/api/insights',
      '/api/category',
    ]);
    expect(invalidateUserCaches).toHaveBeenCalledWith('user-b', [
      '/api/transaction',
      '/api/budget',
      '/api/insights',
      '/api/category',
    ]);
  });

  it('logs candidate query failures without rejecting the job', async () => {
    const databaseError = new Error('database unavailable');
    findMany.mockRejectedValueOnce(databaseError);

    await expect(processRecurringPayments()).resolves.toBeUndefined();

    expect(createTransaction).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('Error processing recurring payments', databaseError);
  });

  it('counts already executed occurrences as skipped without invalidating caches', async () => {
    findMany.mockResolvedValue([{id: 'daily', ownerId: 'user-1', executionPlan: 'daily', startsOn: '2026-08-01'}]);
    createTransaction.mockResolvedValue({status: 'skipped'});

    await processRecurringPayments();

    expect(invalidateUserCaches).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenLastCalledWith('Recurring payments completed', {
      scheduledFor: '2026-08-28',
      processedCount: 0,
      skippedCount: 1,
      failedCount: 0,
    });
  });

  it('invalidates only owners with newly created transactions in a mixed batch', async () => {
    findMany.mockResolvedValue([
      {id: 'daily-a', ownerId: 'user-a', executionPlan: 'daily', startsOn: '2026-08-01'},
      {id: 'daily-b', ownerId: 'user-b', executionPlan: 'daily', startsOn: '2026-08-01'},
      {id: 'daily-c', ownerId: 'user-c', executionPlan: 'daily', startsOn: '2026-08-01'},
    ]);
    createTransaction.mockResolvedValueOnce({status: 'skipped'});
    createTransaction.mockRejectedValueOnce(new Error('insert failed'));

    await processRecurringPayments();

    expect(invalidateUserCaches).toHaveBeenCalledTimes(1);
    expect(invalidateUserCaches).toHaveBeenCalledWith('user-c', [
      '/api/transaction',
      '/api/budget',
      '/api/insights',
      '/api/category',
    ]);
    expect(info).toHaveBeenLastCalledWith(expect.any(String), {
      scheduledFor: '2026-08-28',
      processedCount: 1,
      skippedCount: 1,
      failedCount: 1,
    });
  });

  it('limits concurrent recurring payment processing to one batch', async () => {
    const payments = Array.from({length: 25}, (_, index) => ({
      id: `daily-${index}`,
      executionPlan: 'daily',
      startsOn: '2026-08-01',
    }));
    let active = 0;
    let maximumActive = 0;
    findMany.mockResolvedValueOnce(payments);
    createTransaction.mockImplementation(async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await Promise.resolve();
      active -= 1;
      return {status: 'created', transaction: {id: 'transaction'}};
    });

    await processRecurringPayments();

    expect(maximumActive).toBe(10);
    expect(createTransaction).toHaveBeenCalledTimes(25);
  });

  it('continues with later payments when one payment fails', async () => {
    const payments = Array.from({length: 11}, (_, index) => ({
      id: `daily-${index}`,
      executionPlan: 'daily',
      startsOn: '2026-08-01',
    }));
    findMany.mockResolvedValueOnce(payments);
    createTransaction.mockRejectedValueOnce(new Error('insert failed'));

    await processRecurringPayments();

    expect(createTransaction).toHaveBeenCalledTimes(11);
    expect(error).toHaveBeenCalledWith('Failed to process recurring payment', expect.any(Error), {
      scheduledFor: '2026-08-28',
    });
  });
});
