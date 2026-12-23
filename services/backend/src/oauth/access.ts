import {timingSafeEqual} from 'node:crypto';
import {McpCredential, mcpScopes} from '@budgetbuddyde/api';
import {pseudonym, identify, operation} from '@budgetbuddyde/logger/node';
import express, {type Express, type Request, type RequestHandler} from 'express';
import rateLimit, {type Store} from 'express-rate-limit';
import {createLocalJWKSet, errors, jwtVerify} from 'jose';
import {z} from 'zod';
import {auth} from '../auth';
import {config} from '../config';
import {db} from '../db';
import {logger} from '../lib/logger';
import {ApiResponse, HTTPStatusCode} from '../models';

const authLogger = logger.child({module: 'auth.mcp'});
const scopesSchema = z.array(z.enum(mcpScopes));
const permission = z.discriminatedUnion('kind', [
  z.object({kind: z.literal('oauth'), connection: z.string().uuid(), client: z.string().min(1)}),
  z.object({kind: z.literal('api-key')}),
]);
type Permission = z.infer<typeof permission>;
type Principal = {userId: string; scopes: string[]; source: Permission};
type AuthFailureReason =
  | 'invalid_credential'
  | 'expired_credential'
  | 'invalid_claims'
  | 'invalid_permission'
  | 'grant_inactive'
  | 'user_missing'
  | 'client_mismatch';
type VerifyFailureReason = 'invalid_credential' | 'expired_credential' | 'invalid_claims';
type AuthResult = {ok: true; principal: Principal} | {ok: false; reason: AuthFailureReason};
type VerifyResult =
  | {ok: true; userId: string; scopes: string[]; client: string; connection: unknown; source: unknown}
  | {ok: false; reason: VerifyFailureReason};
const serviceId = 'budgetbuddy-mcp';
const issuer = () => config.auth.baseUrl + '/api/auth';
const audience = () => config.auth.baseUrl + '/api';
const safeRoute = (path: string) =>
  /^\/api\/(?:transaction|category|budget|paymentMethod|recurringPayment|attachment|application|insights|preference)(?=\/|$)/.exec(
    path,
  )?.[0];

function failureStage(reason: AuthFailureReason) {
  if (reason === 'expired_credential' || reason === 'invalid_claims') return 'token';
  if (reason === 'invalid_permission' || reason === 'grant_inactive' || reason === 'client_mismatch') return 'grant';
  return 'credential';
}

async function verify(token: string, target: string, typ?: string): Promise<VerifyResult> {
  const keys = await auth.api.getJwks();
  try {
    const {payload} = await jwtVerify(token, createLocalJWKSet(keys), {
      issuer: issuer(),
      audience: target,
      typ,
      requiredClaims: ['sub', 'exp', 'iat', 'azp', 'scope'],
    });
    const parsed = scopesSchema.safeParse(typeof payload.scope === 'string' ? payload.scope.split(' ') : null);
    if (!parsed.success || !parsed.data.includes('mcp:tools') || !payload.sub || typeof payload.azp !== 'string')
      return {ok: false, reason: 'invalid_claims'};
    return {
      ok: true,
      userId: payload.sub,
      scopes: parsed.data,
      client: payload.azp,
      connection: payload.connection,
      source: payload.source,
    };
  } catch (error) {
    if (error instanceof errors.JOSEError) {
      const reason =
        error instanceof errors.JWTExpired
          ? 'expired_credential'
          : error instanceof errors.JWTClaimValidationFailed
            ? 'invalid_claims'
            : 'invalid_credential';
      return {ok: false, reason};
    }
    throw error;
  }
}

async function active({userId, source, scopes}: Principal) {
  if (source.kind === 'api-key') return true;
  const grant = await db.query.oauthConsent.findFirst({
    where: (c, {eq, and}) =>
      and(eq(c.referenceId, source.connection), eq(c.userId, userId), eq(c.clientId, source.client)),
  });
  return !!grant && scopes.every(scope => grant.scopes.includes(scope));
}

