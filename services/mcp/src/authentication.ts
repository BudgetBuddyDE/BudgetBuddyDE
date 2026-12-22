import {Api, BackendError} from '@budgetbuddyde/api';
import {identify} from '@budgetbuddyde/logger/node';
import type {RequestHandler} from 'express';
import {config} from './config';
import {logger} from './lib/logger';

const authLogger = logger.child({module: 'auth'});
export const api = new Api(config.backend);
const metadata = new URL('/.well-known/oauth-protected-resource/mcp', config.resource).href;

function oauthFailureReason(header: string | null) {
  const error = /(?:^|[\s,])error="([^"]+)"/i.exec(header ?? '')?.[1];
  return error === 'insufficient_scope' ? 'insufficient_scope' : 'invalid_credential';
}

function safeToolName(name: string) {
  return /^[a-z][a-z0-9_]{0,63}$/.test(name) ? name : undefined;
}

export const authenticate: RequestHandler = async (req, res, next) => {
  const started = performance.now();
  res.setHeader('Cache-Control', 'no-store');
  const key = req.get('x-api-key')?.trim();
  const header = req.get('authorization') ?? '';
  const match = /^(Bearer|DPoP)\s+(\S+)$/i.exec(header);
  const credential = key || match?.[2];
  const authMethod = key ? 'api-key' : credential ? 'oauth' : 'none';
  const authScheme = key ? 'none' : match?.[1].toLowerCase() === 'dpop' ? 'dpop' : credential ? 'bearer' : 'none';
  res.locals.authMethod = authMethod;
  res.locals.authScheme = authScheme;
  const challenge = 'Bearer resource_metadata="' + metadata + '"';
  if (!credential) {
    authLogger.warn('MCP authentication rejected', {
      authStage: 'credential',
      authMethod,
      authScheme,
      authOutcome: 'rejected',
      authReason: 'missing_credential',
      responseCode: 401,
      durationMs: performance.now() - started,
    });
    res.set('WWW-Authenticate', challenge).status(401).json({error: 'Unauthorized'});
    return;
  }
  const oauth = !key && (credential.includes('.') || match?.[1].toLowerCase() === 'dpop');
  try {
    if (oauth) {
      const {validate} = await import('./oauth');
      const headers = new Headers({authorization: header});
      const proof = req.get('dpop');
      if (proof) headers.set('dpop', proof);
      const validationStarted = performance.now();
      const response = await validate(new Request(config.resource, {method: req.method, headers}));
      const validationDurationMs = performance.now() - validationStarted;
      if (!response.ok) {
        const wwwAuthenticate = response.headers.get('www-authenticate');
        authLogger.warn('MCP OAuth token rejected', {
          authStage: 'token',
          authMethod: 'oauth',
          authScheme,
          authOutcome: 'rejected',
          authReason: oauthFailureReason(wwwAuthenticate),
          responseCode: response.status,
          durationMs: performance.now() - started,
        });
        res
          .set('WWW-Authenticate', wwwAuthenticate ?? challenge)
          .status(response.status)
          .json({error: 'Unauthorized'});
        return;
      }
      authLogger.debug('MCP OAuth token validated', {
        authStage: 'token',
        authMethod: 'oauth',
        authScheme,
        authOutcome: 'succeeded',
        durationMs: validationDurationMs,
      });
    }
    const exchangeStarted = performance.now();
    const [access, error] = await api.auth.mcp.exchange(
      {kind: oauth ? 'oauth' : 'api-key', credential},
      config.serviceSecret,
      AbortSignal.timeout(10000),
    );
    const exchangeDurationMs = performance.now() - exchangeStarted;
    if (error) throw error;
    identify(access.userPseudonym);
    res.locals.accessToken = access.accessToken;
    res.locals.scopes = access.scopes;
    res.locals.scopeCount = access.scopes.length;
    authLogger.info('MCP authentication succeeded', {
      authStage: 'exchange',
      authMethod,
      authScheme,
      authOutcome: 'succeeded',
      scopeCount: access.scopes.length,
      durationMs: performance.now() - started,
    });
    authLogger.debug('MCP authentication exchange details', {
      authStage: 'exchange',
      authMethod,
      authScheme,
      authOutcome: 'succeeded',
      scopes: access.scopes.join(' '),
      scopeCount: access.scopes.length,
      durationMs: exchangeDurationMs,
    });
    next();
  } catch (error) {
    const status = error instanceof BackendError ? error.statusCode : 503;
    const upstreamStatus = error instanceof BackendError ? error.statusCode : undefined;
    const durationMs = performance.now() - started;
    if (status === 401 || status === 403) {
      authLogger.warn('MCP authentication rejected', {
        authStage: 'exchange',
        authMethod,
        authScheme,
        authOutcome: 'rejected',
        authReason: 'invalid_credential',
        ...(upstreamStatus && {upstreamStatus}),
        responseCode: 401,
        durationMs,
      });
      res.set('WWW-Authenticate', challenge).status(401).json({error: 'Unauthorized'});
    } else if (status === 429) {
      authLogger.warn('MCP authentication rate limited', {
        authStage: 'exchange',
        authMethod,
        authScheme,
        authOutcome: 'rejected',
        authReason: 'rate_limited',
        upstreamStatus: 429,
        responseCode: 429,
        durationMs,
      });
      res.status(429).json({error: 'Too many requests. Please try again later.'});
    } else {
      authLogger.error('Authentication service unavailable', new Error('Authentication service unavailable'), {
        authStage: 'exchange',
        authMethod,
        authScheme,
        authOutcome: 'failed',
        authReason: 'service_unavailable',
        ...(upstreamStatus && {upstreamStatus}),
        responseCode: 503,
        durationMs,
      });
      res.status(503).json({error: 'Authentication failed'});
    }
  }
};

