import type {Logger} from '@budgetbuddyde/logger';
import {afterEach, describe, expect, it, vi} from 'vite-plus/test';
import {Api} from './api';

describe('Api', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(['json', 'csv'] as const)('exports %s with credentials and no cache', async format => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('archive'));
    vi.stubGlobal('fetch', fetchMock);

    const [archive, error] = await new Api('https://backend.example').auth.dataExport.exportArchive(format);

    expect(error).toBeNull();
    await expect(archive?.text()).resolves.toBe('archive');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://backend.example/api/auth/export?format=' + format,
      expect.objectContaining({credentials: 'include', cache: 'no-store'}),
    );
  });

  it('exchanges a credential with server authentication and no cookie or cache', async () => {
    const result = {accessToken: 'delegated', scopes: ['mcp:tools']};
    const send = vi.fn().mockResolvedValue(Response.json(result));
    vi.stubGlobal('fetch', send);
    const input = {kind: 'api-key' as const, credential: 'test'};
    expect(await new Api('https://backend.example').auth.mcp.exchange(input, 'secret')).toEqual([result, null]);
    expect(send).toHaveBeenCalledWith(
      'https://backend.example/api/mcp/exchange',
      expect.objectContaining({
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        body: JSON.stringify(input),
      }),
    );
    expect(send.mock.calls[0][1].headers.get('authorization')).toBe('Basic ' + btoa('budgetbuddy-mcp:secret'));
  });
  it('requests a report once and retrieves a fresh status and download URL with credentials', async () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const input = {periodKey: '2025-12', requestId: id, sendEmail: false};
    const job = {
      id,
      periodKey: input.periodKey,
      status: 'queued',
      reportId: null,
      reused: false,
      errorCode: null,
      mailStatus: null,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({status: 202, data: job}, {status: 202}))
      .mockResolvedValueOnce(Response.json({status: 200, data: job}))
      .mockResolvedValueOnce(Response.json({status: 200, data: {url: 'https://storage.example/file'}}))
      .mockResolvedValueOnce(Response.json({status: 200, data: {versions: [], jobs: [], next: null}}));
    vi.stubGlobal('fetch', fetchMock);
    const base = 'https://backend.example/api/reports';
    const reports = new Api('https://backend.example').backend.reports;
    expect((await reports.create(input))[0]?.data).toEqual(job);
    expect((await reports.job(id))[0]?.data).toEqual(job);
    expect((await reports.download(id))[0]?.data.url).toBe('https://storage.example/file');
    expect((await reports.list('2025-12'))[0]?.data.jobs).toEqual([]);
    const read = {method: 'GET', cache: 'no-store', credentials: 'include'};
    expect(fetchMock).toHaveBeenCalledWith(
      base,
      expect.objectContaining({...read, method: 'POST', body: JSON.stringify(input)}),
    );
    for (const suffix of ['/jobs/' + id, '/' + id + '/download', '?before=2025-12']) {
      expect(fetchMock).toHaveBeenCalledWith(base + suffix, expect.objectContaining(read));
    }
  });

  it('injects child loggers into every API service', () => {
    const logger: Logger = {
      trace: vi.fn(),
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      child: vi.fn(),
    };
    const child = vi.mocked(logger.child).mockReturnValue(logger);

    new Api('https://backend.example', logger);

    expect(child).toHaveBeenCalledTimes(12);
    expect(child).toHaveBeenCalledWith({module: 'McpService'});
    expect(child).toHaveBeenCalledWith({module: 'AuthDataExportService'});
    expect(child).toHaveBeenCalledWith({module: 'ApplicationDataService'});
    expect(child).toHaveBeenCalledWith({module: 'AttachmentService'});
    expect(child).toHaveBeenCalledWith({module: 'CategoryService'});
    expect(child).toHaveBeenCalledWith({module: 'PaymentMethodService'});
    expect(child).toHaveBeenCalledWith({module: 'TransactionService'});
    expect(child).toHaveBeenCalledWith({module: 'RecurringPaymentService'});
    expect(child).toHaveBeenCalledWith({module: 'BudgetService'});
    expect(child).toHaveBeenCalledWith({module: 'InsightsService'});
    expect(child).toHaveBeenCalledWith({module: 'PreferenceService'});
    expect(child).toHaveBeenCalledWith({module: 'ReportsService'});
  });
});
