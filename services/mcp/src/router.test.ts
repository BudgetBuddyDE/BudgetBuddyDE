import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {BackendError} from '@budgetbuddyde/api';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import cors from 'cors';
import express from 'express';
import {z} from 'zod';
import {api} from './authentication';
import {closeMcpServers, createMcpRouter, validateMcpOrigin} from './router';
import {createApp} from './server';

const mocks = vi.hoisted(() => ({
  config: {
    service: 'mcp',
    trustProxy: false,
    version: '1',
    resource: 'http://localhost:8070/mcp',
    issuer: 'http://localhost:9000/api/auth',
    backend: 'http://localhost:9000',
    serviceSecret: 'test',
    redis: {url: undefined as string | undefined},
    trustedOrigins: ['http://localhost:3000'],
    rateLimit: {enabled: false, windowMs: 60000, limit: 2},
  },
  redisCall: vi.fn(),
  connectRedis: vi.fn(),
  exchange: vi.fn(),
  logger: {info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: vi.fn().mockReturnThis()},
}));
vi.mock('./instrumentation', () => ({}));
vi.mock('./config', () => ({config: mocks.config}));
vi.mock('./lib/logger', () => ({logger: mocks.logger}));
vi.mock('./db/redis', () => ({
  connectRedis: mocks.connectRedis,
  getRedisClient: () => ({call: mocks.redisCall}),
}));
vi.mock('./tools', () => ({
  registerAllTools: (server: McpServer, ctx: {request: RequestInit}) => {
    server.registerTool('owner', {inputSchema: {delay: z.number().optional()}}, async ({delay}) => {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return {
        content: [
          {type: 'text', text: new Headers(ctx.request.headers).get('authorization')?.replace('Bearer mcp_', '') ?? ''},
        ],
      };
    });
  },
}));

