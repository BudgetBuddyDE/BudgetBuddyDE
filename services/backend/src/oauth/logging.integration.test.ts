import type {AddressInfo} from 'node:net';
import express from 'express';
import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';

const mocks = vi.hoisted(() => {
  const logger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  logger.child.mockReturnValue(logger);
  const returning = vi.fn(async (): Promise<unknown[]> => []);
  const where = vi.fn(() => ({returning}));
  const remove = vi.fn(() => ({where}));
  const db = {
    query: {
      oauthConsent: {findFirst: vi.fn()},
      session: {findFirst: vi.fn()},
    },
    delete: remove,
    transaction: vi.fn(async (callback: (tx: {delete: typeof remove}) => unknown) => callback({delete: remove})),
  };
  return {
    config: {
      mcp: {resource: 'http://localhost:8070/mcp', webOrigin: 'http://localhost:3000'},
      auth: {secret: 'test-secret', redis: {url: undefined as string | undefined}},
    },
    logger,
    db,
    returning,
    where,
    getSession: vi.fn(),
    getOAuthClientPublic: vi.fn(),
    verifyOAuthQueryParams: vi.fn(),
    identify: vi.fn(),
    pseudonym: vi.fn(() => 'usr_pseudonym'),
    mcp: vi.fn((options: unknown) => ({id: 'oauth-provider', options})),
    jwt: vi.fn(() => ({id: 'jwt'})),
    cimd: vi.fn(() => ({id: 'cimd'})),
    fetchClientMetadataResource: vi.fn(),
  };
});

vi.mock('@better-auth/cimd', () => ({cimd: mocks.cimd}));
vi.mock('@better-auth/cimd/node', () => ({fetchClientMetadataResource: mocks.fetchClientMetadataResource}));
vi.mock('@better-auth/mcp', () => ({mcp: mocks.mcp}));
vi.mock('better-auth/api', () => ({
  APIError: class APIError extends Error {},
  createAuthMiddleware: (handler: unknown) => handler,
}));
vi.mock('better-auth/plugins', () => ({jwt: mocks.jwt}));
vi.mock('@budgetbuddyde/logger/node', () => ({identify: mocks.identify, pseudonym: mocks.pseudonym}));
vi.mock('../auth', () => ({
  auth: {api: {getSession: mocks.getSession, getOAuthClientPublic: mocks.getOAuthClientPublic}},
}));
vi.mock('../config', () => ({config: mocks.config}));
vi.mock('../db', () => ({db: mocks.db}));
vi.mock('../lib/logger', () => ({logger: mocks.logger}));
vi.mock('@better-auth/oauth-provider', () => ({verifyOAuthQueryParams: mocks.verifyOAuthQueryParams}));

import {connections} from './connections';
import {beginAuthorization, defaultScope, oauthPlugins} from './provider';

const providerOptions = (
  oauthPlugins().find(plugin => plugin.id === 'oauth-provider') as {
    options: {
      customAccessTokenClaims(input: {
        referenceId?: string;
        user?: {id: string};
        scopes: string[];
      }): Promise<{connection?: string}>;
    };
  }
).options;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.pseudonym.mockReturnValue('usr_pseudonym');
  mocks.getSession.mockReset();
  mocks.getOAuthClientPublic.mockReset();
  mocks.verifyOAuthQueryParams.mockReset();
  mocks.identify.mockClear();
  mocks.pseudonym.mockClear();
  mocks.db.query.oauthConsent.findFirst.mockReset();
  mocks.db.query.session.findFirst.mockReset();
  mocks.db.delete.mockClear();
  mocks.db.transaction.mockClear();
  mocks.where.mockClear();
  mocks.returning.mockReset();
  mocks.returning.mockResolvedValue([]);
});

function response(overrides: Record<string, unknown> = {}) {
  return {sendStatus: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn(), locals: {}, ...overrides};
}

