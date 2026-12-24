import {describe, expect, it, vi} from 'vite-plus/test';

const mocks = vi.hoisted(() => ({
  postMessage: vi.fn(),
  on: vi.fn(),
  buildWorkbookBuffer: vi.fn(),
}));

vi.mock('node:worker_threads', () => ({
  parentPort: {on: mocks.on, postMessage: mocks.postMessage},
}));
vi.mock('../lib/reports/workbook', () => ({buildWorkbookBuffer: mocks.buildWorkbookBuffer}));

import {ReportError} from '../lib/reports/types';
import {handleWorkbookRequest} from '../lib/reports/workbook.worker';

describe('report workbook worker', () => {
  it('posts successful buffers and sanitized error codes', async () => {
    const port = {postMessage: mocks.postMessage};
    mocks.buildWorkbookBuffer.mockResolvedValueOnce(Buffer.from('xlsx'));
    await handleWorkbookRequest({id: 1, dataset: {} as never, generatedAt: 'now', limits: {} as never}, port);
    expect(mocks.postMessage).toHaveBeenCalledWith({id: 1, buffer: Buffer.from('xlsx')});

    mocks.buildWorkbookBuffer.mockRejectedValueOnce(new ReportError('WORKBOOK_SIZE_LIMIT_EXCEEDED'));
    await handleWorkbookRequest({id: 2, dataset: {} as never, generatedAt: 'now', limits: {} as never}, port);
    expect(mocks.postMessage).toHaveBeenCalledWith({id: 2, errorCode: 'WORKBOOK_SIZE_LIMIT_EXCEEDED'});

    mocks.buildWorkbookBuffer.mockRejectedValueOnce(new Error('internal secret'));
    await handleWorkbookRequest({id: 3, dataset: {} as never, generatedAt: 'now', limits: {} as never}, port);
    expect(mocks.postMessage).toHaveBeenCalledWith({id: 3, errorCode: 'WORKBOOK_GENERATION_FAILED'});
  });
});
