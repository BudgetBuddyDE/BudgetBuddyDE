import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {BackendError} from '@budgetbuddyde/api';

const loaded = vi.hoisted(() => ({sdk: false, transport: false, tools: false}));
vi.mock('@modelcontextprotocol/sdk/server/mcp.js', async importOriginal => {
  loaded.sdk = true;
  return importOriginal();
});
vi.mock('@modelcontextprotocol/sdk/server/streamableHttp.js', async importOriginal => {
  loaded.transport = true;
  return importOriginal();
});
vi.mock('./tools', async importOriginal => {
  loaded.tools = true;
  return importOriginal();
});
vi.mock('./instrumentation', () => ({}));
vi.mock('./config', () => ({
  config: {
    service: 'mcp',
    trustProxy: false,
    version: '1',
    resource: 'http://localhost:8070/mcp',
    issuer: 'http://localhost:9000/api/auth',
    backend: 'http://localhost:9000',
    serviceSecret: 'test',
    redis: {url: undefined},
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: {enabled: false, windowMs: 60000, limit: 120},
  },
}));
vi.mock('./lib/logger', () => ({
  logger: {debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn().mockReturnThis()},
}));
vi.mock('./db/redis', () => ({
  connectRedis: vi.fn(),
  getRedisClient: () => ({call: vi.fn()}),
}));

import {api} from './authentication';
import {closeMcpServers} from './router';
import {createApp} from './server';

it('loads the MCP SDK and tools only for an authorized request', async () => {
  const exchange = vi.spyOn(api.auth.mcp, 'exchange').mockImplementation(async ({credential}) => {
    if (credential === 'invalid') return [null, new BackendError(401, '')];
    return [
      {
        accessToken: credential,
        scopes: credential === 'limited' ? ['mcp:tools'] : ['mcp:tools', 'mcp:read'],
      },
      null,
    ];
  });
  let server: Server | undefined;
  try {
    const app = await createApp();
    expect(loaded).toEqual({sdk: false, transport: false, tools: false});
    server = app.listen(0);
    await new Promise<void>(resolve => server!.once('listening', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const request = (body: unknown, key?: string) =>
      fetch(`${base}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          ...(key ? {'x-api-key': key} : {}),
        },
        body: JSON.stringify({jsonrpc: '2.0', id: 1, ...(body as object)}),
      });

    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await request({method: 'tools/list'})).status).toBe(401);
    expect((await request({method: 'tools/list'}, 'invalid')).status).toBe(401);
    expect((await request({method: 'tools/call', params: {name: 'list_categories'}}, 'limited')).status).toBe(403);
    expect(loaded).toEqual({sdk: false, transport: false, tools: false});

    expect((await request({method: 'tools/list'}, 'valid')).status).toBe(200);
    expect(loaded).toEqual({sdk: true, transport: true, tools: true});
  } finally {
    exchange.mockRestore();
    await closeMcpServers();
    server?.closeAllConnections();
    if (server) await new Promise<void>(resolve => server!.close(() => resolve()));
  }
});
