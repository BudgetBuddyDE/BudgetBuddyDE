import {afterEach, describe, expect, it, vi} from 'vite-plus/test';
import {AuthDataExportService} from './authDataExport.service';

describe('AuthDataExportService', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['{"message":"denied"}', 'denied'],
    ['invalid', 'Forbidden'],
    [null, 'offline'],
  ])('returns an error tuple for %s', async (body, message) => {
    const send = vi.fn();
    if (body === null) send.mockRejectedValue(new Error('offline'));
    else
      send.mockResolvedValue(
        new Response(body, {status: 403, statusText: 'Forbidden', headers: {'content-type': 'application/json'}}),
      );
    vi.stubGlobal('fetch', send);
    const [data, error] = await new AuthDataExportService('https://backend.example').exportArchive('csv');
    expect(data).toBeNull();
    expect(error?.message).toContain(message);
  });
});
