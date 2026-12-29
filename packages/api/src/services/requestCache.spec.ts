import {afterEach, describe, expect, it, vi} from 'vite-plus/test';
import {clearRequestCache, fetchWithCache, resetRequestCacheForTests} from './requestCache';

const jsonResponse = (value: unknown) =>
  new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});

describe('request cache', () => {
  afterEach(() => {
    resetRequestCacheForTests();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('caches successful JSON GETs in browsers for 30 seconds', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {});
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({value: 1}));
    vi.stubGlobal('fetch', fetchMock);

    await fetchWithCache('/value');
    await fetchWithCache('/value');
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_001);
    await fetchWithCache('/value');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not cache server, no-store, failed or non-JSON responses', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ok: true}));
    vi.stubGlobal('fetch', fetchMock);
    await fetchWithCache('/server');
    await fetchWithCache('/server');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    vi.stubGlobal('window', {});
    fetchMock.mockResolvedValueOnce(new Response('no', {status: 503}));
    await fetchWithCache('/failed');
    await fetchWithCache('/failed');
    fetchMock.mockResolvedValueOnce(new Response('text', {headers: {'content-type': 'text/plain'}}));
    await fetchWithCache('/text');
    await fetchWithCache('/text');
    await fetchWithCache('/uncached', {cache: 'no-store'});
    await fetchWithCache('/uncached', {cache: 'no-store'});
    expect(fetchMock).toHaveBeenCalledTimes(8);
  });

  it('separates Accept variants and clears cached responses on demand', async () => {
    vi.stubGlobal('window', {});
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ok: true}));
    vi.stubGlobal('fetch', fetchMock);
    await fetchWithCache('/value', {headers: {accept: 'application/json'}});
    await fetchWithCache('/value', {headers: {accept: 'text/plain'}});
    await fetchWithCache('/value', {headers: {accept: 'application/json'}});
    expect(fetchMock).toHaveBeenCalledTimes(2);
    clearRequestCache();
    await fetchWithCache('/value', {headers: {accept: 'application/json'}});
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not cache mutations and invalidates existing entries', async () => {
    vi.stubGlobal('window', {});
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ok: true}));
    vi.stubGlobal('fetch', fetchMock);
    await fetchWithCache('/value');
    await fetchWithCache('/value');
    await fetchWithCache('/value', {method: 'POST'});
    await fetchWithCache('/value');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each(['before', 'after'] as const)('ignores a stale GET that finishes %s the fresh one', async order => {
    vi.stubGlobal('window', {});
    const old = Promise.withResolvers<Response>();
    const fresh = Promise.withResolvers<Response>();
    const send = vi
      .fn()
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(new Response())
      .mockReturnValueOnce(fresh.promise);
    vi.stubGlobal('fetch', send);
    const first = fetchWithCache('/value');
    await fetchWithCache('/value', {method: 'POST'});
    const second = fetchWithCache('/value');
    expect(send).toHaveBeenCalledTimes(3);
    if (order === 'before') {
      old.resolve(jsonResponse('old'));
      await first;
    }
    const shared = fetchWithCache('/value');
    fresh.resolve(jsonResponse('new'));
    for (const reader of [second, shared]) expect(await (await reader).json()).toBe('new');
    if (order === 'after') {
      old.resolve(jsonResponse('old'));
      await first;
    }
    expect(await (await fetchWithCache('/value')).json()).toBe('new');
    expect(send).toHaveBeenCalledTimes(3);
  });
  it('retries a rejected shared GET', async () => {
    vi.stubGlobal('window', {});
    const error = new Error('offline');
    const send = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(jsonResponse('retry'));
    vi.stubGlobal('fetch', send);
    const reads = [fetchWithCache('/x'), fetchWithCache('/x')];
    await Promise.all(reads.map(read => expect(read).rejects.toBe(error)));
    expect(await (await fetchWithCache('/x')).json()).toBe('retry');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
