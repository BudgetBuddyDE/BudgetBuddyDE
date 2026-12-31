import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {resolve} from 'node:path';
import {CreateBucketCommand, DeleteBucketCommand, S3Client} from '@aws-sdk/client-s3';
import * as auth from '@budgetbuddyde/db/auth';
import * as backend from '@budgetbuddyde/db/backend';
import {eq, sql} from 'drizzle-orm';
import {drizzle} from 'drizzle-orm/node-postgres';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import express from 'express';
import {Pool} from 'pg';
import {config} from '../config';
import {ensureReport} from '../lib/reports/archive';
import {loadReportDatasets} from '../lib/reports/dataset';
import {findJob, runReportQueue, submitReport, listArchive} from '../lib/reports/jobs';
import {getPreviousMonthPeriod} from '../lib/reports/period';
import {readWorkbook, removeReportFiles, removeWorkbook, signWorkbook} from '../lib/reports/storage';
import * as store from '../lib/reports/store';
import {reportsRouter} from '../router/reports.router';

const send = vi.hoisted(() => vi.fn());
vi.mock('../lib/resend', () => ({resendManager: {sendReportEmail: send}}));
vi.mock('../lib/reports/workbookPool', async () => {
  const {buildWorkbookBuffer} = await import('../lib/reports/workbook');
  return {
    getReportWorkbookPool: () => ({
      generate: ({dataset, generatedAt, limits}: import('../lib/reports/workbookPool').IWorkbookTask) =>
        buildWorkbookBuffer(dataset, generatedAt, limits),
    }),
  };
});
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
      reportsEnabled: true,
      reportEmailsEnabled: true,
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
  it('rejects future months and unverified mail, then recovers an expired job', async () => {
    const request = {requestId: randomUUID(), periodKey: '2020-03', sendEmail: false};
    expect(await submitReport(ownerId, {...request, periodKey: '9999-12'})).toBe('invalid');
    await database.update(auth.user).set({emailVerified: false}).where(eq(auth.user.id, ownerId));
    expect(await submitReport(ownerId, {...request, sendEmail: true})).toBe('unverified');
    const [id, duplicate] = await Promise.all([submitReport(ownerId, request), submitReport(ownerId, request)]);
    expect(id).toBe(duplicate);
    expect(await findJob(randomUUID(), id)).toBeUndefined();
    await database
      .update(backend.reportJobs)
      .set({status: 'running', availableAt: new Date(0)})
      .where(eq(backend.reportJobs.id, id));
    await database
      .update(backend.preferences)
      .set({reportsEnabled: false})
      .where(eq(backend.preferences.ownerId, ownerId));
    expect(await submitReport(ownerId, request)).toBe('disabled');
    await runReportQueue();
    expect(await findJob(ownerId, id)).toMatchObject({status: 'failed', errorCode: 'DISABLED'});
    await database.update(auth.user).set({emailVerified: true}).where(eq(auth.user.id, ownerId));
    await database
      .update(backend.preferences)
      .set({reportsEnabled: true})
      .where(eq(backend.preferences.ownerId, ownerId));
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
  it.skipIf(!process.env.REPORT_TEST_S3_URL)(
    'archives, reuses, sends and downloads private workbooks through S3',
    async () => {
      const endpoint = process.env.REPORT_TEST_S3_URL!;
      if (new URL(endpoint).hostname !== '127.0.0.1') throw new Error('Local S3 test endpoint required');
      const Bucket = 'report-test-' + randomUUID();
      const opts = {
        endpoint,
        region: 'us-east-1',
        forcePathStyle: true,
        accessKeyId: 'test',
        secretAccessKey: 'test',
        bucketName: Bucket,
      };
      const client = new S3Client({...opts, credentials: opts});
      vi.spyOn(config, 'getRequiredObjectStorageConfig').mockReturnValue(opts);
      await client.send(new CreateBucketCommand({Bucket}));
      const app = express();
      app.use((req, _res, next) => {
        Object.assign(req, {context: {user: {id: req.header('x-test-owner')}}});
        next();
      });
      app.use('/api/reports', express.json(), reportsRouter);
      const server = app.listen(0, '127.0.0.1');
      try {
        const request = {periodKey: '2020-04', sendEmail: false, requestId: randomUUID()};
        await once(server, 'listening');
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('No listener');
        const base = 'http://127.0.0.1:' + address.port + '/api/reports';
        const headers = {'x-test-owner': ownerId, 'Content-Type': 'application/json'};
        expect((await fetch(base)).status).toBe(401);
        const post = (body: unknown) => fetch(base, {method: 'POST', headers, body: JSON.stringify(body)});
        expect((await post({...request, ownerId})).status).toBe(400);
        const queued = await post(request);
        expect(queued.status).toBe(202);
        const id = (await queued.json()).data.id;
        expect((await (await post(request)).json()).data.id).toBe(id);
        await runReportQueue();
        expect((await (await fetch(base + '/jobs/' + id, {headers})).json()).data.status).toBe('ready');
        expect((await fetch(base, {headers})).headers.get('cache-control')).toContain('no-store');
        const job = await findJob(ownerId, id);
        expect(job).toMatchObject({status: 'ready', reused: false});
        const first = (await listArchive(ownerId)).versions[0];
        expect(first).toMatchObject({id: job.reportId, version: 1, source: 'manual'});
        const key = ownerId + '/reports/2020-04/' + job.reportId + '.xlsx';
        const original = await readWorkbook(key);
        expect(original.length).toBe(first.bytes);
        expect(original.subarray(0, 2).toString()).toBe('PK');
        const url = await signWorkbook(key, '2020-04', 1);
        expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(original);
        const path = base + '/' + job.reportId + '/download';
        expect((await fetch(path, {headers})).status).toBe(200);
        expect((await fetch(path, {headers: {'x-test-owner': randomUUID()}})).status).toBe(403);
        await database
          .update(backend.preferences)
          .set({reportsEnabled: false})
          .where(eq(backend.preferences.ownerId, ownerId));
        expect((await fetch(path, {headers})).status).toBe(403);
        await database
          .update(backend.preferences)
          .set({reportsEnabled: true})
          .where(eq(backend.preferences.ownerId, ownerId));
        send.mockResolvedValueOnce([{id: 'email'}, null]);
        const second = await submitReport(ownerId, {...request, sendEmail: true, requestId: randomUUID()});
        await runReportQueue();
        expect(await findJob(ownerId, second)).toMatchObject({
          status: 'ready',
          reportId: first.id,
          reused: true,
          mailStatus: 'sent',
        });
        expect(send.mock.calls[0][1].attachment).toEqual(original);
        const period = {...getPreviousMonthPeriod(new Date('2020-05-10'), 'UTC')};
        const changed = await loadReportDatasets(
          [{ownerId, language: 'de_DE', currency: 'USD', timeZone: 'UTC', period}],
          config.reports,
        );
        const dataset = changed.datasets.get(ownerId)!;
        const results = await Promise.all([
          ensureReport(ownerId, dataset, 'automatic', now),
          ensureReport(ownerId, dataset, 'manual', now),
        ]);
        expect(results.map(x => x.version.version)).toEqual([2, 2]);
        expect(results.filter(x => x.reused)).toHaveLength(1);
        const again = await submitReport(ownerId, {...request, requestId: randomUUID()});
        await runReportQueue();
        expect(await findJob(ownerId, again)).toMatchObject({reportId: first.id, reused: true});
        expect((await listArchive(ownerId)).versions).toHaveLength(2);
        send.mockRejectedValueOnce(new Error('Lost provider response'));
        const uncertain = await submitReport(ownerId, {...request, sendEmail: true, requestId: randomUUID()});
        await runReportQueue();
        await runReportQueue();
        expect(await findJob(ownerId, uncertain)).toMatchObject({
          status: 'ready',
          mailStatus: 'unknown',
          reportId: first.id,
        });
        expect(send).toHaveBeenCalledTimes(2);

        // Simulate process loss after upload and then before upload.
        const version = results[0].version;
        const expire = () =>
          database
            .update(backend.reportVersions)
            .set({version: null, leaseUntil: new Date(0), bytes: null, createdAt: null})
            .where(eq(backend.reportVersions.id, version.id));
        const retryAt = new Date(now.getTime() + 10000);
        const uploaded = await readWorkbook(version.objectKey);
        await expire();
        expect((await listArchive(ownerId)).versions).toHaveLength(1);
        // A waiter must not fail after three claims or switch to the current EUR dataset.
        const waiting = await submitReport(ownerId, {...request, requestId: randomUUID(), sendEmail: true});
        await database
          .update(backend.reportVersions)
          .set({leaseUntil: new Date(Date.now() + 60000)})
          .where(eq(backend.reportVersions.id, version.id));
        await database
          .update(backend.reportJobs)
          .set({reportId: version.id, attempts: 3, reused: true})
          .where(eq(backend.reportJobs.id, waiting));
        await runReportQueue();
        expect(await findJob(ownerId, waiting)).toMatchObject({status: 'queued', reportId: null});
        const scheduled = ensureReport(ownerId, dataset, 'automatic', retryAt);
        const [joined] = await Promise.all([
          scheduled,
          new Promise<void>(resolve => setTimeout(resolve, 3100)).then(() =>
            database
              .update(backend.reportVersions)
              .set({version: 2, bytes: uploaded.length, leaseUntil: null, createdAt: now})
              .where(eq(backend.reportVersions.id, version.id)),
          ),
        ]);
        expect(joined).toMatchObject({reused: true, version: {id: version.id}});
        await expire();
        await database
          .update(backend.reportJobs)
          .set({availableAt: new Date(0)})
          .where(eq(backend.reportJobs.id, waiting));
        send.mockResolvedValueOnce([{id: 'recovered'}, null]);
        await runReportQueue();
        expect(await findJob(ownerId, waiting)).toMatchObject({
          status: 'ready',
          reportId: version.id,
          mailStatus: 'sent',
        });
        expect(send.mock.calls.at(-1)?.[1].attachment).toEqual(uploaded);
        expect((await listArchive(ownerId)).versions[0].dataAt).toEqual(now);
        expect(await readWorkbook(version.objectKey)).toEqual(uploaded);
        await expire();
        await removeWorkbook(version.objectKey);
        expect((await ensureReport(ownerId, dataset, 'manual', retryAt)).version).toMatchObject({
          version: 2,
          dataAt: retryAt,
        });
        await removeReportFiles(ownerId);
        expect((await fetch(path, {headers})).status).toBe(404);
        await expect(ensureReport(ownerId, dataset, 'manual', retryAt)).rejects.toMatchObject({
          code: 'REPORT_FILE_MISSING',
        });
      } finally {
        server.close();
        await removeReportFiles(ownerId);
        await client.send(new DeleteBucketCommand({Bucket}));
        client.destroy();
        vi.restoreAllMocks();
      }
    },
    30000,
  );
});
