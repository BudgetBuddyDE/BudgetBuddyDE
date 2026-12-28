import {EventEmitter} from 'node:events';
import type {NextFunction, Request, Response} from 'express';
import {setConfigOverrides} from './mocks/configState';
import {logger} from './mocks/logger';
import {handleError} from '../middleware/handleError.middleware';
import {logRequest} from '../middleware/logRequest.middleware';
import {servedBy} from '../middleware/servedBy.middleware';

const log = logger;
beforeEach(() => {
  vi.clearAllMocks();
  setConfigOverrides({port: 9000, service: 'backend', version: '1.0'});
});
function response() {
  return Object.assign(new EventEmitter(), {
    statusCode: 200,
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn().mockReturnThis(),
    end: vi.fn().mockReturnThis(),
  }) as unknown as Response;
}
it('sets the service identity and continues', () => {
  const res = response();
  const next = vi.fn();
  servedBy({} as Request, res, next);
  expect(res.setHeader).toHaveBeenCalledWith('X-Served-By', 'backend::1.0');
  expect(next).toHaveBeenCalledOnce();
});
it('logs internal errors but returns only a safe error response', () => {
  const res = response();
  const error = new Error('secret credentials');
  handleError(error, {} as Request, res, vi.fn() as NextFunction);
  expect(log.error).toHaveBeenCalledWith('Unhandled request error', error);
  expect(res.status).toHaveBeenCalledWith(500);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({message: 'Internal Server Error'}));
  expect(JSON.stringify(vi.mocked(res.json).mock.calls)).not.toContain('secret credentials');
});
it.each([
  [200, 'debug'],
  [302, 'debug'],
  [404, 'warn'],
  [503, 'error'],
] as const)('logs %i responses at %s after completion', (statusCode, level) => {
  const req = {
    method: 'GET',
    ip: '127.0.0.1',
    originalUrl: '/api/category',
    headers: {'x-request-id': 'request-1', origin: 'https://web.test'},
    context: {user: {id: 'owner'}},
  } as unknown as Request;
  const res = response();
  res.statusCode = statusCode;
  const next = vi.fn();
  logRequest(req, res, next);
  expect(log[level]).not.toHaveBeenCalled();
  res.emit('finish');
  expect(next).toHaveBeenCalledOnce();
  expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'request-1');
  expect(log[level]).toHaveBeenCalledWith(
    'Request completed',
    expect.objectContaining({
      responseCode: statusCode,
      requestId: 'request-1',
      durationMs: expect.any(Number),
    }),
  );
});
it('generates a request ID and tolerates an unauthenticated request without origin', () => {
  const req = {method: 'GET', ip: '127.0.0.1', originalUrl: '/health', headers: {}} as Request;
  const res = response();
  logRequest(req, res, vi.fn());
  res.emit('finish');
  expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', expect.stringMatching(/^[a-f0-9-]{36}$/));
  expect(log.debug).toHaveBeenCalledWith(expect.any(String), expect.not.objectContaining({userId: expect.anything()}));
});

it.each([
  ['/api/transaction/PRIVATE?token=PRIVATE', '/:id', '/api/transaction/:id'],
  ['/api/auth/callback/PRIVATE?code=PRIVATE', '/api/auth/{*splat}', '/api/auth'],
])('uses a route template for %s', (originalUrl, path, route) => {
  const res = response();
  logRequest({headers: {}, method: 'GET', originalUrl, route: {path}} as Request, res, vi.fn());
  res.emit('finish');
  expect(log.debug).toHaveBeenCalledWith('Request completed', expect.objectContaining({route}));
  expect(JSON.stringify(log.debug.mock.calls)).not.toContain('PRIVATE');
});