let server: Server;
let base: string;
beforeEach(async () => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.spyOn(api.auth.mcp, 'exchange').mockImplementation(mocks.exchange);
  mocks.config.rateLimit.enabled = false;
  mocks.config.redis.url = undefined;
  mocks.redisCall.mockImplementation(async (command: string) => (command === 'SCRIPT' ? 'sha' : [1, 60_000]));
  mocks.exchange.mockImplementation(async ({credential}) =>
    credential === 'invalid'
      ? [null, new BackendError(401, '')]
      : [{accessToken: credential, scopes: ['mcp:tools', 'mcp:read', 'mcp:write']}, null],
  );
});
afterEach(async () => {
  await closeMcpServers();
  if (server)
    await new Promise<void>(resolve => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
});
async function start() {
  const app = express();
  app.use('/mcp', validateMcpOrigin);
  app.use(cors({origin: mocks.config.trustedOrigins}));
  app.use('/mcp', await createMcpRouter());
  app.get('/api/domain', (_req, res) => res.json({domain: true}));
  await listen(app);
}
async function listen(app: express.Express) {
  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
function request(body: unknown, headers: Record<string, string> = {'x-api-key': 'alice'}) {
  return fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
function rpc(method: string, params?: unknown, id = 1) {
  return {jsonrpc: '2.0', id, method, ...(params ? {params} : {})};
}
async function result(response: Response) {
  const text = await response.text();
  return JSON.parse(text.startsWith('event:') ? text.split('data: ')[1].trim() : text);
}

it.each(['/health', '/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'])(
  'correlates public requests to %s without logging query parameters',
  async path => {
    await listen(await createApp());
    const response = await fetch(`${base}${path}?token=private`, {headers: {'X-Request-Id': 'public-test'}});
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('public-test');
    expect(mocks.logger.debug).toHaveBeenCalledExactlyOnceWith('Request completed', {
      method: 'GET',
      responseCode: 200,
      durationMs: expect.any(Number),
      requestId: 'public-test',
      ...(path === '/health' && {route: '/health'}),
    });
  },
);

it.each([
  ['delete_transaction', {}],
  ['update_budget', {categories: []}],
  ['get_attachment', {}],
  ['list_transaction_attachments', {}],
] as const)('rejects %s without the additional scope', async (name, args) => {
  await start();
  const res = await request(rpc('tools/call', {name, arguments: args}));
  expect(res.status).toBe(403);
  expect(res.headers.get('www-authenticate')).toContain('insufficient_scope');
});

it('prefers x-api-key and challenges unauthenticated callers', async () => {
  await start();
  await request(rpc('tools/list'), {'x-api-key': 'primary', authorization: 'Bearer secondary'});
  expect(mocks.exchange.mock.calls[0][0]).toEqual({kind: 'api-key', credential: 'primary'});
  expect(mocks.logger.info).toHaveBeenCalledWith(
    'MCP authentication succeeded',
    expect.objectContaining({
      authStage: 'exchange',
      authMethod: 'api-key',
      authScheme: 'none',
      authOutcome: 'succeeded',
      scopeCount: 3,
      durationMs: expect.any(Number),
    }),
  );
  expect(mocks.logger.debug).toHaveBeenCalledWith(
    'MCP authentication exchange details',
    expect.objectContaining({scopes: 'mcp:tools mcp:read mcp:write', scopeCount: 3}),
  );
  const response = await request(rpc('tools/list'), {});
  expect(response.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/mcp');
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP authentication rejected',
    expect.objectContaining({
      authStage: 'credential',
      authMethod: 'none',
      authOutcome: 'rejected',
      authReason: 'missing_credential',
      responseCode: 401,
    }),
  );
  expect(JSON.stringify([mocks.logger.info.mock.calls, mocks.logger.warn.mock.calls])).not.toContain('primary');
});
it('classifies bearer API keys as API-key credentials', async () => {
  await start();
  await request(rpc('tools/list'), {Authorization: 'Bearer bb-bearer-key'});
  expect(mocks.exchange.mock.calls[0][0]).toEqual({kind: 'api-key', credential: 'bb-bearer-key'});
  expect(mocks.logger.info).toHaveBeenCalledWith(
    'MCP authentication succeeded',
    expect.objectContaining({authMethod: 'api-key', authScheme: 'bearer'}),
  );
  await request(rpc('tools/call', {name: 'list_categories', arguments: {}}), {Authorization: 'Bearer bb-bearer-key'});
  expect(mocks.logger.debug).toHaveBeenCalledWith(
    'MCP tool authorized',
    expect.objectContaining({authStage: 'scope', authMethod: 'api-key', tool: 'list_categories'}),
  );
});
it('rejects invalid OAuth credentials on concurrent first use before exchange', async () => {
  await start();
  const responses = await Promise.all(
    ['Bearer', 'DPoP'].map(scheme => request(rpc('tools/list'), {authorization: `${scheme} invalid.oauth.token`})),
  );
  for (const response of responses) {
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain('invalid_token');
  }
  expect(mocks.exchange).not.toHaveBeenCalled();
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP OAuth token rejected',
    expect.objectContaining({
      authStage: 'token',
      authMethod: 'oauth',
      authOutcome: 'rejected',
      authReason: 'invalid_credential',
      responseCode: 401,
    }),
  );
  expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('invalid.oauth.token');
});
it('requires explicit rights for receipts and destructive changes', async () => {
  await start();
  for (const name of ['get_attachment', 'list_transaction_attachments', 'delete_transaction', 'update_budget']) {
    const response = await request(rpc('tools/call', {name, arguments: {categories: []}}));
    expect(response.status).toBe(403);
    expect(response.headers.get('www-authenticate')).toContain('insufficient_scope');
  }
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP tool authorization denied',
    expect.objectContaining({
      authStage: 'scope',
      authMethod: 'api-key',
      authOutcome: 'denied',
      authReason: 'insufficient_scope',
      requiredScope: expect.stringContaining('mcp:'),
      responseCode: 403,
    }),
  );
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP tool authorization denied',
    expect.objectContaining({tool: 'delete_transaction'}),
  );
});
it('omits unknown tool names from authorization logs', async () => {
  await start();
  mocks.exchange.mockImplementationOnce(async () => [{accessToken: 'token', scopes: ['mcp:tools']}, null]);
  const name = 'private_api_key_12345';
  const response = await request(rpc('tools/call', {name, arguments: {}}));
  expect(response.status).toBe(403);
  const denied = mocks.logger.warn.mock.calls.find(([message]) => message === 'MCP tool authorization denied');
  expect(denied?.[1]).not.toHaveProperty('tool');
  expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain(name);
});
it('initializes the real stateless SDK and lists tools', async () => {
  await start();
  const init = await request(
    rpc('initialize', {protocolVersion: '2025-11-25', capabilities: {}, clientInfo: {name: 'unit', version: '1'}}),
  );
  expect(init.status).toBe(200);
  expect(init.headers.get('mcp-session-id')).toBeNull();
  expect((await result(init)).result.serverInfo.name).toBe('@budgetbuddyde/mcp');
  const list = await request(rpc('tools/list'));
  expect((await result(list)).result.tools[0].name).toBe('owner');
  expect(mocks.exchange).toHaveBeenCalledTimes(2);
});
it('keeps concurrently authenticated owners isolated', async () => {
  await start();
  const responses = await Promise.all([
    request(rpc('tools/call', {name: 'owner', arguments: {delay: 20}}), {'x-api-key': 'alice'}),
    request(rpc('tools/call', {name: 'owner', arguments: {}}), {Authorization: 'Bearer bob'}),
  ]);
  const results = await Promise.all(responses.map(result));
  expect(results.map(value => value.result.content[0].text)).toEqual(['alice', 'bob']);
  expect(mocks.exchange).toHaveBeenCalledTimes(2);
});
it.each([{}, {cookie: 'session=valid'}, {'x-api-key': 'invalid'}])(
  'rejects missing or invalid keys %j before initialize',
  async headers => {
    await start();
    expect((await request(rpc('tools/list'), headers as Record<string, string>)).status).toBe(401);
  },
);
it.each([401, 403])('maps rejected/expired credentials (%s) to generic 401', async statusCode => {
  await start();
  mocks.exchange.mockRejectedValue(new BackendError(statusCode, 'secret'));
  const response = await request(rpc('tools/list'));
  expect(response.status).toBe(401);
  expect(await response.text()).not.toContain('secret');
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP authentication rejected',
    expect.objectContaining({
      authStage: 'exchange',
      authOutcome: 'rejected',
      authReason: 'invalid_credential',
      upstreamStatus: statusCode,
      responseCode: 401,
      durationMs: expect.any(Number),
    }),
  );
  expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('secret');
});
it('preserves API-key quota errors', async () => {
  await start();
  mocks.exchange.mockRejectedValue(new BackendError(429, 'quota'));
  expect((await request(rpc('tools/list'))).status).toBe(429);
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP authentication rate limited',
    expect.objectContaining({authReason: 'rate_limited', upstreamStatus: 429, responseCode: 429}),
  );
});
it('hides unexpected authentication failures', async () => {
  await start();
  mocks.exchange.mockRejectedValue(new Error('database credential'));
  const response = await request(rpc('tools/list'));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({error: 'Authentication failed'});
  expect(mocks.logger.error).toHaveBeenCalledWith(
    'Authentication service unavailable',
    expect.any(Error),
    expect.objectContaining({
      authStage: 'exchange',
      authOutcome: 'failed',
      authReason: 'service_unavailable',
      responseCode: 503,
    }),
  );
  expect(JSON.stringify(mocks.logger.error.mock.calls)).not.toContain('database credential');
});
it('checks origins before authentication and permits configured origins', async () => {
  await start();
  expect((await request(rpc('tools/list'), {Origin: 'https://foreign.example'})).status).toBe(403);
  expect(mocks.exchange).not.toHaveBeenCalled();
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP request origin rejected',
    expect.objectContaining({
      authStage: 'origin',
      authOutcome: 'rejected',
      authReason: 'untrusted_origin',
      responseCode: 403,
    }),
  );
  expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('foreign.example');
  expect((await request(rpc('tools/list'), {Origin: 'http://localhost:3000', 'x-api-key': 'alice'})).status).toBe(200);
});
it('limits only MCP independently of domain endpoints', async () => {
  mocks.config.rateLimit.enabled = true;
  await start();
  expect((await request(rpc('tools/list'))).status).toBe(200);
  expect((await request(rpc('tools/list'))).status).toBe(200);
  const response = await request(rpc('tools/list'));
  expect(response.status).toBe(429);
  expect(response.headers.get('retry-after')).toBeTruthy();
  expect(mocks.exchange).toHaveBeenCalledTimes(2);
  expect(mocks.logger.warn).toHaveBeenCalledWith(
    'MCP request rate limited',
    expect.objectContaining({
      authStage: 'rate_limit',
      authOutcome: 'rejected',
      authReason: 'rate_limited',
      responseCode: 429,
    }),
  );
  expect((await fetch(`${base}/api/domain`)).status).toBe(200);
});
it('returns parse errors without exposing internals', async () => {
  await start();
  const response = await fetch(`${base}/mcp`, {
    method: 'POST',
    headers: {'x-api-key': 'alice', 'Content-Type': 'application/json'},
    body: '{broken',
  });
  expect(response.status).toBe(400);
  expect((await response.json()).error.code).toBe(-32700);
});
it('preserves SDK DELETE, unsupported-method, accept and notification behavior', async () => {
  await start();
  expect((await fetch(`${base}/mcp`, {method: 'DELETE', headers: {'x-api-key': 'alice'}})).status).toBe(200);
  expect((await fetch(`${base}/mcp`, {method: 'PUT', headers: {'x-api-key': 'alice'}})).status).toBe(405);
  expect((await fetch(`${base}/mcp`, {headers: {'x-api-key': 'alice'}})).status).toBe(406);
  expect((await request({jsonrpc: '2.0', method: 'notifications/initialized'})).status).toBe(202);
  expect((await request({invalid: 'payload'})).status).toBe(400);
});
it('closes the transport on connection failures', async () => {
  await start();
  vi.spyOn(McpServer.prototype, 'connect').mockRejectedValueOnce(new Error('secret'));
  const close = vi.spyOn(McpServer.prototype, 'close');
  const response = await request(rpc('tools/list'));
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({error: 'Internal Server Error'});
  expect(close).toHaveBeenCalledOnce();
});
it('closes failed handlers and can shut down active SSE connections', async () => {
  await start();
  vi.spyOn(StreamableHTTPServerTransport.prototype, 'handleRequest').mockRejectedValueOnce(new Error('secret'));
  const close = vi.spyOn(McpServer.prototype, 'close');
  expect((await request(rpc('tools/list'))).status).toBe(500);
  expect(close).toHaveBeenCalledOnce();
  const stream = await fetch(`${base}/mcp`, {headers: {'x-api-key': 'alice', Accept: 'text/event-stream'}});
  expect(stream.status).toBe(200);
  await closeMcpServers();
  await stream.text();
});
it('does not send MCP subpaths through domain middleware', async () => {
  await start();
  expect((await fetch(`${base}/mcp/unknown`, {headers: {'x-api-key': 'alice'}})).status).toBe(404);
});