async function withServer(callback: (base: string) => Promise<void>) {
  const app = express();
  app.use('/api/auth/mcp', connections());
  const server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    await callback(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth/mcp`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

describe('OAuth provider logging', () => {
  it('logs rejected API-key authorization and applies default scope safely', async () => {
    const res = response();
    const next = vi.fn();
    beginAuthorization(
      {headers: {'x-api-key': 'bb-private-key'}, path: '/oauth2/authorize', method: 'GET'} as never,
      res as never,
      next,
    );
    expect(res.sendStatus).toHaveBeenCalledWith(401);
    expect(next).not.toHaveBeenCalled();
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'OAuth authorization rejected',
      expect.objectContaining({
        authStage: 'credential',
        authMethod: 'api-key',
        authOutcome: 'rejected',
        authReason: 'api_key_not_allowed',
        responseCode: 401,
      }),
    );
    expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('bb-private-key');

    const allowed = vi.fn();
    beginAuthorization({headers: {}, path: '/oauth2/authorize', method: 'GET'} as never, response() as never, allowed);
    expect(allowed).toHaveBeenCalledOnce();

    const scope = await (defaultScope as unknown as (ctx: unknown) => Promise<unknown>)({
      path: '/oauth2/authorize',
      method: 'GET',
      query: {},
    });
    expect(scope).toEqual({context: {query: {scope: 'mcp:tools'}}});
    expect(mocks.logger.debug).toHaveBeenCalledWith(
      'Default OAuth scope applied',
      expect.objectContaining({authStage: 'scope', scopes: 'mcp:tools', method: 'GET'}),
    );
  });

  it('logs OAuth access token claims outcomes without identifiers', async () => {
    await expect(
      providerOptions.customAccessTokenClaims({user: {id: 'raw-user'}, scopes: ['mcp:tools']}),
    ).rejects.toThrow();
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'OAuth access token claims rejected',
      expect.objectContaining({authReason: 'invalid_permission', responseCode: 401}),
    );

    mocks.db.query.oauthConsent.findFirst.mockResolvedValueOnce(undefined);
    await expect(
      providerOptions.customAccessTokenClaims({
        referenceId: 'connection-id',
        user: {id: 'raw-user'},
        scopes: ['mcp:tools'],
      }),
    ).rejects.toThrow();
    expect(mocks.logger.warn).toHaveBeenCalledWith(
      'OAuth access token claims rejected',
      expect.objectContaining({authReason: 'grant_inactive', scopeCount: 1, responseCode: 401}),
    );

    mocks.db.query.oauthConsent.findFirst.mockResolvedValueOnce({scopes: ['mcp:tools', 'mcp:read']});
    await expect(
      providerOptions.customAccessTokenClaims({
        referenceId: 'connection-id',
        user: {id: 'raw-user'},
        scopes: ['mcp:tools', 'mcp:read'],
      }),
    ).resolves.toEqual({connection: 'connection-id'});
    expect(mocks.pseudonym).toHaveBeenCalledWith('raw-user');
    expect(mocks.identify).toHaveBeenCalledWith('usr_pseudonym');
    expect(mocks.logger.debug).toHaveBeenCalledWith(
      'OAuth access token claims issued',
      expect.objectContaining({
        authStage: 'sign',
        authOutcome: 'succeeded',
        scopeCount: 2,
        scopes: 'mcp:tools mcp:read',
      }),
    );
    const logs = JSON.stringify([mocks.logger.warn.mock.calls, mocks.logger.debug.mock.calls]);
    expect(logs).not.toContain('raw-user');
    expect(logs).not.toContain('connection-id');
  });
});

describe('OAuth connection logging', () => {
  it('logs untrusted origins and missing sessions without request values', async () => {
    await withServer(async base => {
      const rejected = await fetch(`${base}/revoke`, {
        method: 'POST',
        headers: {origin: 'https://foreign.example', 'content-type': 'application/json'},
        body: '{}',
      });
      expect(rejected.status).toBe(403);
      await rejected.text();
      expect(mocks.logger.warn).toHaveBeenCalledWith(
        'OAuth connection request rejected',
        expect.objectContaining({
          authStage: 'origin',
          authOutcome: 'rejected',
          authReason: 'untrusted_origin',
          responseCode: 403,
        }),
      );
      expect(JSON.stringify(mocks.logger.warn.mock.calls)).not.toContain('foreign.example');

      mocks.getSession.mockResolvedValueOnce(null);
      const unauthenticated = await fetch(`${base}/revoke`, {
        method: 'POST',
        headers: {origin: 'http://localhost:3000', 'content-type': 'application/json'},
        body: '{}',
      });
      expect(unauthenticated.status).toBe(401);
      await unauthenticated.text();
      expect(mocks.logger.warn).toHaveBeenCalledWith(
        'OAuth connection request rejected',
        expect.objectContaining({authStage: 'session', authReason: 'invalid_credential', responseCode: 401}),
      );
    });
  });

  it('logs session context, preview outcomes and revocations safely', async () => {
    mocks.getSession.mockResolvedValue({
      user: {id: 'owner', email: 'secret@example.test'},
      session: {id: 'session'},
    });
    mocks.verifyOAuthQueryParams.mockResolvedValue(true);
    mocks.getOAuthClientPublic.mockResolvedValue({client_name: 'Test Client'});
    mocks.returning.mockResolvedValueOnce([{clientId: 'client', referenceId: 'reference'}]);

    await withServer(async base => {
      const headers = {origin: 'http://localhost:3000', 'content-type': 'application/json'};
      const rejected = await fetch(`${base}/preview`, {
        method: 'POST',
        headers,
        body: JSON.stringify({query: 'sig=invalid'}),
      });
      expect(rejected.status).toBe(400);
      await rejected.text();
      expect(mocks.logger.warn).toHaveBeenCalledWith(
        'OAuth preview rejected',
        expect.objectContaining({authStage: 'payload', authReason: 'invalid_payload', responseCode: 400}),
      );

      const query = new URLSearchParams([
        ['sig', 'signature'],
        ['ba_param', 'client_id'],
        ['ba_param', 'redirect_uri'],
        ['client_id', 'client'],
        ['redirect_uri', 'http://localhost/callback'],
      ]).toString();
      const preview = await fetch(`${base}/preview`, {
        method: 'POST',
        headers,
        body: JSON.stringify({query}),
      });
      expect(preview.status).toBe(200);
      await preview.json();
      expect(mocks.logger.debug).toHaveBeenCalledWith(
        'OAuth preview prepared',
        expect.objectContaining({authStage: 'payload', authOutcome: 'succeeded', responseCode: 200}),
      );

      const invalidRevoke = await fetch(`${base}/revoke`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      expect(invalidRevoke.status).toBe(400);
      await invalidRevoke.text();
      expect(mocks.logger.warn).toHaveBeenCalledWith(
        'OAuth connection revoke rejected',
        expect.objectContaining({authReason: 'invalid_payload', responseCode: 400}),
      );

      const revoked = await fetch(`${base}/revoke`, {
        method: 'POST',
        headers,
        body: JSON.stringify({id: 'grant'}),
      });
      expect(revoked.status).toBe(200);
      expect(await revoked.json()).toEqual({revoked: true});
      expect(mocks.logger.debug).toHaveBeenCalledWith(
        'OAuth connection context set',
        expect.objectContaining({authStage: 'session', authOutcome: 'succeeded'}),
      );
      expect(mocks.logger.debug).toHaveBeenCalledWith(
        'OAuth connection revoked',
        expect.objectContaining({authOutcome: 'succeeded', responseCode: 200}),
      );
      expect(mocks.identify).toHaveBeenCalledWith('usr_pseudonym');
      const logs = JSON.stringify([mocks.logger.debug.mock.calls, mocks.logger.warn.mock.calls]);
      expect(logs).not.toContain('secret@example.test');
      expect(logs).not.toContain('owner');
    });
  });
});
