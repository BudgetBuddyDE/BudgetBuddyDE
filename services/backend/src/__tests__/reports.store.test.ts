import {PgDialect} from 'drizzle-orm/pg-core';
import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {invalidateUserCaches} from './mocks/cache';
import {db} from './mocks/db';
import * as store from '../lib/reports/store';

function selectChain(result: unknown[], calls: Record<string, unknown> = {}) {
  const chain: Record<string, any> = {};
  const methods = ['from', 'innerJoin', 'where', 'orderBy', 'limit'];
  for (const method of methods) {
    chain[method] = vi.fn((...args: unknown[]) => {
      calls[method] = args[0];
      return method === 'limit' ? Promise.resolve(result) : chain;
    });
  }
  return chain;
}

function updateChain(result: unknown[] = []) {
  const calls: Record<string, unknown> = {};
  const chain = {
    set: vi.fn((value: unknown) => {
      calls.set = value;
      return chain;
    }),
    where: vi.fn((predicate: unknown) => {
      calls.where = predicate;
      return chain;
    }),
    returning: vi.fn(() => Promise.resolve(result)),
  };
  return {chain, calls};
}

describe('report delivery store', () => {
  beforeEach(() => vi.clearAllMocks());

  it('loads enabled users with keyset pagination and email data', async () => {
    const calls: Record<string, unknown> = {};
    db.select.mockReturnValueOnce(selectChain([{ownerId: 'user-a'}], calls) as never);
    const rows = await store.loadEnabledReportUsers('previous', 25);
    expect(rows).toEqual([{ownerId: 'user-a'}]);
    expect(calls.orderBy).toBeDefined();
    expect(db.select.mock.calls[0][0]).toMatchObject({ownerId: expect.anything(), email: expect.anything()});
    db.select.mockReturnValueOnce(selectChain([], {}) as never);
    await expect(store.loadEnabledReportUsers(undefined, 5)).resolves.toEqual([]);
  });

  it('finds latest successful delivery and delivery by key', async () => {
    db.select.mockReturnValueOnce(selectChain([{contentHash: 'hash'}]) as never);
    expect(await store.findLatestSuccessfulDelivery('user-a', '2026-11')).toEqual({contentHash: 'hash'});
    db.select.mockReturnValueOnce(
      selectChain([{id: 'd1', deliveryKey: 'key', status: 'sent', attemptCount: 1}]) as never,
    );
    expect(await store.findDeliveryByKey('key')).toMatchObject({id: 'd1'});
  });

  it('reserves a delivery with conflict protection and claims retryable rows', async () => {
    const insertChain: Record<string, any> = {};
    for (const method of ['values', 'onConflictDoNothing']) {
      insertChain[method] = vi.fn(() => insertChain);
    }
    insertChain.returning = vi.fn(async () => [{id: 'd1'}]);
    db.insert.mockReturnValueOnce(insertChain as never);
    const reserved = await store.reserveDelivery({
      ownerId: 'user-a',
      periodKey: '2026-11',
      contentHash: 'hash',
      deliveryKey: 'key',
      forced: false,
      forceRequestedAt: null,
      now: new Date('2026-12-25T00:00:00.000Z'),
    });
    expect(reserved).toEqual({id: 'd1'});
    expect(insertChain.values).toHaveBeenCalledWith(
      expect.objectContaining({status: 'pending', attemptCount: 1, deliveryKey: 'key'}),
    );

    const update = updateChain([{id: 'd1', status: 'pending', attemptCount: 2}]);
    db.update.mockReturnValueOnce(update.chain as never);
    expect(await store.claimDelivery('key', 'fresh-hash', new Date(), new Date())).toMatchObject({attemptCount: 2});
    expect(update.calls.set).toMatchObject({status: 'pending', contentHash: 'fresh-hash'});
  });

  it('marks delivery and preference status transitions', async () => {
    const sentUpdate = updateChain([{id: 'd1'}]);
    db.update.mockReturnValueOnce(sentUpdate.chain as never);
    await expect(store.markDeliverySent('d1', 1, 'message', new Date('2026-12-25T00:00:00.000Z'))).resolves.toBe(true);
    expect(sentUpdate.calls.set).toMatchObject({status: 'sent', resendMessageId: 'message'});
    const sentWhere = new PgDialect().sqlToQuery(sentUpdate.calls.where as never);
    expect(sentWhere.sql).toContain('attempt_count');
    expect(sentWhere.sql).toContain('status');

    const staleSent = updateChain([]);
    db.update.mockReturnValueOnce(staleSent.chain as never);
    await expect(store.markDeliverySent('d1', 1, 'message', new Date())).resolves.toBe(false);

    const failedUpdate = updateChain([{id: 'd1'}]);
    db.update.mockReturnValueOnce(failedUpdate.chain as never);
    await expect(store.markDeliveryFailed('d1', 1, 'RATE_LIMITED', new Date())).resolves.toBe(true);
    expect(failedUpdate.calls.set).toMatchObject({status: 'failed', errorCode: 'RATE_LIMITED'});

    const sentPref = updateChain();
    db.update.mockReturnValueOnce(sentPref.chain as never);
    await store.recordPreferenceDelivery('user-a', 'sent', new Date('2026-12-25T00:00:00.000Z'));
    expect(sentPref.calls.set).toMatchObject({
      reportLastDeliveryStatus: 'sent',
      reportLastDeliveryAt: new Date('2026-12-25T00:00:00.000Z'),
    });

    const failedPref = updateChain();
    db.update.mockReturnValueOnce(failedPref.chain as never);
    await store.recordPreferenceDelivery('user-a', 'failed', new Date());
    expect(failedPref.calls.set).not.toHaveProperty('reportLastDeliveryAt');
    expect(invalidateUserCaches).toHaveBeenCalledWith('user-a', ['/api/preference']);

    const clearForce = updateChain();
    db.update.mockReturnValueOnce(clearForce.chain as never);
    const request = '2026-12-24T10:00:00.123456Z';
    await store.clearForceRedelivery('user-a', request, new Date());
    expect(clearForce.calls.set).toMatchObject({reportForceRedeliveryAt: null});
    expect(new PgDialect().sqlToQuery(clearForce.calls.where as never).params).toContain(request);
    expect(invalidateUserCaches).toHaveBeenCalledTimes(3);
  });

  it('checks whether reports are still enabled and unsubscribes atomically', async () => {
    const recipient = {
      ownerId: 'user-a',
      email: 'a@example.org',
      emailVerified: true,
      reportOptedInAt: new Date(),
      reportForceRedeliveryAt: null,
      language: 'en_US',
      currency: 'EUR',
      timeZone: 'UTC',
    };
    const claim = {id: 'd1', attemptCount: 3};
    const calls: Record<string, unknown> = {};
    db.select.mockReturnValueOnce(selectChain([{reportEnabled: true}], calls) as never);
    await expect(store.canDeliverReport(recipient, claim)).resolves.toBe(true);
    const query = new PgDialect().sqlToQuery(calls.where as never);
    expect(query.params).toEqual(
      expect.arrayContaining(['user-a', recipient.email, 'd1', 3, 'pending', recipient.reportOptedInAt.toISOString()]),
    );
    expect(query.sql).toContain('email_verified');
    db.select.mockReturnValueOnce(selectChain([]) as never);
    await expect(store.canDeliverReport(recipient, claim)).resolves.toBe(false);

    const prefUpdate = updateChain();
    const deliveryUpdate = updateChain();
    const tx = {
      update: vi.fn().mockReturnValueOnce(prefUpdate.chain).mockReturnValueOnce(deliveryUpdate.chain),
    };
    db.transaction.mockImplementationOnce(async callback => callback(tx as never));
    await store.unsubscribeReports('user-a', new Date('2026-12-25T00:00:00.000Z'), 'unsubscribed');
    expect(prefUpdate.calls.set).toMatchObject({reportEnabled: false, reportOptedOutAt: expect.any(Date)});
    expect(deliveryUpdate.calls.set).toMatchObject({status: 'failed', errorCode: 'unsubscribed'});
  });
});