it('rejects foreign preflight origins before CORS and permits trusted preflights', async () => {
  await start();
  const headers = {Origin: 'https://foreign.example', 'Access-Control-Request-Method': 'POST'};
  expect((await fetch(`${base}/mcp`, {method: 'OPTIONS', headers})).status).toBe(403);
  headers.Origin = 'http://localhost:3000';
  expect((await fetch(`${base}/mcp`, {method: 'OPTIONS', headers})).status).toBe(204);
  expect(mocks.exchange).not.toHaveBeenCalled();
});
it('uses the independent Redis limiter when available', async () => {
  mocks.config.rateLimit.enabled = true;
  mocks.config.redis.url = 'redis://unit';
  await start();
  expect((await request(rpc('tools/list'))).status).toBe(200);
  expect(mocks.redisCall).toHaveBeenCalledWith('EVALSHA', 'sha', '1', expect.stringContaining('mcp:'), '0', '60000');
});
it('waits for Redis readiness and both scripts before returning the app', async () => {
  mocks.config.rateLimit.enabled = true;
  mocks.config.redis.url = 'redis://unit';
  const connection = Promise.withResolvers<void>();
  const script = Promise.withResolvers<string>();
  mocks.connectRedis.mockReturnValueOnce(connection.promise);
  mocks.redisCall.mockResolvedValueOnce('sha').mockReturnValueOnce(script.promise);
  const ready = vi.fn();
  const app = createApp().then(ready);
  expect(mocks.redisCall).not.toHaveBeenCalled();
  connection.resolve();
  await vi.waitFor(() => expect(mocks.redisCall).toHaveBeenCalledTimes(2));
  expect(ready).not.toHaveBeenCalled();
  script.resolve('sha');
  await app;
  expect(ready).toHaveBeenCalledOnce();
});
it('rejects startup before loading scripts when Redis cannot connect', async () => {
  mocks.config.rateLimit.enabled = true;
  mocks.config.redis.url = 'redis://unit';
  mocks.connectRedis.mockRejectedValueOnce(new Error('connection refused'));
  await expect(createApp()).rejects.toThrow('connection refused');
  expect(mocks.redisCall).not.toHaveBeenCalled();
});
it('rejects startup if either Redis script fails to load', async () => {
  mocks.config.rateLimit.enabled = true;
  mocks.config.redis.url = 'redis://unit';
  mocks.redisCall.mockRejectedValue(new Error('SCRIPT LOAD denied'));
  await expect(createMcpRouter()).rejects.toThrow('SCRIPT LOAD denied');
  expect(mocks.redisCall).toHaveBeenCalledTimes(2);
});
it('blocks requests before authentication when Redis fails after startup', async () => {
  mocks.config.rateLimit.enabled = true;
  mocks.config.redis.url = 'redis://unit';
  await start();
  mocks.redisCall.mockRejectedValue(new Error('disconnected'));
  expect((await request(rpc('tools/list'))).status).toBe(500);
  expect(mocks.exchange).not.toHaveBeenCalled();
});
it('returns 413 for oversized requests', async () => {
  await start();
  expect((await request({large: 'x'.repeat(110_000)})).status).toBe(413);
});
it('refuses new MCP processing once shutdown begins', async () => {
  await start();
  await closeMcpServers();
  expect((await request(rpc('tools/list'))).status).toBe(503);
});
