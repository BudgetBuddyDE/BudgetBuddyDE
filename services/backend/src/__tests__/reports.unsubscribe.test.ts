import type {AddressInfo} from 'node:net';
import express from 'express';
import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';

const mocks = vi.hoisted(() => ({
  unsubscribeReports: vi.fn(),
  invalidate: vi.fn(),
  logger: {info: vi.fn(), warn: vi.fn(), error: vi.fn()},
  config: {
    reports: {unsubscribeSecret: 'secret'},
    mcp: {webOrigin: 'https://app.example'},
    auth: {baseUrl: 'https://api.example'},
  },
}));

vi.mock('../config', () => ({config: mocks.config}));
vi.mock('../lib/logger', () => ({logger: mocks.logger}));
vi.mock('../lib/reports/store', () => ({unsubscribeReports: mocks.unsubscribeReports}));
vi.mock('../domain/cache', () => ({invalidateDomainMutation: mocks.invalidate}));

import {requestRouter} from './router.test-utils';
import * as reportDomain from '../domain/report';
import {createUnsubscribeToken} from '../lib/reports/tokens';
import {reportRouter} from '../router/report.router';

describe('report unsubscribe', () => {
  beforeEach(() => vi.clearAllMocks());

  it('disables reports for a valid token and invalidates preference cache', async () => {
    const token = createUnsubscribeToken('user-a', 'secret', new Date('2026-12-25T00:00:00.000Z'));
    const now = new Date('2026-12-26T00:00:00.000Z');
    const result = await reportDomain.unsubscribe(token, now);

    expect(result).toMatchObject({status: 200, data: {reportEmailsEnabled: false}});
    expect(mocks.unsubscribeReports).toHaveBeenCalledWith('user-a', now, 'unsubscribed');
    expect(mocks.invalidate).toHaveBeenCalledWith('user-a', '/api/preference');
    expect(mocks.logger.info).toHaveBeenCalledWith('Report emails unsubscribed', {status: 'unsubscribed'});
  });

  it('rejects missing or invalid tokens without changing state', async () => {
    expect(await reportDomain.unsubscribe(undefined)).toMatchObject({status: 400});
    expect(await reportDomain.unsubscribe('invalid')).toMatchObject({status: 400});
    expect(mocks.unsubscribeReports).not.toHaveBeenCalled();
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });

  it('handles one-click POST and redirects GET to settings without authentication', async () => {
    const token = createUnsubscribeToken('user-a', 'secret');
    const post = await requestRouter(reportRouter, null, `/unsubscribe?token=${encodeURIComponent(token)}`, {
      method: 'POST',
    });
    expect(post.status).toBe(200);
    expect(mocks.unsubscribeReports).toHaveBeenCalledOnce();

    const postWithoutToken = await requestRouter(reportRouter, null, '/unsubscribe?token=x&token=y', {
      method: 'POST',
    });
    expect(postWithoutToken.status).toBe(400);

    const app = express();
    app.use('/api/report', reportRouter);
    const server = app.listen(0);
    await new Promise<void>(resolve => server.once('listening', resolve));
    try {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/report/unsubscribe`,
        {redirect: 'manual'},
      );
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('https://app.example/settings/reports');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('returns next(err) when the domain throws', async () => {
    const token = createUnsubscribeToken('user-a', 'secret');
    mocks.unsubscribeReports.mockRejectedValueOnce(new Error('db down'));
    const app = express();
    app.use('/api/report', reportRouter);
    app.use((error: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({message: error.message});
    });
    const server = app.listen(0);
    await new Promise<void>(resolve => server.once('listening', resolve));
    try {
      const response = await fetch(
        `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/report/unsubscribe?token=${encodeURIComponent(token)}`,
        {method: 'POST'},
      );
      expect(response.status).toBe(500);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
