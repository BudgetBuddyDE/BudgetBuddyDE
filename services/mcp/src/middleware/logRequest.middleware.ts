import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {requestScope} from '@budgetbuddyde/logger/node';
import type {NextFunction, Request, Response} from 'express';
import {logger} from '../lib/logger';
export const requestLogger = logger.child({module: 'request'});
export function logRequest(req: Request, res: Response, next: NextFunction) {
  const route = /^\/mcp(?:\/|$)/i.test(req.path) ? '/mcp' : /^\/health\/?$/i.test(req.path) ? '/health' : undefined;
  const incoming = req.headers['x-request-id'];
  const requestId = typeof incoming === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', requestId);
  requestScope(() => {
    const start = performance.now();
    let logged = false;
    const finish = AsyncLocalStorage.bind((aborted: boolean) => {
      if (logged) return;
      logged = true;
      const responseCode = aborted ? 499 : res.statusCode;
      const level = responseCode >= 500 ? 'error' : responseCode >= 400 ? 'warn' : 'debug';
      requestLogger[level](aborted ? 'Request aborted' : 'Request completed', {
        method: req.method,
        ...(route && {route}),
        responseCode,
        requestId,
        durationMs: performance.now() - start,
      });
    });
    res.once('finish', () => finish(false));
    res.once('close', () => finish(true));
    next();
  }, requestId);
}