async function authenticate({kind, credential}: z.infer<typeof McpCredential>): Promise<AuthResult> {
  if (kind === 'api-key') {
    let session: Awaited<ReturnType<typeof auth.api.getSession>>;
    try {
      session = await auth.api.getSession({headers: new Headers({'x-api-key': credential})});
    } catch (error) {
      const failure = error as {statusCode?: number; body?: {code?: string}};
      if (failure.body?.code === 'RATE_LIMITED') throw error;
      if (failure.statusCode === 401 || failure.statusCode === 403) return {ok: false, reason: 'invalid_credential'};
      throw error;
    }
    if (!session?.user.id) return {ok: false, reason: 'invalid_credential'};
    return {
      ok: true,
      principal: {
        userId: session.user.id,
        scopes: mcpScopes.filter(s => s !== 'offline_access'),
        source: {kind: 'api-key'},
      },
    };
  }
  // The trusted MCP process has already checked any DPoP proof against the
  // public request. Independently validate the original token and consent here.
  const verified = await verify(credential, config.mcp.resource, 'at+jwt');
  if (!verified.ok) return verified;
  const source = permission.safeParse({kind, connection: verified.connection, client: verified.client});
  if (!source.success) return {ok: false, reason: 'invalid_permission'};
  const principal = {
    userId: verified.userId,
    source: source.data,
    scopes: verified.scopes.filter(s => s !== 'offline_access'),
  };
  return (await active(principal)) ? {ok: true, principal} : {ok: false, reason: 'grant_inactive'};
}

const delegatedToken = (req: Request) => /^Bearer mcp_(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];

export function mountMcpAccess(app: Express, stores?: {exchange: Store; delegation: Store}) {
  const options = {
    windowMs: 60_000,
    limit: 120,
    skipSuccessfulRequests: true,
    legacyHeaders: false,
    standardHeaders: 'draft-7' as const,
  };
  app.post(
    '/api/mcp/exchange',
    rateLimit({
      ...options,
      store: stores?.exchange,
      handler: (_req, res) => {
        authLogger.warn('MCP auth exchange rate limited', {
          authStage: 'exchange',
          authMethod: 'none',
          authOutcome: 'rejected',
          authReason: 'rate_limited',
          responseCode: 429,
        });
        res.sendStatus(429);
      },
    }),
    express.json({limit: '24kb'}),
    exchange,
  );
  app.use(
    rateLimit({
      ...options,
      store: stores?.delegation,
      skip: req => !delegatedToken(req),
      // A downstream scope denial or domain error is not an authentication failure.
      requestWasSuccessful: req => Boolean(req.context?.mcpScopes),
      handler: (req, res) => {
        const route = safeRoute(req.path);
        authLogger.warn('MCP delegated request rate limited', {
          authStage: 'rate_limit',
          authMethod: 'oauth',
          authOutcome: 'rejected',
          authReason: 'rate_limited',
          method: req.method,
          ...(route && {route}),
          responseCode: 429,
        });
        ApiResponse.expressBuilder(res)
          .withStatus(HTTPStatusCode.TOO_MANY_REQUESTS)
          .withMessage('Too many authentication attempts. Please try again later.')
          .buildAndSend();
      },
    }),
    delegatedContext,
  );
}

