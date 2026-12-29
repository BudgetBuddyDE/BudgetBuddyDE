import sharp from 'sharp';
import {beforeEach, describe, expect, it, suite, vi} from 'vite-plus/test';

// ---------------------------------------------------------------------------
// Module mocks – must be declared before the module under test is imported.
// Variables used inside vi.mock factories must be hoisted via vi.hoisted().
// ---------------------------------------------------------------------------

const {
  mockS3Send,
  mockDbInsert,
  mockDbSelect,
  mockDbDelete,
  mockDbTransaction,
  mockDbQuery,
  mockRedisGet,
  mockRedisSet,
  mockRedisDel,
  mockRedisMget,
  mockRedisPipeline,
  mockGetSignedUrl,
} = vi.hoisted(() => ({
  mockS3Send: vi.fn(),
  mockDbInsert: vi.fn(),
  mockDbSelect: vi.fn(),
  mockDbDelete: vi.fn(),
  mockDbTransaction: vi.fn(),
  mockDbQuery: {
    attachments: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
  },
  mockRedisGet: vi.fn(),
  mockRedisSet: vi.fn(),
  mockRedisDel: vi.fn(),
  mockRedisMget: vi.fn(),
  mockRedisPipeline: vi.fn(),
  mockGetSignedUrl: vi.fn(),
}));

// Mock @budgetbuddyde/db/backend to prevent drizzle-zod schema generation at import time
vi.mock('@budgetbuddyde/db/backend', () => ({
  attachments: {id: {}, ownerId: {}, fileName: {}, fileExtension: {}, contentType: {}, location: {}, createdAt: {}},
  transactionAttachments: {transactionId: {}, attachmentId: {}},
}));

vi.mock('../lib/s3', () => ({
  getS3Client: () => ({send: mockS3Send}),
}));

vi.mock('../db', () => ({
  db: {
    insert: (...args: unknown[]) => mockDbInsert(...args),
    select: (...args: unknown[]) => mockDbSelect(...args),
    delete: (...args: unknown[]) => mockDbDelete(...args),
    transaction: (...args: unknown[]) => mockDbTransaction(...args),
    query: mockDbQuery,
  },
}));

vi.mock('../db/redis', () => ({
  getRedisClient: () => ({
    get: mockRedisGet,
    set: mockRedisSet,
    del: mockRedisDel,
    mget: mockRedisMget,
    pipeline: mockRedisPipeline,
    status: 'ready',
  }),
}));

const logCleanupError = vi.hoisted(() => vi.fn());
vi.mock('../lib/logger', () => ({
  logger: {
    child: () => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: logCleanupError,
    }),
  },
}));

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

import {createPreview} from '../lib/attachment/preview';
import {TransactionAttachmentHandler} from '../lib/attachment/transaction-attachment.handler';

