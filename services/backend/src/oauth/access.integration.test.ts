import {randomUUID} from 'node:crypto';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import express from 'express';
import {MemoryStore} from 'express-rate-limit';
import {exportJWK, generateKeyPair, SignJWT, type JWTPayload} from 'jose';
import {afterAll, beforeAll, beforeEach, expect, it, vi} from 'vite-plus/test';
import {allowed, enforceDelegation, mountMcpAccess} from './access';

const state = vi.hoisted(() => ({
  grant: vi.fn(),
  session: vi.fn(),
  sign: vi.fn(),
  keys: vi.fn(),
  user: vi.fn(),
  logs: {debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn()},
}));
vi.mock('../config', () => ({
  config: {auth: {baseUrl: 'https://api.test'}, mcp: {resource: 'https://mcp.test/mcp', serviceSecret: 'private'}},
}));
vi.mock('../auth', () => ({auth: {api: {getSession: state.session, signJWT: state.sign, getJwks: state.keys}}}));
vi.mock('../db', () => ({db: {query: {oauthConsent: {findFirst: state.grant}, user: {findFirst: state.user}}}}));
vi.mock('../lib/logger', () => ({
  logger: {...state.logs, child: () => state.logs, trace: vi.fn(), fatal: vi.fn()},
}));
const id = randomUUID();
const item = '/api/budget/' + id;
it.each([
  ['GET', '/api/recurringPayment/occurrences', 'read', true],
  ['GET', '/api/attachment/' + id, 'read', false],
  ['GET', '/api/transaction/' + id + '/attachments', 'read attachments', true],
  ['GET', '/api/transaction/' + id + '/attachments', 'attachments', false],
  ['POST', '/api/category', 'write', true],
  ['POST', item, 'write', false],
  ['PUT', item, 'write', false],
  ['PUT', item, 'write destructive', true],
  ['PUT', '/api/category/' + id, 'write', true],
  ['DELETE', item, 'write', false],
  ['DELETE', item, 'destructive', false],
  ['DELETE', item, 'write destructive', true],
  ['DELETE', '/api/category', 'write destructive', false],
  ['PATCH', item, 'write', false],
  ['GET', '/api/me', 'read', false],
  ['POST', '/api/transaction/batch', 'write', false],
] as const)('%s %s with %s', (method, path, permissions, result) => {
  expect(
    allowed(
      method,
      path,
      {categories: []},
      permissions.split(' ').map(s => 'mcp:' + s),
    ),
  ).toBe(result);
});

const stores = {exchange: new MemoryStore(), delegation: new MemoryStore()};
let server: Server;
let url: string;
let issue: (payload: JWTPayload, typ?: string) => Promise<string>;
beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  const jwk = await exportJWK(pair.publicKey);
  state.keys.mockResolvedValue({keys: [jwk]});
  issue = (payload, typ = 'JWT') => new SignJWT(payload).setProtectedHeader({alg: 'ES256', typ}).sign(pair.privateKey);
  state.sign.mockImplementation(async ({body}) => ({token: await issue(body.payload)}));
  const app = express();
  mountMcpAccess(app, stores);
  app.use(express.json(), enforceDelegation);
  app.use((req, res) => res.json({id: req.context?.user?.id}));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});
afterAll(() => {
  server.close();
});
beforeEach(async () => {
  vi.clearAllMocks();
  await Promise.all([stores.exchange.resetAll(), stores.delegation.resetAll()]);
  state.grant.mockResolvedValue({scopes: ['mcp:tools', 'mcp:read']});
  state.user.mockResolvedValue({id: 'owner'});
  state.session.mockResolvedValue({user: {id: 'owner'}});
});
const basic = 'Basic ' + btoa('budgetbuddy-mcp:private');
function swap(credential: string, kind = 'oauth', authorization = basic) {
  return fetch(url + '/api/mcp/exchange', {
    method: 'POST',
    headers: {authorization, 'content-type': 'application/json'},
    body: JSON.stringify({kind, credential}),
  });
}
function read(token: string, path = '/api/transaction') {
  return fetch(url + path, {headers: {authorization: 'Bearer mcp_' + token}});
}
function oauth(overrides: JWTPayload = {}) {
  const iat = Math.floor(Date.now() / 1000);
  return issue(
    {
      iat,
      exp: iat + 60,
      azp: 'client',
      sub: 'owner',
      connection: id,
      scope: 'mcp:tools mcp:read offline_access',
      aud: 'https://mcp.test/mcp',
      iss: 'https://api.test/api/auth',
      ...overrides,
    },
    'at+jwt',
  );
}
it('blocks excess exchanges before credential lookup without blocking delegated requests', async () => {
  const {accessToken} = await (await swap('key', 'api-key')).json();
  state.session.mockResolvedValue(null);
  for (let i = 0; i < 120; i++) {
    expect((await swap('invalid', 'api-key')).status).toBe(401);
  }
  state.session.mockClear();
  expect((await swap('invalid', 'api-key')).status).toBe(429);
  expect(state.session).not.toHaveBeenCalled();
  expect((await read(accessToken)).status).toBe(200);
});

