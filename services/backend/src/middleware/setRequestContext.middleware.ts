import {identify, pseudonym, operation} from '@budgetbuddyde/logger/node';
import type {NextFunction, Request, Response} from 'express';
import {auth} from '../auth';
import {logger as mainLogger} from '../lib/logger';
import {ApiResponse, HTTPStatusCode} from '../models';
import type {RequestContext} from '../types';

const logger = mainLogger.child({module: 'auth', middleware: 'setRequestContext'});

/** Only authentication credentials are passed to the local session lookup. */
const FORWARDED_AUTH_HEADERS = ['cookie', 'authorization', 'x-api-key'] as const;

function buildAuthHeaders(req: Request): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_AUTH_HEADERS) {
    const value = req.headers[name];
    if (Array.isArray(value)) headers.set(name, value.join(', '));
    else if (value !== undefined) headers.set(name, value);
  }
  return headers;
}

function detectAuthMethod(req: Request): 'api-key' | 'bearer' | 'cookie' | 'none' {
  if (req.headers['x-api-key']) return 'api-key';
  if (typeof req.headers.authorization === 'string' && /^Bearer\s+/i.test(req.headers.authorization)) return 'bearer';
  if (req.headers.cookie) return 'cookie';
  return 'none';
}

export async function setRequestContext(req: Request, res: Response, next: NextFunction) {
  if (req.context?.mcpScopes) return next();
  const started = performance.now();
  const authMethod = detectAuthMethod(req);
  logger.debug('Session lookup started', {authStage: 'session', authMethod});
  const session = await operation('auth.session', async () =>
    auth.api.getSession({headers: buildAuthHeaders(req)}),
  ).catch((error: unknown) => {
    logger.error('Authentication failed', error instanceof Error ? error : new Error(String(error)), {
      authStage: 'session',
      authMethod,
      authOutcome: 'failed',
      authReason: 'service_unavailable',
      responseCode: 503,
      durationMs: performance.now() - started,
    });
    return undefined;
  });

  if (session === undefined) {
    return ApiResponse.builder()
      .withStatus(HTTPStatusCode.SERVICE_UNAVAILABLE)
      .withMessage('Authentication failed')
      .buildAndSend(res);
  }

  if (!session?.user) {
    logger.warn('No session data found', {
      authStage: 'session',
      authMethod,
      authOutcome: 'rejected',
      authReason: authMethod === 'none' ? 'missing_credential' : 'invalid_credential',
      responseCode: 401,
      durationMs: performance.now() - started,
    });
    return ApiResponse.builder().withStatus(HTTPStatusCode.UNAUTHORIZED).withMessage('Unauthorized').buildAndSend(res);
  }

  const context: RequestContext = {
    user: session.user,
    session: session.session,
  };
  identify(pseudonym(session.user.id));
  logger.debug('Request context set', {
    authStage: 'session',
    authMethod,
    authOutcome: 'succeeded',
    durationMs: performance.now() - started,
  });

  req.context = context;
  res.locals.context = context;

  next();
}
