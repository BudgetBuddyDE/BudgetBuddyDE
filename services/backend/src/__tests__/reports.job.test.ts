import {createHash} from 'node:crypto';
import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';

const mocks = vi.hoisted(() => ({
  config: {
    reports: {
      enabled: true,
      from: 'Reports <reports@example.test>',
      unsubscribeSecret: 'secret' as string | undefined,
      maxTransactions: 100,
      maxExecutions: 100,
      maxWorkbookBytes: 1000,
      userBatchSize: 2,
      dataConcurrency: 2,
      workbookConcurrency: 1,
      deliveryConcurrency: 2,
      leaseTimeoutMinutes: 15,
      workerPoolSize: 1,
      workerQueueSize: 1,
    },
    auth: {baseUrl: 'https://api.example'},
    mcp: {webOrigin: 'https://app.example'},
  },
  loadEnabledReportUsers: vi.fn(),
  findLatestSuccessfulDelivery: vi.fn(),
  reserveDelivery: vi.fn(),
  findDeliveryByKey: vi.fn(),
  claimDelivery: vi.fn(),
  beginDispatch: vi.fn(),
  finishDelivery: vi.fn(),
  clearForceRedelivery: vi.fn(),
  canDeliverReport: vi.fn(),
  loadReportDatasets: vi.fn(),
  computeContentHash: vi.fn(),
  assertDatasetWithinLimits: vi.fn(),
  generate: vi.fn(),
  sendReportEmail: vi.fn(),
  logger: {info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn()},
  identify: vi.fn(),
  pseudonym: vi.fn(() => 'pseudo'),
  operation: vi.fn((_name: string, fn: () => unknown) => fn()),
  requestScope: vi.fn((fn: () => unknown) => fn()),
}));

vi.mock('../config', () => ({config: mocks.config}));
vi.mock('../lib/logger', () => ({logger: mocks.logger}));
vi.mock('@budgetbuddyde/logger/node', () => ({
  identify: mocks.identify,
  pseudonym: mocks.pseudonym,
  operation: mocks.operation,
  requestScope: mocks.requestScope,
}));
vi.mock('../lib/reports/store', () => ({
  loadEnabledReportUsers: mocks.loadEnabledReportUsers,
  findLatestSuccessfulDelivery: mocks.findLatestSuccessfulDelivery,
  reserveDelivery: mocks.reserveDelivery,
  findDeliveryByKey: mocks.findDeliveryByKey,
  claimDelivery: mocks.claimDelivery,
  beginDispatch: mocks.beginDispatch,
  finishDelivery: mocks.finishDelivery,
  clearForceRedelivery: mocks.clearForceRedelivery,
  canDeliverReport: mocks.canDeliverReport,
}));
vi.mock('../lib/reports/dataset', () => ({
  loadReportDatasets: mocks.loadReportDatasets,
  computeContentHash: mocks.computeContentHash,
  assertDatasetWithinLimits: mocks.assertDatasetWithinLimits,
}));
vi.mock('../lib/reports/archive', () => ({
  ensureReport: async (_owner: string, dataset: unknown, _source: string, at: Date) => {
    await mocks.generate({dataset, generatedAt: at.toISOString()});
    return {version: {id: 'version-1', objectKey: 'key'}};
  },
}));
vi.mock('../lib/reports/storage', () => ({readWorkbook: async () => Buffer.from('workbook')}));
vi.mock('../lib/resend', () => ({resendManager: {sendReportEmail: mocks.sendReportEmail}}));

import {processMonthlyReports} from '../jobs/sendMonthlyReports';
import {ReportError, type IReportDataset} from '../lib/reports/types';

const now = new Date('2026-12-25T12:00:00.000Z');

function makeUser(overrides: Record<string, unknown> = {}) {
  return {
    ownerId: 'user-a',
    email: 'ada@example.com',
    emailVerified: true,
    language: 'en_US',
    currency: 'EUR',
    timeZone: 'Europe/Berlin',
    reportOptedInAt: new Date('2026-01-01T00:00:00.000Z'),
    reportForceRedeliveryAt: null as string | null,
    ...overrides,
  };
}

function makeDataset(overrides: Partial<IReportDataset> = {}): IReportDataset {
  return {
    version: 1,
    periodKey: '2026-11',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    language: 'en_US',
    currency: 'EUR',
    timeZone: 'Europe/Berlin',
    transactions: [],
    recurringPayments: [],
    budgets: [],
    categoryTotals: [],
    paymentMethodTotals: [],
    overview: {
      transactionCount: 1,
      incomeTotal: 0,
      expenseTotal: 10,
      netTotal: -10,
      executionCount: 0,
      executionTotal: 0,
      budgetCount: 0,
      budgetsOverTarget: 0,
    },
    ...overrides,
  };
}