it('limits failed delegations before key lookup and excludes scope denials and ordinary requests', async () => {
  const token = await oauth();
  const {accessToken} = await (await swap(token)).json();
  expect((await read(accessToken, '/api/attachment/' + id)).status).toBe(403);
  for (let i = 0; i < 120; i++) {
    expect((await read('invalid')).status).toBe(401);
  }
  state.keys.mockClear();
  expect((await read('invalid')).status).toBe(429);
  expect(state.keys).not.toHaveBeenCalled();
  expect((await fetch(url + '/api/transaction')).status).toBe(200);
  expect((await swap(token)).status).toBe(200);
});

it('logs exchange and delegation outcomes with safe auth fields', async () => {
  const credential = 'private-api-credential-value';
  const response = await swap(credential, 'api-key');
  expect(response.status).toBe(200);
  expect(state.logs.info).toHaveBeenCalledWith(
    'MCP auth exchange completed',
    expect.objectContaining({
      authStage: 'exchange',
      authMethod: 'api-key',
      authOutcome: 'succeeded',
      scopeCount: 5,
      responseCode: 200,
      delegationTtlSeconds: 30,
      durationMs: expect.any(Number),
    }),
  );
  expect(state.logs.debug).toHaveBeenCalledWith(
    'MCP auth exchange details',
    expect.objectContaining({scopes: expect.stringContaining('mcp:tools')}),
  );
  const {accessToken} = await response.json();
  expect((await read(accessToken)).status).toBe(200);
  expect(state.logs.debug).toHaveBeenCalledWith(
    'MCP delegated request authenticated',
    expect.objectContaining({
      authStage: 'delegation',
      authMethod: 'oauth',
      authOutcome: 'succeeded',
      method: 'GET',
      route: '/api/transaction',
      scopeCount: 5,
      durationMs: expect.any(Number),
    }),
  );
  expect(JSON.stringify([state.logs.info.mock.calls, state.logs.debug.mock.calls])).not.toContain(credential);
  expect(JSON.stringify([state.logs.info.mock.calls, state.logs.debug.mock.calls])).not.toContain('private');
});

it('omits unknown API paths from delegated auth logs', async () => {
  expect((await read('invalid', '/api/PrivateCredentialValue')).status).toBe(401);
  expect(state.logs.warn.mock.calls.at(-1)?.[1]).not.toHaveProperty('route');
  expect(JSON.stringify(state.logs.warn.mock.calls)).not.toContain('PrivateCredentialValue');
  expect((await read('invalid', '/api/transactional')).status).toBe(401);
  expect(state.logs.warn.mock.calls.at(-1)?.[1]).not.toHaveProperty('route');
  expect((await read('invalid', '/api/transaction/123')).status).toBe(401);
  expect(state.logs.warn.mock.calls.at(-1)?.[1]).toMatchObject({route: '/api/transaction'});
});

it('logs rejected exchanges and delegated scope denials safely', async () => {
  const invalid = 'private-invalid-credential';
  state.session.mockResolvedValueOnce(null);
  expect((await swap(invalid, 'api-key')).status).toBe(401);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP auth exchange rejected',
    expect.objectContaining({
      authStage: 'credential',
      authMethod: 'api-key',
      authOutcome: 'rejected',
      authReason: 'invalid_credential',
      responseCode: 401,
    }),
  );
  state.session.mockResolvedValue({user: {id: 'owner'}});
  const token = await oauth();
  const {accessToken} = await (await swap(token)).json();
  expect((await read(accessToken, '/api/attachment/' + id)).status).toBe(403);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP delegated request denied',
    expect.objectContaining({
      authStage: 'scope',
      authMethod: 'oauth',
      authOutcome: 'denied',
      authReason: 'insufficient_scope',
      method: 'GET',
      route: '/api/attachment',
      requiredScope: expect.stringContaining('mcp:attachments'),
      responseCode: 403,
    }),
  );
  expect(JSON.stringify([state.logs.warn.mock.calls, state.logs.debug.mock.calls])).not.toContain(invalid);
});

