import {randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import * as auth from '@budgetbuddyde/db/auth';
import * as backend from '@budgetbuddyde/db/backend';
import {eq, sql} from 'drizzle-orm';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {Pool} from 'pg';
import {loadReportDatasets} from '../lib/reports/dataset';
import {getPreviousMonthPeriod} from '../lib/reports/period';
import * as store from '../lib/reports/store';

const schema = {...auth, ...backend};
let database: ReturnType<typeof drizzle<typeof schema>>;
vi.mock('../db', () => ({
  get db() {
    return database;
  },
}));
vi.mock('../middleware/cache.middleware', () => ({invalidateUserCaches: vi.fn()}));

const connectionString = process.env.REPORT_TEST_DATABASE_URL;
describe.skipIf(!connectionString)('monthly report delivery against PostgreSQL', () => {
  const ownerId = randomUUID();
  const now = new Date('2026-12-01T12:00:00Z');
  let pool: Pool;
  beforeAll(async () => {
    const name = new URL(connectionString!).pathname.slice(1);
    if (!/^budgetbuddy_test_[a-z0-9_]+$/.test(name)) throw new Error('Dedicated report test database required');
    pool = new Pool({connectionString});
    expect((await pool.query('select current_database() as name')).rows[0].name).toBe(name);
    database = drizzle(pool, {schema});
    await migrate(database, {migrationsFolder: resolve(__dirname, '../../../../packages/db/drizzle')});
    await database
      .insert(auth.user)
      .values({id: ownerId, name: 'Test', email: `${ownerId}@example.test`, emailVerified: true});
    await database.insert(backend.preferences).values({
      ownerId,
      reportEnabled: true,
      reportConsentVersion: '2',
      reportOptedInAt: now,
      reportForceRedeliveryAt: sql`'2026-12-01T01:02:03.123456Z'::timestamptz`,
    });
  }, 30000);
  afterAll(async () => {
    try {
      if (database) await database.delete(auth.user).where(eq(auth.user.id, ownerId));
    } finally {
      await pool?.end();
    }
  });
  it('only authorizes the current claim and verified recipient, preserving newer force requests', async () => {
    const recipient = (await store.loadEnabledReportUsers(undefined, 100)).find(row => row.ownerId === ownerId)!;
    const stamp = recipient.reportForceRedeliveryAt!;
    expect(stamp).toBe('2026-12-01T01:02:03.123456Z');
    const input = {
      ownerId,
      periodKey: '2026-11',
      deliveryKey: ownerId,
      forced: true,
      forceRequestedAt: stamp,
      now,
      contentHash: 'hash',
    };
    const attempts = await Promise.all([store.reserveDelivery(input), store.reserveDelivery(input)]);
    expect(attempts.filter(Boolean)).toHaveLength(1);
    const first = attempts.find(Boolean)!;
    await database
      .update(backend.preferences)
      .set({reportConsentVersion: '1'})
      .where(eq(backend.preferences.ownerId, ownerId));
    expect((await store.loadEnabledReportUsers(undefined, 100)).some(row => row.ownerId === ownerId)).toBe(false);
    expect(await store.canDeliverReport(recipient, first)).toBe(false);
    await database
      .update(backend.preferences)
      .set({reportConsentVersion: '2'})
      .where(eq(backend.preferences.ownerId, ownerId));
    expect(await store.canDeliverReport(recipient, first)).toBe(true);
    expect(await store.canDeliverReport({...recipient, email: 'old@example.test'}, first)).toBe(false);
    const next = await store.claimDelivery(
      ownerId,
      'updated',
      new Date(now.getTime() + 1),
      new Date(now.getTime() + 1000),
    );
    expect(await store.canDeliverReport(recipient, first)).toBe(false);
    expect(await store.finishDelivery(recipient, first, {status: 'failed', errorCode: 'DISABLED'}, now)).toBe(false);
    expect(await store.canDeliverReport(recipient, next!)).toBe(true);
    await store.clearForceRedelivery(ownerId, '2026-12-01T01:02:03.123455Z', now);
    expect(await store.canDeliverReport(recipient, next!)).toBe(true);
    await store.clearForceRedelivery(ownerId, stamp, now);
    expect(await store.canDeliverReport(recipient, next!)).toBe(false);
  });
  it('protects uncertain dispatches beyond 24 hours, rejects stale claims and applies backoff', async () => {
    const later = (hours: number) => new Date(now.getTime() + hours * 3600000);
    const recipient = {ownerId, reportForceRedeliveryAt: null};
    for (const code of ['DELIVERY_UNKNOWN', 'DELIVERY_REJECTED', 'RATE_LIMITED', 'PROVIDER_UNAVAILABLE'] as const) {
      const deliveryKey = ownerId + code;
      const claim = (await store.reserveDelivery({
        ownerId,
        periodKey: '2026-11',
        deliveryKey,
        forced: false,
        forceRequestedAt: null,
        now,
        contentHash: 'hash',
      }))!;
      const issued = await Promise.all([
        store.beginDispatch(ownerId, claim, now),
        store.beginDispatch(ownerId, claim, now),
      ]);
      expect(issued.filter(Boolean)).toHaveLength(1);
      expect(await store.claimDelivery(deliveryKey, 'hash', later(48), later(49))).toBeUndefined();
      expect(await store.finishDelivery(recipient, claim, {status: 'failed', errorCode: code}, now)).toBe(true);
      expect(await store.claimDelivery(deliveryKey, 'hash', now, now)).toBeUndefined();
      const retry = await store.claimDelivery(deliveryKey, 'hash', later(48), later(49));
      if (code === 'RATE_LIMITED' || code === 'PROVIDER_UNAVAILABLE') {
        expect(retry?.attemptCount).toBe(2);
        expect(await store.beginDispatch(ownerId, claim, later(50))).toBe(false);
        expect(await store.finishDelivery(recipient, retry!, {status: 'failed', errorCode: code}, later(50))).toBe(
          true,
        );
        expect(await store.claimDelivery(deliveryKey, 'hash', later(50), later(51))).toBeUndefined();
        expect((await store.claimDelivery(deliveryKey, 'hash', later(50), later(52)))?.attemptCount).toBe(3);
      } else expect(retry).toBeUndefined();
    }
  });

  it('rolls back delivery on preference failure and clears only a matching force request', async () => {
    const stamp = '2026-12-01T01:02:03.123456Z';
    const recipient = {ownerId, reportForceRedeliveryAt: stamp};
    const claim = (await store.reserveDelivery({
      ownerId,
      periodKey: '2026-11',
      deliveryKey: ownerId + '-atomic',
      forced: true,
      forceRequestedAt: stamp,
      now,
      contentHash: 'hash',
    }))!;
    await database
      .update(backend.preferences)
      .set({reportForceRedeliveryAt: sql`${stamp}::timestamptz`})
      .where(eq(backend.preferences.ownerId, ownerId));
    expect(await store.beginDispatch(ownerId, claim, now)).toBe(true);
    const outcome = {status: 'sent', messageId: 'provider-id'} as const;
    await expect(
      store.finishDelivery({...recipient, reportForceRedeliveryAt: 'invalid-timestamp'}, claim, outcome, now),
    ).rejects.toThrow();
    expect((await store.findDeliveryByKey(claim.deliveryKey))?.status).toBe('pending');
    expect(await store.finishDelivery(recipient, claim, outcome, now)).toBe(true);
    const [pref] = await database.select().from(backend.preferences).where(eq(backend.preferences.ownerId, ownerId));
    expect(pref).toMatchObject({
      reportLastDeliveryAt: now,
      reportLastDeliveryStatus: 'sent',
      reportForceRedeliveryAt: null,
    });
  });

  it('preserves a newer force request while recording a successful send', async () => {
    const stamp = '2026-12-01T01:02:03.123455Z';
    const newer = '2026-12-01T01:02:03.123456Z';
    const claim = (await store.reserveDelivery({
      ownerId,
      periodKey: '2026-11',
      deliveryKey: ownerId + '-newer',
      forced: true,
      forceRequestedAt: stamp,
      now,
      contentHash: 'hash',
    }))!;
    expect(await store.beginDispatch(ownerId, claim, now)).toBe(true);
    await database
      .update(backend.preferences)
      .set({reportForceRedeliveryAt: sql`${newer}::timestamptz`})
      .where(eq(backend.preferences.ownerId, ownerId));
    expect(
      await store.finishDelivery(
        {ownerId, reportForceRedeliveryAt: stamp},
        claim,
        {status: 'sent', messageId: 'provider-id'},
        now,
      ),
    ).toBe(true);
    const recipient = (await store.loadEnabledReportUsers(undefined, 100)).find(row => row.ownerId === ownerId);
    expect(recipient?.reportForceRedeliveryAt).toBe(newer);
  });

  it('loads the local month and rejects oversized reports before assembly', async () => {
    const [category] = await database.insert(backend.categories).values({ownerId, name: 'Food'}).returning();
    const [method] = await database
      .insert(backend.paymentMethods)
      .values({ownerId, name: 'Card', provider: 'Test', address: 'Test'})
      .returning();
    const [transaction] = await database
      .insert(backend.transactions)
      .values(
        ['2026-10-31T23:00Z', '2026-11-30T23:00Z'].map(date => ({
          ownerId,
          processedAt: new Date(date),
          receiver: 'Test',
          transferAmount: -5,
          categoryId: category.id,
          paymentMethodId: method.id,
        })),
      )
      .returning();
    await database.insert(backend.recurringPaymentExecutions).values({
      ownerId,
      transactionId: transaction.id,
      recurringPaymentId: randomUUID(),
      scheduledFor: '2026-11-01',
      contentHash: 'legacy',
    });
    const users = [
      {
        ownerId,
        timeZone: 'Europe/Berlin',
        language: 'de_DE',
        currency: 'EUR',
        period: getPreviousMonthPeriod(now, 'Europe/Berlin'),
      },
    ];
    const batch = await loadReportDatasets(users, {maxTransactions: 1, maxExecutions: 1});
    expect(batch.datasets.get(ownerId)?.recurringPayments).toMatchObject([{transactionId: transaction.id}]);
    expect(batch.datasets.get(ownerId)?.transactions).toMatchObject([
      {categoryName: 'Food', paymentMethodName: 'Card'},
    ]);
    const over = await loadReportDatasets(users, {maxTransactions: 0, maxExecutions: 1});
    expect(over.failures.get(ownerId)).toBe('TRANSACTION_LIMIT_EXCEEDED');
  });
});
