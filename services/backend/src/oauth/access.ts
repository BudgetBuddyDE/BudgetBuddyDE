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
import {ApiResponse, HTTPStatusCode} from '../models';

const scopesSchema = z.array(z.enum(mcpScopes));
const permission = z.discriminatedUnion('kind', [
  z.object({kind: z.literal('oauth'), connection: z.string().uuid(), client: z.string().min(1)}),
  z.object({kind: z.literal('api-key')}),
]);
type Permission = z.infer<typeof permission>;
type Principal = {userId: string; scopes: string[]; source: Permission};
const serviceId = 'budgetbuddy-mcp';
const issuer = () => config.auth.baseUrl + '/api/auth';
const audience = () => config.auth.baseUrl + '/api';

async function verify(token: string, target: string, typ?: string) {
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
      return null;
    return {userId: payload.sub, scopes: parsed.data, client: payload.azp, payload};
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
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

async function authenticate({kind, credential}: z.infer<typeof McpCredential>): Promise<Principal | null> {
  if (kind === 'api-key') {
    const session = await auth.api.getSession({headers: new Headers({'x-api-key': credential})});
    if (!session?.user.id) return null;
    return {userId: session.user.id, scopes: mcpScopes.filter(s => s !== 'offline_access'), source: {kind: 'api-key'}};
  }
  // The trusted MCP process has already checked any DPoP proof against the
  // public request. Independently validate the original token and consent here.
  const verified = await verify(credential, config.mcp.resource, 'at+jwt');
  if (!verified) return null;
  const source = permission.safeParse({kind, connection: verified.payload.connection, client: verified.client});
  if (!source.success) return null;
  const principal = {
    userId: verified.userId,
    source: source.data,
    scopes: verified.scopes.filter(s => s !== 'offline_access'),
  };
  return (await active(principal)) ? principal : null;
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
    rateLimit({...options, store: stores?.exchange}),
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
      handler: (_req, res) => {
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
  res.setHeader('Cache-Control', 'no-store');
  const secret = config.mcp.serviceSecret;
  const input = McpCredential.safeParse(req.body);
  const expected = Buffer.from('Basic ' + Buffer.from(serviceId + ':' + secret).toString('base64'));
  const provided = Buffer.from(req.headers.authorization ?? '');
  if (!secret || expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
    res.sendStatus(401);
    return;
  }
  if (!input.success) {
    res.sendStatus(400);
    return;
  }
  try {
    const principal = await operation('auth.exchange', () => authenticate(input.data));
    if (!principal) {
      res.sendStatus(401);
      return;
    }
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
    res.json({accessToken: token, userPseudonym, scopes: principal.scopes});
  } catch (error) {
    const failure = error as {statusCode?: number; body?: {code?: string}};
    if (failure.statusCode === 429 || failure.body?.code === 'RATE_LIMITED') res.sendStatus(429);
    else if (failure.statusCode === 401 || failure.statusCode === 403) res.sendStatus(401);
    else res.sendStatus(503);
  }
};

/** Validate only the dedicated REST credential. Direct API keys and cookie sessions keep their own path. */
const delegatedContext: RequestHandler = async (req, res, next) => {
  const token = delegatedToken(req);
  if (!token) {
    next();
    return;
  }
  try {
    const verified = await verify(token, audience());
    const source = permission.safeParse(verified?.payload.source);
    if (verified?.client === serviceId && source.success && (await active({...verified, source: source.data}))) {
      const user = await db.query.user.findFirst({where: (u, {eq}) => eq(u.id, verified.userId)});
      if (user) {
        identify(pseudonym(user.id));
        req.context = {user, session: null, mcpScopes: verified.scopes};
        res.locals.context = req.context;
        next();
        return;
      }
    }
    ApiResponse.builder().withStatus(HTTPStatusCode.UNAUTHORIZED).withMessage('Unauthorized').buildAndSend(res);
  } catch {
    ApiResponse.builder()
      .withStatus(HTTPStatusCode.SERVICE_UNAVAILABLE)
      .withMessage('Authentication failed')
      .buildAndSend(res);
  }
};

// Explicit allowlist: batch endpoints, auth, data exports and other REST capabilities
// never become available merely because a client was granted a broad scope.
export function allowed(method: string, path: string, body: unknown, scopes: string[]) {
  const read = scopes.includes('mcp:read');
  const write = scopes.includes('mcp:write');
  const destructive = write && scopes.includes('mcp:destructive');
  if (method === 'GET' && path === '/api/recurringPayment/occurrences') return read;
  if (method === 'GET' && /^\/api\/(attachment\/[a-f0-9-]{36}|transaction\/[a-f0-9-]{36}\/attachments)$/i.test(path))
    return read && scopes.includes('mcp:attachments');
  const route = /^\/api\/(transaction|category|budget|recurringPayment|paymentMethod)(\/[a-fA-F0-9-]{36})?$/.exec(path);
  if (!route) return false;
  if (method === 'GET') return read;
  if (method === 'POST') return !route[2] && write;
  if (!route[2]) return false;
  if (method === 'DELETE') return destructive;
  if (method !== 'PUT') return false;
  if (route[1] === 'budget' && typeof body === 'object' && body && 'categories' in body) return destructive;
  return write;
}

export const enforceDelegation: RequestHandler = (req, res, next) => {
  const scopes = req.context?.mcpScopes;
  if (!scopes || allowed(req.method, req.path, req.body, scopes)) {
    next();
    return;
  }
  ApiResponse.builder().withStatus(HTTPStatusCode.FORBIDDEN).withMessage('Insufficient scope').buildAndSend(res);
};
