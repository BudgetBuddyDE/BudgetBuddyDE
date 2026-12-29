import {AsyncLocalStorage} from 'node:async_hooks';
import {randomUUID} from 'node:crypto';
import {requestScope} from '@budgetbuddyde/logger/node';
import type {NextFunction, Request, Response} from 'express';
import {logger} from '../lib/logger';
export const requestLogger = logger.child({module: 'request'});
export function logRequest(req: Request, res: Response, next: NextFunction) {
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
      const base =
        /^\/api\/(transaction|category|budget|paymentMethod|recurringPayment|attachment|application|insights|preference)(?=\/|\?|$)/.exec(
          req.originalUrl,
        )?.[0] ?? '';
      const pattern = typeof req.route?.path === 'string' ? req.route.path : '';
      const route =
        pattern === '/api/auth/{*splat}'
          ? '/api/auth'
          : pattern.startsWith('/api/')
            ? pattern
            : base + (pattern === '/' ? '' : pattern);

      const level = responseCode >= 500 ? 'error' : responseCode >= 400 ? 'warn' : 'debug';
      requestLogger[level](aborted ? 'Request aborted' : 'Request completed', {
        method: req.method,
        route,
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
