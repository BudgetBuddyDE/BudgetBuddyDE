import {createMcpProtectedRequestHandler} from '@better-auth/mcp';
import {Api, BackendError} from '@budgetbuddyde/api';
import {identify} from '@budgetbuddyde/logger/node';
import type {RequestHandler} from 'express';
import {config} from './config';
import {logger} from './lib/logger';

const authLogger = logger.child({module: 'auth'});
export const api = new Api(config.backend);
const metadata = new URL('/.well-known/oauth-protected-resource/mcp', config.resource).href;
const validate = createMcpProtectedRequestHandler(
  {
    issuer: config.issuer,
    audience: config.resource,
    jwksUrl: config.backend + '/api/auth/jwks',
    requiredScopes: ['mcp:tools'],
    jwtVerifyOptions: {typ: 'at+jwt', requiredClaims: ['azp', 'sub', 'exp']},
  },
  () => new Response(null, {status: 204}),
);

export const authenticate: RequestHandler = async (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const key = req.get('x-api-key')?.trim();
  const header = req.get('authorization') ?? '';
  const match = /^(Bearer|DPoP)\s+(\S+)$/i.exec(header);
  const credential = key || match?.[2];
  const challenge = 'Bearer resource_metadata="' + metadata + '"';
  if (!credential) {
    res.set('WWW-Authenticate', challenge).status(401).json({error: 'Unauthorized'});
    return;
  }
  const oauth = !key && (credential.includes('.') || match?.[1].toLowerCase() === 'dpop');
  try {
    if (oauth) {
      const headers = new Headers({authorization: header});
      const proof = req.get('dpop');
      if (proof) headers.set('dpop', proof);
      const response = await validate(new Request(config.resource, {method: req.method, headers}));
      if (!response.ok) {
        res
          .set('WWW-Authenticate', response.headers.get('www-authenticate') ?? challenge)
          .status(response.status)
          .json({error: 'Unauthorized'});
        return;
      }
    }
    const [access, error] = await api.auth.mcp.exchange(
      {kind: oauth ? 'oauth' : 'api-key', credential},
      config.serviceSecret,
      AbortSignal.timeout(10000),
    );
    if (error) throw error;
    identify(access.userPseudonym);
    res.locals.accessToken = access.accessToken;
    res.locals.scopes = access.scopes;
    next();
  } catch (error) {
    const status = error instanceof BackendError ? error.statusCode : 503;
    if (status === 401 || status === 403)
      res.set('WWW-Authenticate', challenge).status(401).json({error: 'Unauthorized'});
    else if (status === 429) res.status(429).json({error: 'Too many requests. Please try again later.'});
    else {
      authLogger.error('Authentication service unavailable');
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
  const required = ['mcp:tools', /^(list|get)_/.test(name) ? 'mcp:read' : 'mcp:write'];
  if (name === 'get_attachment' || name === 'list_transaction_attachments') required.push('mcp:attachments');
  if (name.startsWith('delete_') || (name === 'update_budget' && params.arguments?.categories !== undefined))
    required.push('mcp:destructive');
  if (required.every(scope => res.locals.scopes.includes(scope))) {
    next();
    return;
  }
  res
    .set(
      'WWW-Authenticate',
      'Bearer error="insufficient_scope", scope="' + required.join(' ') + '", resource_metadata="' + metadata + '"',
    )
    .status(403)
    .json({error: 'insufficient_scope'});
};
