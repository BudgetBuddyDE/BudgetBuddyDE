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

  it('updates the preference only for a current claim and invalidates after commit', async () => {
    const recipient = {ownerId: 'user-a', reportForceRedeliveryAt: null};
    const claim = {id: 'd1', attemptCount: 1};
    const now = new Date();
    const sentUpdate = updateChain([{id: 'd1'}]);
    const sentPref = updateChain();
    const stale = updateChain();
    const tx = {
      select: () => ({from: () => ({where: () => ({for: vi.fn()})})}),
      update: vi
        .fn()
        .mockReturnValueOnce(sentUpdate.chain)
        .mockReturnValueOnce(sentPref.chain)
        .mockReturnValueOnce(stale.chain),
    };
    db.transaction
      .mockImplementationOnce(async callback => {
        const result = await callback(tx as never);
        expect(invalidateUserCaches).not.toHaveBeenCalled();
        return result;
      })
      .mockImplementationOnce(async callback => callback(tx as never));
    expect(await store.finishDelivery(recipient, claim, {status: 'sent', messageId: 'message'}, now)).toBe(true);
    expect(sentUpdate.calls.set).toMatchObject({status: 'sent', resendMessageId: 'message'});
    expect(sentPref.calls.set).toMatchObject({reportLastDeliveryStatus: 'sent', reportLastDeliveryAt: now});
    expect(await store.finishDelivery(recipient, claim, {status: 'failed', errorCode: 'DISABLED'}, now)).toBe(false);
    expect(tx.update).toHaveBeenCalledTimes(3);
    expect(invalidateUserCaches).toHaveBeenCalledExactlyOnceWith('user-a', ['/api/preference']);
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
    db.select.mockReturnValueOnce(selectChain([{reportEmailsEnabled: true}], calls) as never);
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
    expect(prefUpdate.calls.set).toMatchObject({reportEmailsEnabled: false, reportOptedOutAt: expect.any(Date)});
    expect(deliveryUpdate.calls.set).toMatchObject({status: 'failed', errorCode: 'unsubscribed'});
  });
});