const exchange: RequestHandler = async (req, res) => {
  const started = performance.now();
  res.setHeader('Cache-Control', 'no-store');
  const secret = config.mcp.serviceSecret;
  const input = McpCredential.safeParse(req.body);
  const expected = Buffer.from('Basic ' + Buffer.from(serviceId + ':' + secret).toString('base64'));
  const provided = Buffer.from(req.headers.authorization ?? '');
  if (!secret || expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    authLogger.warn('MCP auth exchange rejected', {
      authStage: 'service',
      authMethod: 'none',
      authOutcome: 'rejected',
      authReason: 'service_auth_failed',
      responseCode: 401,
      durationMs: performance.now() - started,
    });
    res.sendStatus(401);
    return;
  }
  if (!input.success) {
    authLogger.warn('MCP auth exchange rejected', {
      authStage: 'payload',
      authMethod: 'none',
      authOutcome: 'rejected',
      authReason: 'invalid_payload',
      responseCode: 400,
      durationMs: performance.now() - started,
    });
    res.sendStatus(400);
    return;
  }
  const authMethod = input.data.kind;
  authLogger.debug('MCP auth exchange started', {authStage: 'exchange', authMethod});
  try {
    const result = await operation('auth.exchange', () => authenticate(input.data));
    if (!result.ok) {
      authLogger.warn('MCP auth exchange rejected', {
        authStage: failureStage(result.reason),
        authMethod,
        authOutcome: 'rejected',
        authReason: result.reason,
        responseCode: 401,
        durationMs: performance.now() - started,
      });
      res.sendStatus(401);
      return;
    }
    const {principal} = result;
    const userPseudonym = pseudonym(principal.userId);
    identify(userPseudonym);
    const now = Math.floor(Date.now() / 1000);
    const {token} = await auth.api.signJWT({
      body: {
        payload: {
          iss: issuer(),
          aud: audience(),
          azp: serviceId,
          sub: principal.userId,
          scope: principal.scopes.join(' '),
          source: principal.source,
          iat: now,
          exp: now + 30,
        },
      },
    });
    const durationMs = performance.now() - started;
    authLogger.info('MCP auth exchange completed', {
      authStage: 'exchange',
      authMethod,
      authOutcome: 'succeeded',
      scopeCount: principal.scopes.length,
      responseCode: 200,
      delegationTtlSeconds: 30,
      durationMs,
    });
    authLogger.debug('MCP auth exchange details', {
      authStage: 'sign',
      authMethod,
      authOutcome: 'succeeded',
      scopes: principal.scopes.join(' '),
      scopeCount: principal.scopes.length,
      responseCode: 200,
      durationMs,
    });
    res.json({accessToken: token, userPseudonym, scopes: principal.scopes});
  } catch (error) {
    const failure = error as {statusCode?: number; body?: {code?: string}};
    const durationMs = performance.now() - started;
    if (failure.statusCode === 429 || failure.body?.code === 'RATE_LIMITED') {
      authLogger.warn('MCP auth exchange rejected', {
        authStage: 'exchange',
        authMethod,
        authOutcome: 'rejected',
        authReason: 'rate_limited',
        upstreamStatus: 429,
        responseCode: 429,
        durationMs,
      });
      res.sendStatus(429);
    } else if (failure.statusCode === 401 || failure.statusCode === 403) {
      authLogger.warn('MCP auth exchange rejected', {
        authStage: 'exchange',
        authMethod,
        authOutcome: 'rejected',
        authReason: 'invalid_credential',
        upstreamStatus: failure.statusCode,
        responseCode: 401,
        durationMs,
      });
      res.sendStatus(401);
    } else {
      authLogger.error('MCP auth exchange failed', new Error('MCP auth exchange failed'), {
        authStage: 'exchange',
        authMethod,
        authOutcome: 'failed',
        authReason: 'service_unavailable',
        responseCode: 503,
        durationMs,
      });
      res.sendStatus(503);
    }
  }
};