export const authorizeTool: RequestHandler = (req, res, next) => {
  const params = req.body?.params;
  if (req.body?.method !== 'tools/call' || typeof params?.name !== 'string') {
    next();
    return;
  }
  const name = params.name;
  const tool = safeToolName(name);
  const authMethod = res.locals.authMethod ?? 'none';
  const scopes: string[] = Array.isArray(res.locals.scopes) ? res.locals.scopes : [];
  const required = ['mcp:tools', /^(list|get)_/.test(name) ? 'mcp:read' : 'mcp:write'];
  if (name === 'get_attachment' || name === 'list_transaction_attachments') required.push('mcp:attachments');
  if (name.startsWith('delete_') || (name === 'update_budget' && params.arguments?.categories !== undefined))
    required.push('mcp:destructive');
  if (required.every(scope => scopes.includes(scope))) {
    authLogger.debug('MCP tool authorized', {
      authStage: 'scope',
      authMethod,
      authOutcome: 'succeeded',
      ...(tool && {tool}),
      scopeCount: scopes.length,
    });
    next();
    return;
  }
  const missing = required.filter(scope => !scopes.includes(scope));
  authLogger.warn('MCP tool authorization denied', {
    authStage: 'scope',
    authMethod,
    authOutcome: 'denied',
    authReason: 'insufficient_scope',
    ...(tool && {tool}),
    requiredScope: missing.join(' '),
    scopeCount: scopes.length,
    responseCode: 403,
  });
  authLogger.debug('MCP tool authorization details', {
    authStage: 'scope',
    authMethod,
    authOutcome: 'denied',
    authReason: 'insufficient_scope',
    ...(tool && {tool}),
    requiredScope: missing.join(' '),
    missingScopeCount: missing.length,
    scopeCount: scopes.length,
    scopes: scopes.join(' '),
    responseCode: 403,
  });
  res
    .set(
      'WWW-Authenticate',
      'Bearer error="insufficient_scope", scope="' + required.join(' ') + '", resource_metadata="' + metadata + '"',
    )
    .status(403)
    .json({error: 'insufficient_scope'});
};