it('logs exchange service, payload and upstream failures', async () => {
  expect((await swap('key', 'api-key', '')).status).toBe(401);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP auth exchange rejected',
    expect.objectContaining({authStage: 'service', authReason: 'service_auth_failed', responseCode: 401}),
  );
  expect((await swap('', 'api-key')).status).toBe(400);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP auth exchange rejected',
    expect.objectContaining({authStage: 'payload', authReason: 'invalid_payload', responseCode: 400}),
  );
  state.session.mockRejectedValueOnce({statusCode: 429});
  expect((await swap('key', 'api-key')).status).toBe(429);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP auth exchange rejected',
    expect.objectContaining({authReason: 'rate_limited', upstreamStatus: 429, responseCode: 429}),
  );
  state.session.mockRejectedValueOnce(new Error('private database credential'));
  expect((await swap('key', 'api-key')).status).toBe(503);
  expect(state.logs.error).toHaveBeenCalledWith(
    'MCP auth exchange failed',
    expect.any(Error),
    expect.objectContaining({authReason: 'service_unavailable', responseCode: 503}),
  );
  expect(JSON.stringify(state.logs.error.mock.calls)).not.toContain('private database credential');
});

it('preserves rate-limit errors thrown during API-key lookup', async () => {
  state.session.mockRejectedValueOnce({statusCode: 403, body: {code: 'RATE_LIMITED'}});
  expect((await swap('key', 'api-key')).status).toBe(429);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP auth exchange rejected',
    expect.objectContaining({authReason: 'rate_limited', upstreamStatus: 429, responseCode: 429}),
  );
});

it('logs delegated token, grant and user failures', async () => {
  expect((await read('invalid')).status).toBe(401);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP delegated request rejected',
    expect.objectContaining({authReason: 'invalid_credential', responseCode: 401}),
  );
  const token = await oauth();
  const {accessToken} = await (await swap(token)).json();
  state.grant.mockResolvedValueOnce(null);
  expect((await read(accessToken)).status).toBe(401);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP delegated request rejected',
    expect.objectContaining({authReason: 'grant_inactive', responseCode: 401}),
  );
  const {accessToken: second} = await (await swap(token)).json();
  state.user.mockResolvedValueOnce(null);
  expect((await read(second)).status).toBe(401);
  expect(state.logs.warn).toHaveBeenCalledWith(
    'MCP delegated request rejected',
    expect.objectContaining({authReason: 'user_missing', responseCode: 401}),
  );
  const {accessToken: third} = await (await swap(token)).json();
  state.keys.mockRejectedValueOnce(new Error('private database credential'));
  expect((await read(third)).status).toBe(503);
  expect(state.logs.error).toHaveBeenCalledWith(
    'MCP delegated authentication failed',
    expect.any(Error),
    expect.objectContaining({authOutcome: 'failed', responseCode: 503}),
  );
});

it('checks the live grant again on every REST request', async () => {
  const token = await oauth();
  const response = await swap(token);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const {accessToken, scopes} = await response.json();
  expect(scopes).toEqual(['mcp:tools', 'mcp:read']);
  expect((await read(token)).status).toBe(401);
  expect(await (await read(accessToken)).json()).toEqual({id: 'owner'});
  expect((await read(accessToken, '/api/attachment/' + id)).status).toBe(403);
  state.grant.mockResolvedValue(null);
  expect((await read(accessToken)).status).toBe(401);
  expect((await swap(token)).status).toBe(401);
});
it('rejects invalid credentials and permissions outside the grant', async () => {
  for (const claims of [
    {scope: 'mcp:tools mcp:write'},
    {scope: 'mcp:read'},
    {connection: null},
    {exp: 1},
    {aud: 'other'},
    {scope: 'mcp:tools unknown'},
  ]) {
    expect((await swap(await oauth(claims))).status).toBe(401);
  }
  expect((await swap('invalid')).status).toBe(401);
  expect((await swap('key', 'api-key', '')).status).toBe(401);
  expect((await swap('key', 'api-key', basic.replace(/.$/, '!'))).status).toBe(401);
  expect((await swap('', 'api-key')).status).toBe(400);
});
it('uses the key owner and fails closed on errors', async () => {
  const {accessToken} = await (await swap('key', 'api-key')).json();
  expect(await (await read(accessToken)).json()).toEqual({id: 'owner'});
  state.user.mockResolvedValue(null);
  expect((await read(accessToken)).status).toBe(401);
  state.user.mockRejectedValueOnce(new Error());
  expect((await read(accessToken)).status).toBe(503);
  state.session.mockResolvedValue(null);
  expect((await swap('key', 'api-key')).status).toBe(401);
  for (const statusCode of [401, 403, 429, 500]) {
    state.session.mockRejectedValueOnce({statusCode});
    expect((await swap('key', 'api-key')).status).toBe(
      statusCode === 500 ? 503 : statusCode === 403 ? 401 : statusCode,
    );
  }
});