function delivery(id = 'delivery-1', status: 'pending' | 'sent' | 'failed' = 'pending') {
  return {id, deliveryKey: 'key', status, attemptCount: 1};
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.config.reports.unsubscribeSecret = 'secret';
  mocks.config.reports.userBatchSize = 2;
  mocks.loadEnabledReportUsers.mockReset().mockResolvedValue([makeUser()]);
  mocks.findLatestSuccessfulDelivery.mockReset().mockResolvedValue(undefined);
  mocks.reserveDelivery.mockReset().mockResolvedValue(delivery());
  mocks.findDeliveryByKey.mockReset().mockResolvedValue(undefined);
  mocks.claimDelivery.mockReset().mockResolvedValue(undefined);
  mocks.beginDispatch.mockReset().mockResolvedValue(true);
  mocks.finishDelivery.mockReset().mockResolvedValue(true);
  mocks.clearForceRedelivery.mockReset().mockResolvedValue(undefined);
  mocks.canDeliverReport.mockReset().mockResolvedValue(true);
  mocks.loadReportDatasets.mockReset().mockImplementation(async (users: {ownerId: string}[]) => {
    return {datasets: new Map(users.map(user => [user.ownerId, makeDataset()])), failures: new Map()};
  });
  mocks.computeContentHash.mockReset().mockReturnValue('hash-1');
  mocks.assertDatasetWithinLimits.mockReset();
  mocks.generate.mockReset().mockResolvedValue(Buffer.from('workbook'));
  mocks.sendReportEmail.mockReset().mockResolvedValue([{id: 'resend-1'}, null]);
  mocks.pseudonym.mockReset().mockReturnValue('pseudo');
  mocks.operation.mockReset().mockImplementation((_name: string, fn: () => unknown) => fn());
  mocks.requestScope.mockReset().mockImplementation((fn: () => unknown) => fn());
});

