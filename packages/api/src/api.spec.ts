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

    expect(child).toHaveBeenCalledTimes(11);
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
  });
});
