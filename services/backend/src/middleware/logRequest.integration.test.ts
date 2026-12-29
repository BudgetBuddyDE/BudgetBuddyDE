import {once} from 'node:events';
import fs from 'node:fs';
import type {AddressInfo} from 'node:net';
import {stripVTControlCharacters} from 'node:util';
import express from 'express';
import {afterEach, expect, it, vi} from 'vite-plus/test';
import {logRequest} from './logRequest.middleware';
import {logger} from '../lib/logger';

vi.mock('../config', () => ({
  config: {runtime: 'development', service: 'backend', version: 'test', log: {level: 'info'}},
}));
afterEach(() => vi.restoreAllMocks());

it('correlates concurrent /error diagnostics and completed HTTP responses without exposing request data', async () => {
  const chunks: string[] = [];
  vi.spyOn(fs, 'writeSync').mockImplementation((_fd, chunk) => {
    chunks.push(stripVTControlCharacters(String(chunk)));
    return chunk.length;
  });
  const app = express();
  app.use(logRequest);
  app.all('/error', async (_req, res) => {
    await new Promise(resolve => setImmediate(resolve));
    try {
      throw new Error('demo');
    } catch (error) {
      logger.error('Error handling /error route: %o', error);
      res.sendStatus(500);
    }
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/error?code=PRIVATE`;
    const ids = ['request-one', 'request-two'];
    await Promise.all(
      ids.map(async id => {
        const response = await fetch(url, {headers: {'x-request-id': id, cookie: 'session=PRIVATE'}});
        expect(response.status).toBe(500);
        expect(response.headers.get('x-request-id')).toBe(id);
        expect(await response.text()).toBe('Internal Server Error');
      }),
    );
    for (const id of ids) {
      const records = chunks.filter(chunk => chunk.includes(id));
      expect(records).toHaveLength(2);
      expect(records[0]).toContain('Error handling /error route: Error: demo');
      expect(records[0]).toContain('logRequest.integration.test.ts:');
      expect(records[1]).toContain('Request completed');
      expect(records[1]).toContain('responseCode: 500');
    }
    expect(chunks.join('')).not.toMatch(/PRIVATE|Better Auth|Application error/);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