describe('processMonthlyReports', () => {
  it('sends a first report with deterministic idempotency key and records success', async () => {
    const summary = await processMonthlyReports(now, () => now);

    expect(summary).toEqual({processed: 1, sent: 1, skippedUnchanged: 0, skippedDuplicate: 0, failed: 0});
    expect(mocks.reserveDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        ownerId: 'user-a',
        periodKey: '2026-11',
        contentHash: 'hash-1',
        deliveryKey: 'user-a:2026-11:hash-1',
        forced: false,
      }),
    );
    expect(mocks.generate).toHaveBeenCalledWith(
      expect.objectContaining({dataset: makeDataset(), generatedAt: now.toISOString()}),
    );
    const expectedKey = createHash('sha256').update('user-a:2026-11:hash-1').digest('hex');
    expect(mocks.sendReportEmail).toHaveBeenCalledWith(
      'ada@example.com',
      expect.objectContaining({
        subject: 'Your BudgetBuddy report for November 2026',
        filename: 'budgetbuddy-report-2026-11-01_2026-11-30.xlsx',
        attachment: Buffer.from('workbook'),
        unsubscribeUrl: expect.stringContaining('https://api.example/api/report/unsubscribe?token='),
      }),
      expectedKey,
    );
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'sent', messageId: 'resend-1'},
      now,
    );
    expect(mocks.clearForceRedelivery).not.toHaveBeenCalled();
    expect(mocks.logger.info).toHaveBeenCalledWith(
      'Report delivery completed',
      expect.objectContaining({status: 'sent'}),
    );
  });

  it('skips unchanged reports before reserving and sends when the content hash changed', async () => {
    mocks.findLatestSuccessfulDelivery.mockResolvedValueOnce({contentHash: 'hash-1'});
    const unchanged = await processMonthlyReports(now, () => now);
    expect(unchanged).toMatchObject({skippedUnchanged: 1, sent: 0});
    expect(mocks.reserveDelivery).not.toHaveBeenCalled();

    mocks.findLatestSuccessfulDelivery.mockResolvedValueOnce({contentHash: 'old-hash'});
    const changed = await processMonthlyReports(now, () => now);
    expect(changed).toMatchObject({sent: 1, skippedUnchanged: 0});
    expect(mocks.reserveDelivery).toHaveBeenCalledOnce();
  });

  it('sends one extra forced report and clears the matching flag', async () => {
    const forceAt = '2026-12-24T10:00:00.123456Z';
    mocks.loadEnabledReportUsers
      .mockReset()
      .mockResolvedValueOnce([makeUser({reportForceRedeliveryAt: forceAt})])
      .mockResolvedValue([]);
    mocks.findLatestSuccessfulDelivery.mockResolvedValue({contentHash: 'hash-1'});

    const summary = await processMonthlyReports(now, () => now);

    expect(summary).toMatchObject({sent: 1});
    expect(mocks.reserveDelivery).toHaveBeenCalledWith(
      expect.objectContaining({
        forced: true,
        forceRequestedAt: forceAt,
        deliveryKey: `user-a:2026-11:force:${forceAt}`,
      }),
    );
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({reportForceRedeliveryAt: forceAt}),
      expect.anything(),
      {status: 'sent', messageId: 'resend-1'},
      now,
    );
  });

  it('skips duplicate sent reservations and clears a stale forced flag', async () => {
    const forceAt = '2026-12-24T10:00:00.123456Z';
    mocks.loadEnabledReportUsers
      .mockReset()
      .mockResolvedValueOnce([makeUser({reportForceRedeliveryAt: forceAt})])
      .mockResolvedValue([]);
    mocks.reserveDelivery.mockResolvedValue(undefined);
    mocks.findDeliveryByKey.mockResolvedValue(delivery('delivery-9', 'sent'));

    const summary = await processMonthlyReports(now, () => now);

    expect(summary).toMatchObject({skippedDuplicate: 1});
    expect(mocks.clearForceRedelivery).toHaveBeenCalledWith('user-a', forceAt, now);
    expect(mocks.sendReportEmail).not.toHaveBeenCalled();
  });

  it.each(['DELIVERY_UNKNOWN', 'DELIVERY_REJECTED'])(
    'skips blocked delivery %s before workbook generation',
    async errorCode => {
      mocks.reserveDelivery.mockResolvedValue(undefined);
      mocks.findDeliveryByKey.mockResolvedValue({...delivery(), errorCode});
      expect(await processMonthlyReports(now, () => now)).toMatchObject({skippedDuplicate: 1});
      expect(mocks.claimDelivery).not.toHaveBeenCalled();
      expect(mocks.generate).not.toHaveBeenCalled();
      expect(mocks.sendReportEmail).not.toHaveBeenCalled();
    },
  );

  it('claims failed or expired pending deliveries and skips still-active ones', async () => {
    mocks.reserveDelivery.mockResolvedValue(undefined);
    mocks.findDeliveryByKey.mockResolvedValue(delivery('delivery-2', 'failed'));
    mocks.claimDelivery.mockResolvedValueOnce(delivery('delivery-2'));
    expect(await processMonthlyReports(now, () => now)).toMatchObject({sent: 1});
    expect(mocks.claimDelivery).toHaveBeenCalledWith(
      'user-a:2026-11:hash-1',
      'hash-1',
      new Date(now.getTime() - 15 * 60_000),
      now,
    );

    mocks.reserveDelivery.mockResolvedValue(undefined);
    mocks.claimDelivery.mockResolvedValueOnce(undefined);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({skippedDuplicate: 1, sent: 0});
    expect(mocks.logger.info).toHaveBeenCalledWith(
      'Report delivery skipped',
      expect.objectContaining({status: 'skipped_backoff', deliveryId: 'delivery-2'}),
    );
  });

  it('marks failed deliveries without sending for dataset and workbook errors', async () => {
    mocks.assertDatasetWithinLimits.mockImplementationOnce(() => {
      throw new ReportError('TRANSACTION_LIMIT_EXCEEDED');
    });
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'TRANSACTION_LIMIT_EXCEEDED'},
      now,
    );
    expect(mocks.sendReportEmail).not.toHaveBeenCalled();

    mocks.finishDelivery.mockClear();
    mocks.generate.mockRejectedValueOnce(new ReportError('WORKBOOK_SIZE_LIMIT_EXCEEDED'));
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'WORKBOOK_SIZE_LIMIT_EXCEEDED'},
      now,
    );

    mocks.generate.mockRejectedValueOnce(new Error('unknown'));
    await processMonthlyReports(now, () => now);
    expect(mocks.finishDelivery).toHaveBeenLastCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'WORKBOOK_GENERATION_FAILED'},
      now,
    );
  });

  it('does not send when reports were disabled mid-flight or unsubscribe secret is missing', async () => {
    mocks.canDeliverReport.mockResolvedValueOnce(false);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'DISABLED'},
      now,
    );
    expect(mocks.generate).not.toHaveBeenCalled();

    mocks.finishDelivery.mockClear();
    mocks.config.reports.unsubscribeSecret = undefined;
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'REPORT_CONFIG_MISSING'},
      now,
    );
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'Report delivery failed',
      expect.objectContaining({
        errorCode: 'REPORT_CONFIG_MISSING',
      }),
    );
    expect(mocks.sendReportEmail).not.toHaveBeenCalled();
  });

  it('does not send when reports are disabled while the workbook is generated', async () => {
    mocks.canDeliverReport.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.generate).toHaveBeenCalledOnce();
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'DISABLED'},
      now,
    );
    expect(mocks.sendReportEmail).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'RATE_LIMITED'],
    [503, 'PROVIDER_UNAVAILABLE'],
    [403, 'DELIVERY_REJECTED'],
    [422, 'DELIVERY_REJECTED'],
    [408, 'DELIVERY_UNKNOWN'],
    [409, 'DELIVERY_UNKNOWN'],
    [null, 'DELIVERY_UNKNOWN'],
    [504, 'DELIVERY_UNKNOWN'],
  ])('classifies Resend status %s without logging free text', async (statusCode, errorCode) => {
    mocks.sendReportEmail.mockResolvedValueOnce([null, {statusCode, message: 'demoOwner123 DemoShop 47.11 EUR'}]);
    await processMonthlyReports(now, () => now);
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      {status: 'failed', errorCode},
      now,
    );
    const log = mocks.logger.warn.mock.calls.at(-1)?.[1];
    expect(log).not.toHaveProperty('errorMessage');
    if (statusCode) expect(log.upstreamStatus).toBe(statusCode);
    expect(JSON.stringify(log)).not.toContain('DemoShop');
  });

  it('blocks automatic resend on lost responses', async () => {
    mocks.sendReportEmail.mockRejectedValueOnce(new Error('DemoShop 47.11 EUR'));
    await processMonthlyReports(now, () => now);
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      {status: 'failed', errorCode: 'DELIVERY_UNKNOWN'},
      now,
    );
    expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('DemoShop');
  });

  it('skips unverified users and periods ending before the latest opt-in', async () => {
    mocks.loadEnabledReportUsers
      .mockReset()
      .mockResolvedValueOnce([
        makeUser({ownerId: 'unverified', emailVerified: false}),
        makeUser({ownerId: 'late-opt-in', reportOptedInAt: new Date('2026-12-01T00:00:00.000Z')}),
      ])
      .mockResolvedValue([]);

    const summary = await processMonthlyReports(now, () => now);

    expect(summary).toEqual({processed: 2, sent: 0, skippedUnchanged: 0, skippedDuplicate: 0, failed: 0});
    expect(mocks.loadReportDatasets).not.toHaveBeenCalled();
  });

  it('processes multiple keyset batches and keeps processing after one user rejects', async () => {
    mocks.loadEnabledReportUsers
      .mockReset()
      .mockResolvedValueOnce([makeUser({ownerId: 'user-a'}), makeUser({ownerId: 'user-b'})])
      .mockResolvedValueOnce([makeUser({ownerId: 'user-c'})])
      .mockResolvedValue([]);
    mocks.reserveDelivery.mockImplementation(async ({ownerId}: {ownerId: string}) => {
      if (ownerId === 'user-a') throw new Error('database unavailable');
      return delivery(`delivery-${ownerId}`);
    });

    const summary = await processMonthlyReports(now, () => now);

    expect(mocks.loadEnabledReportUsers).toHaveBeenNthCalledWith(1, undefined, 2);
    expect(mocks.loadEnabledReportUsers).toHaveBeenNthCalledWith(2, 'user-b', 2);
    expect(summary).toEqual({processed: 3, sent: 2, skippedUnchanged: 0, skippedDuplicate: 0, failed: 1});
    expect(mocks.logger.error).toHaveBeenCalledWith('Report delivery failed', {
      status: 'failed',
      errorCode: 'UNEXPECTED_ERROR',
    });
  });

  it('reports preflight limit failures without generating a workbook', async () => {
    mocks.findLatestSuccessfulDelivery.mockResolvedValueOnce({contentHash: 'hash-1'});
    mocks.loadReportDatasets.mockResolvedValueOnce({
      datasets: new Map(),
      failures: new Map([['user-a', 'TRANSACTION_LIMIT_EXCEEDED']]),
    });
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.sendReportEmail).not.toHaveBeenCalled();
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'failed', errorCode: 'TRANSACTION_LIMIT_EXCEEDED'},
      now,
    );
  });

  it('ignores stale claims that no longer own the pending delivery', async () => {
    mocks.canDeliverReport.mockResolvedValueOnce(false);
    mocks.finishDelivery.mockResolvedValueOnce(false);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({skippedDuplicate: 1});
    expect(mocks.logger.info).toHaveBeenCalledWith(
      'Report delivery skipped',
      expect.objectContaining({status: 'skipped_stale_claim'}),
    );

    mocks.finishDelivery.mockResolvedValueOnce(false);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({skippedDuplicate: 1});
  });

  it('retries bookkeeping without resending and does not log raw database errors', async () => {
    mocks.finishDelivery.mockRejectedValueOnce(new Error('demoOwner123 DemoShop 47.11 EUR'));
    expect(await processMonthlyReports(now, () => now)).toMatchObject({sent: 1, failed: 0});
    expect(mocks.finishDelivery).toHaveBeenCalledTimes(2);
    expect(mocks.sendReportEmail).toHaveBeenCalledOnce();
    expect(mocks.beginDispatch).toHaveBeenCalledBefore(mocks.sendReportEmail);
  });

  it('leaves the dispatch barrier intact if all local retries fail', async () => {
    mocks.finishDelivery.mockRejectedValue(new Error('demoOwner123 DemoShop 47.11 EUR'));
    expect(await processMonthlyReports(now, () => now)).toMatchObject({failed: 1});
    expect(mocks.finishDelivery).toHaveBeenCalledTimes(3);
    expect(mocks.sendReportEmail).toHaveBeenCalledOnce();
    expect(mocks.logger.error).toHaveBeenCalledWith(
      'Report delivery bookkeeping failed',
      expect.objectContaining({deliveryId: 'delivery-1', errorCode: 'BOOKKEEPING_FAILED'}),
    );
    expect(JSON.stringify(mocks.logger.error.mock.calls)).not.toContain('DemoShop');
  });

  it('never sends when the atomic dispatch barrier rejects the claim', async () => {
    mocks.beginDispatch.mockResolvedValueOnce(false);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({skippedDuplicate: 1});
    expect(mocks.sendReportEmail).not.toHaveBeenCalled();
    expect(mocks.finishDelivery).not.toHaveBeenCalled();
  });

  it('counts a failed batch and resumes at its last owner', async () => {
    mocks.loadEnabledReportUsers
      .mockResolvedValueOnce([makeUser(), makeUser({ownerId: 'user-b'})])
      .mockResolvedValueOnce([makeUser({ownerId: 'user-c'})]);
    mocks.loadReportDatasets.mockRejectedValueOnce(new Error('private data'));
    expect(await processMonthlyReports(now, () => now)).toMatchObject({processed: 3, failed: 2, sent: 1});
    expect(mocks.loadEnabledReportUsers).toHaveBeenNthCalledWith(2, 'user-b', 2);
    expect(mocks.sendReportEmail).toHaveBeenCalledOnce();
  });

  it('isolates invalid time zones within a batch', async () => {
    mocks.loadEnabledReportUsers
      .mockResolvedValueOnce([makeUser({timeZone: 'Invalid/Zone'}), makeUser({ownerId: 'user-b'})])
      .mockResolvedValue([]);
    expect(await processMonthlyReports(now, () => now)).toMatchObject({processed: 2, failed: 1, sent: 1});
  });

  it('uses fresh clock timestamps for reservations and claims', async () => {
    const times = [
      new Date('2026-12-25T13:00:00.000Z'),
      new Date('2026-12-25T14:00:00.000Z'),
      new Date('2026-12-25T15:00:00.000Z'),
      new Date('2026-12-25T16:00:00.000Z'),
      new Date('2026-12-25T17:00:00.000Z'),
      new Date('2026-12-25T18:00:00.000Z'),
    ];
    let index = 0;
    const clock = () => times[Math.min(index++, times.length - 1)];
    await processMonthlyReports(now, clock);
    expect(mocks.generate).toHaveBeenCalledWith(expect.objectContaining({generatedAt: times[0].toISOString()}));
    expect(mocks.reserveDelivery).toHaveBeenCalledWith(expect.objectContaining({now: times[1]}));
    expect(mocks.finishDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ownerId: 'user-a'}),
      {id: 'delivery-1', attemptCount: 1},
      {status: 'sent', messageId: 'resend-1'},
      expect.any(Date),
    );
  });

  it('reports a job failure when loading users fails', async () => {
    mocks.loadEnabledReportUsers.mockReset().mockRejectedValueOnce(new Error('database unavailable'));
    const summary = await processMonthlyReports(now, () => now);
    expect(summary).toEqual({processed: 0, sent: 0, skippedUnchanged: 0, skippedDuplicate: 0, failed: 1});
    expect(mocks.logger.error).toHaveBeenCalledWith('Error processing monthly reports', {
      status: 'failed',
      errorCode: 'JOB_FAILED',
    });
  });
});
