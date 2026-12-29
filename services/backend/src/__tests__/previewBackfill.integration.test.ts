import {beforeEach, describe, expect, it, vi} from 'vite-plus/test';
import {backfillAttachmentPreviews} from '../jobs/backfillAttachmentPreviews';

const mocks = vi.hoisted(() => ({
  batch: vi.fn(),
  send: vi.fn(),
  storePreview: vi.fn(),
  cleanupStorageObjects: vi.fn(),
  updated: vi.fn(),
  remove: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock('../db', () => ({
  db: {
    select: () => ({from: () => ({innerJoin: () => ({where: () => ({orderBy: () => ({limit: mocks.batch})})})})}),
    transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({
        update: () => ({set: () => ({where: () => ({returning: mocks.updated})})}),
        delete: () => ({where: mocks.remove}),
      }),
  },
}));
vi.mock('../lib/s3', () => ({getS3Client: () => ({send: mocks.send})}));
vi.mock('../lib/attachment/service', () => ({getAttachmentService: () => mocks}));
vi.mock('../domain/cache', () => ({invalidateDomainMutation: mocks.invalidate}));
vi.mock('../lib/logger', () => ({logger: {info: vi.fn(), warn: vi.fn()}}));
vi.mock('../config', () => ({config: {getRequiredObjectStorageConfig: () => ({bucketName: 'test'})}}));
const row = {id: 'a', ownerId: 'owner', location: 'file', preview: null};
describe('automatic attachment preview backfill', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.batch.mockResolvedValue([]);
    mocks.send.mockResolvedValue({Body: {transformToByteArray: async () => Buffer.from('source')}});
    mocks.updated.mockResolvedValue([{id: row.id}]);
    mocks.storePreview.mockResolvedValue('preview');
  });
  it('resumes pending work and skips existing and non-beneficial previews', async () => {
    mocks.batch.mockResolvedValueOnce([row, {...row, id: 'b', preview: 'existing'}, {...row, id: 'c'}]);
    mocks.storePreview.mockResolvedValueOnce('preview').mockResolvedValueOnce(null);
    await backfillAttachmentPreviews(new AbortController().signal);
    await backfillAttachmentPreviews(new AbortController().signal);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.remove).toHaveBeenCalledTimes(3);
    expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith('owner', '/api/transaction');
  });
  it('cleans up the uploaded preview if its owner or attachment changed', async () => {
    mocks.batch.mockResolvedValueOnce([row]);
    mocks.updated.mockResolvedValueOnce([]);
    await backfillAttachmentPreviews(new AbortController().signal);
    expect(mocks.cleanupStorageObjects).toHaveBeenCalledWith(['preview']);
    expect(mocks.invalidate).not.toHaveBeenCalled();
  });
  it('retains interrupted work for restart', async () => {
    const controller = new AbortController();
    mocks.batch.mockResolvedValueOnce([row]);
    mocks.send.mockImplementationOnce(() => {
      controller.abort();
      throw new Error('shutdown');
    });
    await backfillAttachmentPreviews(controller.signal);
    expect(mocks.remove).not.toHaveBeenCalled();
    mocks.batch.mockResolvedValueOnce([row]);
    await backfillAttachmentPreviews(new AbortController().signal);
    expect(mocks.remove).toHaveBeenCalledOnce();
  });
  it('retries transient storage failures', async () => {
    mocks.batch.mockResolvedValueOnce([row]);
    mocks.send.mockRejectedValueOnce(new Error('offline'));
    await backfillAttachmentPreviews(new AbortController().signal);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.remove).toHaveBeenCalledOnce();
  });
});