beforeEach(() => {
  mockRedisMget.mockResolvedValue([]);
  mockRedisPipeline.mockReturnValue({
    set: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue([]),
  });
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeMulFile(overrides: Partial<Express.Multer.File> = {}): Express.Multer.File {
  return {
    fieldname: 'files',
    originalname: 'test.png',
    encoding: '7bit',
    mimetype: 'image/png',
    buffer: Buffer.from('fake-image-data'),
    size: 16,
    stream: undefined as never,
    destination: '',
    filename: '',
    path: '',
    ...overrides,
  };
}

const BUCKET = 'test-bucket';
const USER_ID = 'user-123';
const TX_ID = 'tx-456';
const ATTACHMENT_ID = '01926a0b-0000-7000-8000-000000000001';

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – static helper
// ---------------------------------------------------------------------------

suite('TransactionAttachmentHandler', () => {
  describe('prepareAttachmentBuffer', () => {
    it('gzip-compresses non-image buffers when the compressed payload is smaller', async () => {
      const buffer = Buffer.from('receipt-data-'.repeat(100));

      const prepared = await TransactionAttachmentHandler.prepareAttachmentBuffer(buffer, 'application/pdf');

      expect(prepared.contentEncoding).toBe('gzip');
      expect(prepared.optimization).toBe('gzip');
      expect(prepared.buffer.length).toBeLessThan(buffer.length);
    });

    it('keeps original non-image buffers when gzip would not reduce the payload size', async () => {
      const buffer = Buffer.from([0x1f]);

      const prepared = await TransactionAttachmentHandler.prepareAttachmentBuffer(buffer, 'application/pdf');

      expect(prepared.contentEncoding).toBeUndefined();
      expect(prepared.optimization).toBe('none');
      expect(prepared.buffer).toBe(buffer);
    });

    it('optimizes large images without gzip content encoding', async () => {
      const buffer = await sharp({
        create: {
          width: 2400,
          height: 2400,
          channels: 3,
          background: '#f4f0e8',
        },
      })
        .jpeg({quality: 100})
        .toBuffer();

      const prepared = await TransactionAttachmentHandler.prepareAttachmentBuffer(buffer, 'image/jpeg');

      expect(prepared.contentEncoding).toBeUndefined();
      expect(prepared.optimization).toBe('image');
      expect(prepared.buffer.length).toBeLessThan(buffer.length);
      const metadata = await sharp(prepared.buffer).metadata();
      expect(Math.max(metadata.width ?? 0, metadata.height ?? 0)).toBeLessThanOrEqual(1920);
    });
  });

  describe('hasValidImageSignature', () => {
    it('accepts matching image signatures and rejects mismatches', () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

      expect(TransactionAttachmentHandler.hasValidImageSignature(png, 'image/png')).toBe(true);
      expect(TransactionAttachmentHandler.hasValidImageSignature(jpeg, 'image/jpeg')).toBe(true);
      expect(TransactionAttachmentHandler.hasValidImageSignature(Buffer.from('not-an-image'), 'image/png')).toBe(false);
      expect(TransactionAttachmentHandler.hasValidImageSignature(Buffer.from('anything'), 'application/pdf')).toBe(
        true,
      );
    });
  });

  describe('getFileExtension', () => {
    it('returns lowercase extension without leading dot', () => {
      const file = makeMulFile({originalname: 'photo.PNG'});
      expect(TransactionAttachmentHandler.getFileExtension(file)).toBe('png');
    });

    it('handles files without extension', () => {
      const file = makeMulFile({originalname: 'noext'});
      expect(TransactionAttachmentHandler.getFileExtension(file)).toBe('');
    });

    it('handles dotfiles', () => {
      const file = makeMulFile({originalname: '.gitignore'});
      // Node.js path.extname('.gitignore') returns '' — dotfiles have no extension
      expect(TransactionAttachmentHandler.getFileExtension(file)).toBe('');
    });
  });
});

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – generateSignedUrl
// ---------------------------------------------------------------------------

describe('screen previews', () => {
  it('only stores smaller WebP images and preserves the aspect ratio', async () => {
    const source = await sharp({create: {width: 960, height: 1920, channels: 3, background: 'white'}})
      .jpeg()
      .toBuffer();
    const result = await createPreview(source, 100_000_000);
    expect(result).not.toBeNull();
    expect(result!.length).toBeLessThan(source.length);
    expect(await sharp(result!).metadata()).toMatchObject({width: 800, height: 1600, format: 'webp'});
    const small = await sharp({create: {width: 10, height: 10, channels: 3, background: 'white'}})
      .webp()
      .toBuffer();
    expect(await createPreview(small, 100_000_000)).toBeNull();
  });
  it('removes both variants and invalidates their distinct cache keys', async () => {
    vi.clearAllMocks();
    mockS3Send.mockResolvedValueOnce({});
    await new TransactionAttachmentHandler(BUCKET).cleanupDeletedAttachments([
      {id: ATTACHMENT_ID, location: 'source', previewLocation: 'preview'},
    ]);
    expect(mockS3Send.mock.calls[0][0].input.Delete.Objects).toEqual([{Key: 'source'}, {Key: 'preview'}]);
    expect(mockRedisDel).toHaveBeenCalledTimes(2);
    expect(mockRedisDel.mock.calls[0][0]).not.toBe(mockRedisDel.mock.calls[1][0]);
  });
});

suite('TransactionAttachmentHandler.generateSignedUrl', () => {
  let handler: TransactionAttachmentHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new TransactionAttachmentHandler(BUCKET);
  });

  it('returns cached URL when present in cache', async () => {
    mockRedisGet.mockResolvedValueOnce('https://s3.example.com/signed?cached');

    const record = {
      id: ATTACHMENT_ID,
      location: `transactions/${USER_ID}/${TX_ID}/${ATTACHMENT_ID}.png`,
      ownerId: USER_ID,
      fileName: 'test.png',
      fileExtension: 'png',
      contentType: 'image/png',
      createdAt: new Date(),
    };

    const url = await handler.generateSignedUrl(record);
    expect(url).toBe('https://s3.example.com/signed?cached');
    expect(mockGetSignedUrl).not.toHaveBeenCalled();
  });

  it('generates and caches a signed URL on cache miss', async () => {
    mockRedisGet.mockResolvedValueOnce(null);
    mockGetSignedUrl.mockResolvedValueOnce('https://s3.example.com/signed?fresh');
    mockRedisSet.mockResolvedValueOnce('OK');

    const record = {
      id: ATTACHMENT_ID,
      location: `transactions/${USER_ID}/${TX_ID}/${ATTACHMENT_ID}.png`,
      ownerId: USER_ID,
      fileName: 'test.png',
      fileExtension: 'png',
      contentType: 'image/png',
      createdAt: new Date(),
    };

    const url = await handler.generateSignedUrl(record);
    expect(url).toBe('https://s3.example.com/signed?fresh');
    expect(mockGetSignedUrl).toHaveBeenCalledOnce();
    expect(mockRedisSet).toHaveBeenCalledOnce();
  });

  it('does not cache signed URLs generated for a custom TTL', async () => {
    mockGetSignedUrl.mockResolvedValueOnce('https://s3.example.com/signed?custom');

    const record = {
      id: ATTACHMENT_ID,
      location: `transactions/${USER_ID}/${TX_ID}/${ATTACHMENT_ID}.png`,
      ownerId: USER_ID,
      fileName: 'test.png',
      fileExtension: 'png',
      contentType: 'image/png',
      createdAt: new Date(),
    };

    const url = await handler.generateSignedUrl(record, {ttl: 300});
    expect(url).toBe('https://s3.example.com/signed?custom');
    expect(mockRedisGet).not.toHaveBeenCalled();
    expect(mockRedisSet).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – generateSignedUrls
// ---------------------------------------------------------------------------

suite('TransactionAttachmentHandler.generateSignedUrls', () => {
  let handler: TransactionAttachmentHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new TransactionAttachmentHandler(BUCKET);
  });

  it('returns empty map for empty input', async () => {
    const result = await handler.generateSignedUrls([]);
    expect(result.signedUrls.size).toBe(0);
    expect(result.source).toBeUndefined();
  });

  it('serves all from cache when all URLs are cached', async () => {
    mockRedisMget.mockResolvedValue(['https://cached.example.com/url', 'https://cached.example.com/url']);

    const attachmentList = [
      {attachmentId: 'id-1' as never, objectStoreLocation: 'path/1'},
      {attachmentId: 'id-2' as never, objectStoreLocation: 'path/2'},
    ];

    const {signedUrls, source} = await handler.generateSignedUrls(attachmentList);
    expect(signedUrls.size).toBe(2);
    expect(source).toBe('cache');
    expect(mockGetSignedUrl).not.toHaveBeenCalled();
  });

  it('generates signed URLs for cache misses', async () => {
    mockRedisMget.mockResolvedValue([null]);
    mockGetSignedUrl.mockResolvedValue('https://fresh.example.com/url');
    mockRedisSet.mockResolvedValue('OK');

    const attachmentList = [{attachmentId: 'id-1' as never, objectStoreLocation: 'path/1'}];

    const {signedUrls, source} = await handler.generateSignedUrls(attachmentList);
    expect(signedUrls.size).toBe(1);
    expect(source).toBe('object_store');
    expect(mockGetSignedUrl).toHaveBeenCalledOnce();
  });

  it('returns undefined source when mix of cached and fresh', async () => {
    mockRedisMget.mockResolvedValue(['https://cached.example.com/url', null]);
    mockGetSignedUrl.mockResolvedValue('https://fresh.example.com/url');
    mockRedisSet.mockResolvedValue('OK');

    const attachmentList = [
      {attachmentId: 'id-1' as never, objectStoreLocation: 'path/1'},
      {attachmentId: 'id-2' as never, objectStoreLocation: 'path/2'},
    ];

    const {source} = await handler.generateSignedUrls(attachmentList);
    expect(source).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – deleteAttachments
// ---------------------------------------------------------------------------

suite('TransactionAttachmentHandler.deleteAttachments', () => {
  let handler: TransactionAttachmentHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new TransactionAttachmentHandler(BUCKET);
  });

  it('returns 0 when no attachments belong to user', async () => {
    mockDbDelete.mockReturnValueOnce({where: () => ({returning: async () => []})});

    const count = await handler.deleteAttachments(USER_ID, ['id-1', 'id-2']);
    expect(count).toBe(0);
    expect(mockS3Send).not.toHaveBeenCalled();
  });

  it('deletes from S3, DB, and cache when attachments exist', async () => {
    const target = {id: 'id-1', location: 'path/to/file.png'};
    mockS3Send.mockResolvedValueOnce({});

    const mockDeleteWhere = vi.fn().mockReturnValue({returning: async () => [target]});
    mockDbDelete.mockReturnValueOnce({where: mockDeleteWhere});
    mockRedisDel.mockResolvedValueOnce(1);

    const count = await handler.deleteAttachments(USER_ID, ['id-1']);
    expect(count).toBe(1);
    expect(mockS3Send).toHaveBeenCalledOnce();
    expect(mockDbDelete).toHaveBeenCalledOnce();
    expect(mockRedisDel).toHaveBeenCalledOnce();
  });

  it('leaves storage intact when database deletion fails', async () => {
    mockDbDelete.mockReturnValueOnce({where: () => ({returning: vi.fn().mockRejectedValue(new Error('db failure'))})});
    await expect(handler.deleteAttachments(USER_ID, ['id-1'])).rejects.toThrow('db failure');
    expect(mockS3Send).not.toHaveBeenCalled();
    expect(mockRedisDel).not.toHaveBeenCalled();
  });
  it('logs exhausted cleanup and invalidates the signed URL', async () => {
    mockDbDelete.mockReturnValueOnce({where: () => ({returning: async () => [{id: 'id-1', location: 'file.png'}]})});
    const error = new Error('storage offline');
    for (let i = 0; i < 3; i++) mockS3Send.mockRejectedValueOnce(error);
    await expect(handler.deleteAttachments(USER_ID, ['id-1'])).resolves.toBe(1);
    expect(mockS3Send).toHaveBeenCalledTimes(3);
    expect(logCleanupError).toHaveBeenCalledWith(expect.stringContaining('storage'), error, {attempt: 3, count: 1});
    expect(mockRedisDel).toHaveBeenCalledOnce();
  });
  it('retries storage cleanup when S3 deletion fails after database deletion', async () => {
    const target = {id: 'id-1', location: 'path/to/file.png'};
    mockDbDelete.mockReturnValueOnce({where: () => ({returning: async () => [target]})});
    mockS3Send.mockRejectedValueOnce(new Error('temporary failure')).mockRejectedValueOnce(new Error('retry failure'));
    mockS3Send.mockResolvedValueOnce({});
    mockRedisDel.mockResolvedValueOnce(1);

    const count = await handler.deleteAttachments(USER_ID, ['id-1']);

    expect(count).toBe(1);
    expect(mockDbDelete.mock.invocationCallOrder[0]).toBeLessThan(mockS3Send.mock.invocationCallOrder[0]);
    expect(mockS3Send).toHaveBeenCalledTimes(3);
    expect(mockRedisDel).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – uploadTransactionAttachments
// ---------------------------------------------------------------------------

suite('TransactionAttachmentHandler.uploadTransactionAttachments', () => {
  let handler: TransactionAttachmentHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new TransactionAttachmentHandler(BUCKET);
  });

  it('inserts DB records, uploads to S3, and returns signed URLs', async () => {
    // Mock the DB transaction
    mockDbTransaction.mockImplementationOnce(async (callback: (tx: unknown) => Promise<void>) => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({values: vi.fn().mockResolvedValue([])}),
      };
      await callback(mockTx);
    });

    mockS3Send.mockResolvedValue({});
    mockRedisGet.mockResolvedValue(null);
    mockGetSignedUrl.mockResolvedValue('https://signed.example.com/new');
    mockRedisSet.mockResolvedValue('OK');

    const imageBuffer = await sharp({
      create: {
        width: 2400,
        height: 2400,
        channels: 3,
        background: '#f4f0e8',
      },
    })
      .png()
      .toBuffer();
    const file = makeMulFile({buffer: imageBuffer, size: imageBuffer.length});
    const results = await handler.uploadTransactionAttachments(USER_ID, TX_ID, [file]);

    expect(results).toHaveLength(1);
    expect(results[0].ownerId).toBe(USER_ID);
    expect(results[0].fileName).toBe('test.png');
    expect(results[0].fileExtension).toBe('png');
    expect(results[0].contentType).toBe('image/png');
    expect(results[0].signedUrl).toBe('https://signed.example.com/new');
    expect(mockS3Send).toHaveBeenCalledOnce();
    const command = mockS3Send.mock.calls[0][0];
    expect(command.input.ContentEncoding).toBeUndefined();
    expect(command.input.Body.length).toBeLessThan(file.buffer.length);
  });

  it('uploads the original payload when compression would not reduce file size', async () => {
    mockDbTransaction.mockImplementationOnce(async (callback: (tx: unknown) => Promise<void>) => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({values: vi.fn().mockResolvedValue([])}),
      };
      await callback(mockTx);
    });

    mockS3Send.mockResolvedValue({});
    mockRedisGet.mockResolvedValue(null);
    mockGetSignedUrl.mockResolvedValue('https://signed.example.com/raw');
    mockRedisSet.mockResolvedValue('OK');

    const file = makeMulFile({buffer: Buffer.from([0x1f]), mimetype: 'application/pdf', size: 1});
    await handler.uploadTransactionAttachments(USER_ID, TX_ID, [file]);

    const command = mockS3Send.mock.calls[0][0];
    expect(command.input.ContentEncoding).toBeUndefined();
    expect(command.input.Body).toBe(file.buffer);
  });

  it('generates correct S3 storage path', async () => {
    mockDbTransaction.mockImplementationOnce(async (callback: (tx: unknown) => Promise<void>) => {
      const mockTx = {
        insert: vi.fn().mockReturnValue({values: vi.fn().mockResolvedValue([])}),
      };
      await callback(mockTx);
    });

    mockS3Send.mockResolvedValue({});
    mockRedisGet.mockResolvedValue(null);
    mockGetSignedUrl.mockResolvedValue('https://signed.example.com/path');
    mockRedisSet.mockResolvedValue('OK');

    const jpegBuffer = await sharp({
      create: {
        width: 10,
        height: 10,
        channels: 3,
        background: '#ffffff',
      },
    })
      .jpeg()
      .toBuffer();
    const file = makeMulFile({originalname: 'receipt.jpg', mimetype: 'image/jpg', buffer: jpegBuffer});
    const results = await handler.uploadTransactionAttachments(USER_ID, TX_ID, [file]);

    expect(results[0].previewSignedUrl).toBe('https://signed.example.com/path');
    expect(mockS3Send.mock.calls[1][0].input.ContentType).toBe('image/webp');
    expect(results[0].location).toMatch(new RegExp(`^${USER_ID}/transactions/${TX_ID}/[0-9a-f-]+\\.jpg$`));
  });

  it('cleans up uploaded objects when one file fails before database registration', async () => {
    mockS3Send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('upload failed')).mockResolvedValueOnce({});

    const files = [
      makeMulFile({originalname: 'first.pdf', mimetype: 'application/pdf', buffer: Buffer.from('first')}),
      makeMulFile({originalname: 'second.pdf', mimetype: 'application/pdf', buffer: Buffer.from('second')}),
    ];

    await expect(handler.uploadTransactionAttachments(USER_ID, TX_ID, files)).rejects.toThrow('upload failed');

    expect(mockDbTransaction).not.toHaveBeenCalled();
    expect(mockS3Send).toHaveBeenCalledTimes(3);
    expect(mockS3Send.mock.calls[2][0].input.Delete.Objects).toHaveLength(1);
  });

  it('cleans up uploaded objects when database registration fails', async () => {
    const databaseError = new Error('database registration failed');
    mockS3Send.mockResolvedValueOnce({}).mockResolvedValueOnce({});
    mockDbTransaction.mockRejectedValueOnce(databaseError);

    await expect(
      handler.uploadTransactionAttachments(USER_ID, TX_ID, [
        makeMulFile({originalname: 'receipt.pdf', mimetype: 'application/pdf', buffer: Buffer.from('receipt')}),
      ]),
    ).rejects.toThrow(databaseError);

    expect(mockS3Send).toHaveBeenCalledTimes(2);
    expect(mockS3Send.mock.calls[1][0].input.Delete.Objects).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – findTransactionAttachmentsByOwner
// ---------------------------------------------------------------------------

suite('TransactionAttachmentHandler.findTransactionAttachmentsByOwner', () => {
  let handler: TransactionAttachmentHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new TransactionAttachmentHandler(BUCKET);
  });

  it('returns empty result when no attachments exist', async () => {
    // Mock chained select call for count
    const mockCountChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{count: 0}]),
    };
    // Mock chained select call for records
    const mockRecordsChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([]),
    };
    mockDbSelect.mockReturnValueOnce(mockCountChain).mockReturnValueOnce(mockRecordsChain);

    const result = await handler.findTransactionAttachmentsByOwner(USER_ID);
    expect(result.attachments).toHaveLength(0);
    expect(result.totalCount).toBe(0);
  });

  it('caps requested page size to avoid generating too many signed URLs', async () => {
    const mockCountChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{count: 250}]),
    };
    const mockLimit = vi.fn().mockResolvedValue([]);
    const mockRecordsChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      limit: mockLimit,
    };
    mockDbSelect.mockReturnValueOnce(mockCountChain).mockReturnValueOnce(mockRecordsChain);

    await handler.findTransactionAttachmentsByOwner(USER_ID, {from: 0, to: 250});

    expect(mockLimit).toHaveBeenCalledWith(100);
  });

  it('returns attachments with signed URLs when records exist', async () => {
    const record = {
      id: ATTACHMENT_ID,
      ownerId: USER_ID,
      fileName: 'invoice.png',
      previewLocation: 'preview.webp',
      fileExtension: 'png',
      contentType: 'image/png',
      location: `transactions/${USER_ID}/${TX_ID}/${ATTACHMENT_ID}.png`,
      createdAt: new Date(),
    };

    const mockCountChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([{count: 1}]),
    };
    const mockRecordsChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue([record]),
    };
    mockDbSelect.mockReturnValueOnce(mockCountChain).mockReturnValueOnce(mockRecordsChain);

    mockRedisGet.mockResolvedValue(null);
    mockGetSignedUrl.mockImplementation((_client, command) =>
      Promise.resolve(
        command.input.Key === 'preview.webp'
          ? 'https://signed.example.com/screen'
          : 'https://signed.example.com/invoice',
      ),
    );
    mockRedisSet.mockResolvedValue('OK');

    const result = await handler.findTransactionAttachmentsByOwner(USER_ID);
    expect(result.totalCount).toBe(1);
    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0].signedUrl).toBe('https://signed.example.com/invoice');
    expect(result.attachments[0].previewSignedUrl).toBe('https://signed.example.com/screen');
    expect(result.attachments[0]).not.toHaveProperty('previewLocation');
  });
});

