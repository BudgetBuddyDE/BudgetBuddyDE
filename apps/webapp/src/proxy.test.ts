import {AsyncLocalStorage} from 'node:async_hooks';
import {afterEach, beforeEach, expect, it, vi} from 'vite-plus/test';

import {authClient} from '@/test/mocks/authClient';

// Next reads the runtime's async context support when its server modules load.
beforeEach(() => {
  vi.stubGlobal('AsyncLocalStorage', AsyncLocalStorage);
});
afterEach(() => vi.unstubAllGlobals());

async function runProxy() {
  const {NextRequest} = await import('next/server');
  const {proxy} = await import('./proxy');
  const request = new NextRequest('https://app.test/dashboard', {headers: {cookie: 'session=test'}});
  const response = await proxy(request);
  expect(authClient.getSession).toHaveBeenCalledWith({fetchOptions: {headers: request.headers}});
  return response;
}

it.each([
  {data: null, error: null},
  {data: null, error: {message: 'unavailable'}},
])('redirects an unauthenticated request %o', async session => {
  authClient.getSession.mockResolvedValue(session);
  const response = await runProxy();
  expect(response.headers.get('location')).toBe('https://app.test/sign-in');
});
it('continues a valid session', async () => {
  authClient.getSession.mockResolvedValue({data: {user: {id: 'test'}}, error: null});
  const response = await runProxy();
  expect(response.headers.get('x-middleware-next')).toBe('1');
});
it.each([
  ['/dashboard/budget', true],
  ['/settings/api', true],
  ['/transactions', true],
  ['/sign-in', false],
  ['/', false],
] as const)('matches %s', async (url, expected) => {
  const {unstable_doesMiddlewareMatch: matches} = await import('next/experimental/testing/server');
  const {config} = await import('./proxy');
  expect(matches({config, url})).toBe(expected);
});