/** Validate only the dedicated REST credential. Direct API keys and cookie sessions keep their own path. */
const delegatedContext: RequestHandler = async (req, res, next) => {
  const started = performance.now();
  const token = delegatedToken(req);
  const route = safeRoute(req.path);
  if (!token) {
    authLogger.debug('MCP delegation skipped', {
      authStage: 'delegation',
      authMethod: 'none',
      authOutcome: 'skipped',
      authReason: 'missing_credential',
      method: req.method,
      ...(route && {route}),
      durationMs: performance.now() - started,
    });
    next();
    return;
  }
  const reject = (reason: AuthFailureReason) => {
    authLogger.warn('MCP delegated request rejected', {
      authStage: failureStage(reason),
      authMethod: 'oauth',
      authOutcome: 'rejected',
      authReason: reason,
      method: req.method,
      ...(route && {route}),
      responseCode: 401,
      durationMs: performance.now() - started,
    });
    ApiResponse.builder().withStatus(HTTPStatusCode.UNAUTHORIZED).withMessage('Unauthorized').buildAndSend(res);
  };
  try {
    const verified = await verify(token, audience());
    if (!verified.ok) return reject(verified.reason);
    if (verified.client !== serviceId) return reject('client_mismatch');
    const source = permission.safeParse(verified.source);
    if (!source.success) return reject('invalid_permission');
    const principal = {userId: verified.userId, source: source.data, scopes: verified.scopes};
    if (!(await active(principal))) return reject('grant_inactive');
    const user = await db.query.user.findFirst({where: (u, {eq}) => eq(u.id, verified.userId)});
    if (!user) return reject('user_missing');
    identify(pseudonym(user.id));
    req.context = {user, session: null, mcpScopes: verified.scopes};
    res.locals.context = req.context;
    authLogger.debug('MCP delegated request authenticated', {
      authStage: 'delegation',
      authMethod: 'oauth',
      authOutcome: 'succeeded',
      method: req.method,
      ...(route && {route}),
      scopeCount: verified.scopes.length,
      scopes: verified.scopes.join(' '),
      durationMs: performance.now() - started,
    });
    next();
  } catch {
    authLogger.error('MCP delegated authentication failed', new Error('MCP delegated authentication failed'), {
      authStage: 'delegation',
      authMethod: 'oauth',
      authOutcome: 'failed',
      authReason: 'service_unavailable',
      method: req.method,
      ...(route && {route}),
      responseCode: 503,
      durationMs: performance.now() - started,
    });
    ApiResponse.builder()
      .withStatus(HTTPStatusCode.SERVICE_UNAVAILABLE)
      .withMessage('Authentication failed')
      .buildAndSend(res);
  }
};

// Explicit allowlist: batch endpoints, auth, data exports and other REST capabilities
// never become available merely because a client was granted a broad scope.
function requiredScopes(method: string, path: string, body: unknown): string[] {
  if (method === 'GET' && path === '/api/recurringPayment/occurrences') return ['mcp:read'];
  if (method === 'GET' && /^\/api\/(attachment\/[a-f0-9-]{36}|transaction\/[a-f0-9-]{36}\/attachments)$/i.test(path))
    return ['mcp:read', 'mcp:attachments'];
  const route = /^\/api\/(transaction|category|budget|recurringPayment|paymentMethod)(\/[a-fA-F0-9-]{36})?$/.exec(path);
  if (!route) return [];
  if (method === 'GET') return ['mcp:read'];
  if (method === 'POST') return route[2] ? [] : ['mcp:write'];
  if (!route[2]) return [];
  if (method === 'DELETE') return ['mcp:write', 'mcp:destructive'];
  if (method !== 'PUT') return [];
  if (route[1] === 'budget' && typeof body === 'object' && body && 'categories' in body)
    return ['mcp:write', 'mcp:destructive'];
  return ['mcp:write'];
}

export function allowed(method: string, path: string, body: unknown, scopes: string[]) {
  const required = requiredScopes(method, path, body);
  return required.length > 0 && required.every(scope => scopes.includes(scope));
}

export const enforceDelegation: RequestHandler = (req, res, next) => {
  const scopes = req.context?.mcpScopes;
  if (!scopes || allowed(req.method, req.path, req.body, scopes)) {
    next();
    return;
  }
  const required = requiredScopes(req.method, req.path, req.body);
  const missing = required.filter(scope => !scopes.includes(scope));
  const route = safeRoute(req.path);
  authLogger.warn('MCP delegated request denied', {
    authStage: 'scope',
    authMethod: 'oauth',
    authOutcome: 'denied',
    authReason: 'insufficient_scope',
    method: req.method,
    ...(route && {route}),
    ...(missing.length > 0 && {requiredScope: missing.join(' ')}),
    scopeCount: scopes.length,
    responseCode: 403,
  });
  authLogger.debug('MCP delegated scope details', {
    authStage: 'scope',
    authMethod: 'oauth',
    authOutcome: 'denied',
    authReason: 'insufficient_scope',
    method: req.method,
    ...(route && {route}),
    ...(missing.length > 0 && {requiredScope: missing.join(' '), missingScopeCount: missing.length}),
    scopeCount: scopes.length,
    scopes: scopes.join(' '),
    responseCode: 403,
  });
  ApiResponse.builder().withStatus(HTTPStatusCode.FORBIDDEN).withMessage('Insufficient scope').buildAndSend(res);
};