// ---------------------------------------------------------------------------
// TransactionAttachmentHandler – deleteTransactionAttachments
// ---------------------------------------------------------------------------

suite('TransactionAttachmentHandler.deleteTransactionAttachments', () => {
  let handler: TransactionAttachmentHandler;

  beforeEach(() => {
    vi.clearAllMocks();
    handler = new TransactionAttachmentHandler(BUCKET);
  });

  it('returns 0 when no attachments found for transaction', async () => {
    const mockChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([]),
    };
    mockDbSelect.mockReturnValueOnce(mockChain);

    const count = await handler.deleteTransactionAttachments(USER_ID, TX_ID);
    expect(count).toBe(0);
  });

  it('deletes attachments for the transaction', async () => {
    const target = {id: ATTACHMENT_ID, location: `transactions/${USER_ID}/${TX_ID}/${ATTACHMENT_ID}.png`};

    const mockSelectChain = {
      from: vi.fn().mockReturnThis(),
      innerJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue([target]),
    };
    mockDbSelect.mockReturnValueOnce(mockSelectChain);

    mockS3Send.mockResolvedValueOnce({});
    const mockDeleteWhere = vi.fn().mockReturnValue({returning: async () => [target]});
    mockDbDelete.mockReturnValueOnce({where: mockDeleteWhere});
    mockRedisDel.mockResolvedValueOnce(1);

    const count = await handler.deleteTransactionAttachments(USER_ID, TX_ID);
    expect(count).toBe(1);
  });
});
