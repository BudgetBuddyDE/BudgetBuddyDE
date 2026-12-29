import path from 'node:path';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';
import type {TypeOfSchema} from '@budgetbuddyde/api';
import type {
  IGetAllAttachmentsQuery,
  TAttachment,
  TAttachmentWithUrl,
  TSignedAttachmentUrl,
} from '@budgetbuddyde/api/attachment';
import {type AttachmentSchemas, attachments, transactionAttachments} from '@budgetbuddyde/db/backend';
import type {Logger} from '@budgetbuddyde/logger';
import {and, count, eq, inArray} from 'drizzle-orm';
import {uuidv7} from 'uuidv7';
import {createPreview} from './preview';
import {config} from '../../config';
import {db} from '../../db';
import {AttachmentCache} from '../cache/attachment.cache';
import {mapWithConcurrencySettled} from '../concurrency';
import {logger} from '../logger';
import {getS3Client} from '../s3';

type AttachmentRecord = TypeOfSchema<typeof AttachmentSchemas.select>;

type SignedUrlOptions = Partial<Pick<IGetAllAttachmentsQuery, 'ttl'>>;

type PreparedAttachmentBuffer = {
  buffer: Buffer;
  contentEncoding?: string;
  optimization: 'image' | 'gzip' | 'none';
};

type AttachmentWithSignedUrl = {
  id: TAttachment['id'];
  ownerId: string;
  fileName: string;
  fileExtension: string;
  contentType: string;
  location: string;
  createdAt: Date;
  previewSignedUrl?: string;
  signedUrl: TAttachmentWithUrl['signedUrl'];
};

type PaginationQuery = {
  from?: number;
  to?: number;
  ttl?: number;
};

// Original and preview signing can start concurrently on the first request.
let presigner: Promise<typeof import('@aws-sdk/s3-request-presigner')> | undefined;
function loadPresigner() {
  return (presigner ??= import('@aws-sdk/s3-request-presigner'));
}

const STORAGE_CLEANUP_ATTEMPTS = 3;
const gzipAsync = promisify(gzip);

/** Magic-byte checks for the image types the API accepts. */
const IMAGE_SIGNATURES: Record<string, (buffer: Buffer) => boolean> = {
  'image/png': buffer =>
    buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': buffer => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  'image/jpg': buffer => buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
  'image/webp': buffer =>
    buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP',
  'image/heic': buffer => isIsoBmffImage(buffer),
  'image/heif': buffer => isIsoBmffImage(buffer),
};

function isIsoBmffImage(buffer: Buffer): boolean {
  return buffer.length >= 12 && buffer.toString('ascii', 4, 8) === 'ftyp';
}

function getPaginationWindow({from = 0, to}: PaginationQuery): {from: number; limit: number} {
  const normalizedFrom = Math.max(0, from);
  const requestedLimit =
    to !== undefined ? Math.max(0, to - normalizedFrom) : config.attachments.pagination.defaultPageSize;
  return {from: normalizedFrom, limit: Math.min(requestedLimit, config.attachments.pagination.maxPageSize)};
}

export class TransactionAttachmentHandler {
  protected readonly logger: Logger;
  protected readonly bucketName: string;
  private readonly previewCache = new AttachmentCache('preview');
  protected readonly cache: AttachmentCache;
  protected readonly defaultTtl: number = config.attachments.signedUrlTtlSeconds;

  constructor(bucket: string) {
    this.logger = logger.child({module: this.constructor.name});
    this.bucketName = bucket;
    this.cache = new AttachmentCache();
  }

  /**
   * Get file extension from multer file
   */
  static getFileExtension(file: Express.Multer.File): string {
    return path.extname(file.originalname).slice(1).toLowerCase();
  }

  /**
   * Return the correct MIME type for a multer file.
   * When the browser reports `application/octet-stream`, the actual type is
   * derived from the configured file-extension overrides.
   */
  static resolveMimeType(file: Express.Multer.File): string {
    if (file.mimetype !== 'application/octet-stream') {
      return file.mimetype;
    }
    const ext = TransactionAttachmentHandler.getFileExtension(file);
    return config.attachments.mimeTypeOverrides[ext] ?? file.mimetype;
  }

  private static isOptimizableImage(contentType: string): boolean {
    return config.attachments.imageOptimization.mimeTypes.has(contentType);
  }

  /**
   * Returns whether the buffer matches the declared image type. Unknown or
   * non-image content types are not signature-checked here.
   */
  static hasValidImageSignature(fileBuffer: Buffer, contentType: string): boolean {
    const signature = IMAGE_SIGNATURES[contentType];
    return signature ? signature(fileBuffer) : true;
  }

  private static assertValidImageSignature(fileBuffer: Buffer, contentType: string): void {
    if (!TransactionAttachmentHandler.hasValidImageSignature(fileBuffer, contentType)) {
      throw new Error('Attachment content does not match its declared image type');
    }
  }

  private static async optimizeImageBuffer(fileBuffer: Buffer, contentType: string): Promise<Buffer> {
    const {default: sharp} = await import('sharp');
    const image = sharp(fileBuffer, {
      failOn: 'none',
      limitInputPixels: config.attachments.imageOptimization.maxInputPixels,
    })
      .rotate()
      .resize({
        width: config.attachments.imageOptimization.maxDimensionPx,
        height: config.attachments.imageOptimization.maxDimensionPx,
        fit: 'inside',
        withoutEnlargement: true,
      });

    switch (contentType) {
      case 'image/jpeg':
      case 'image/jpg':
        return image.jpeg({quality: config.attachments.imageOptimization.jpegQuality, mozjpeg: true}).toBuffer();
      case 'image/png':
        return image
          .png({compressionLevel: config.attachments.imageOptimization.pngCompressionLevel, palette: true})
          .toBuffer();
      case 'image/webp':
        return image.webp({quality: config.attachments.imageOptimization.webpQuality}).toBuffer();
      default:
        return fileBuffer;
    }
  }

  /**
   * Prepare an attachment payload for storage. Images are optimized with
   * image-aware resizing/re-encoding first because gzip usually does not reduce
   * already-compressed image formats. Non-images still use gzip when it reduces
   * the payload size.
   */
  static async prepareAttachmentBuffer(fileBuffer: Buffer, contentType: string): Promise<PreparedAttachmentBuffer> {
    TransactionAttachmentHandler.assertValidImageSignature(fileBuffer, contentType);

    if (TransactionAttachmentHandler.isOptimizableImage(contentType)) {
      try {
        const optimizedImageBuffer = await TransactionAttachmentHandler.optimizeImageBuffer(fileBuffer, contentType);

        if (optimizedImageBuffer.length < fileBuffer.length) {
          return {buffer: optimizedImageBuffer, optimization: 'image'};
        }
      } catch {
        // Keep the original upload if an image is malformed or libvips cannot decode it.
      }

      return {buffer: fileBuffer, optimization: 'none'};
    }

    const compressedBuffer = await gzipAsync(fileBuffer);

    if (compressedBuffer.length >= fileBuffer.length) {
      return {buffer: fileBuffer, optimization: 'none'};
    }

    return {buffer: compressedBuffer, contentEncoding: 'gzip', optimization: 'gzip'};
  }

  /**
   * Verify if user is authorized to access attachment
   */
  public async verifyOwnership(attachmentId: string, userId: string): Promise<AttachmentRecord | null> {
    const attachment = await db.query.attachments.findFirst({
      where: and(eq(attachments.ownerId, userId), eq(attachments.id, attachmentId)),
    });

    return attachment || null;
  }

  /**
   * Generate signed URL for a single attachment
   */
  public async generateSignedUrl(
    attachment: Pick<AttachmentRecord, 'id' | 'location'>,
    options: SignedUrlOptions = {},
    cache = this.cache,
  ): Promise<string> {
    const ttl = options.ttl || this.defaultTtl;
    // Only the default TTL is cached; custom TTLs would otherwise collide on the same key.
    const cacheable = ttl === this.defaultTtl;

    if (cacheable) {
      const cachedUrl = await cache.retrieveSignedAttachmentUrl(attachment.id);
      if (cachedUrl) {
        this.logger.debug('Serving signed attachment URL from cache');
        return cachedUrl;
      }
    }

    const {getSignedUrl} = await loadPresigner();
    const {GetObjectCommand} = await import('@aws-sdk/client-s3');
    const command = new GetObjectCommand({
      Bucket: this.bucketName,
      Key: attachment.location,
    });

    const signedUrl = await getSignedUrl(await getS3Client(), command, {expiresIn: ttl});

    if (cacheable) {
      await cache.writeSignedAttachmentUrl(attachment.id, signedUrl, ttl);
      this.logger.debug('Cached signed attachment URL', {ttl});
    }

    return signedUrl;
  }

  /**
   * Generate signed URLs for multiple attachments with cache optimization
   */
  public async generateSignedUrls(
    attachments: {attachmentId: TAttachment['id']; objectStoreLocation: string}[],
    options: SignedUrlOptions = {},
    cache = this.cache,
  ): Promise<{
    signedUrls: Map<TAttachment['id'], TSignedAttachmentUrl>;
    source: 'cache' | 'object_store' | undefined;
  }> {
    if (attachments.length === 0) {
      return {signedUrls: new Map(), source: undefined};
    }

    const ttl = options.ttl || this.defaultTtl;
    const cacheable = ttl === this.defaultTtl;

    // Bulk-read cached URLs for the default TTL only.
    const cachedUrls = cacheable
      ? await cache.retrieveSignedAttachmentUrls(attachments.map(attachment => attachment.attachmentId))
      : new Map<string, string>();

    const attachmentsWithCache: {attachmentId: TAttachment['id']; signedUrl: TSignedAttachmentUrl}[] = [];
    const attachmentsToGenerate: typeof attachments = [];

    for (const attachment of attachments) {
      const cachedUrl = cachedUrls.get(attachment.attachmentId);
      if (cachedUrl) {
        attachmentsWithCache.push({
          attachmentId: attachment.attachmentId,
          signedUrl: cachedUrl as TSignedAttachmentUrl,
        });
      } else {
        attachmentsToGenerate.push(attachment);
      }
    }

    this.logger.debug('Signed URL cache status', {
      cachedCount: attachmentsWithCache.length,
      totalCount: attachments.length,
    });

    // Generate signed URLs only for non-cached attachments
    let newlyGeneratedResults: {attachmentId: TAttachment['id']; signedUrl: TSignedAttachmentUrl}[] = [];
    if (attachmentsToGenerate.length > 0) {
      this.logger.debug('Generating signed URLs from S3', {count: attachmentsToGenerate.length});

      const {getSignedUrl} = await loadPresigner();
      const {GetObjectCommand} = await import('@aws-sdk/client-s3');
      const client = await getS3Client();
      newlyGeneratedResults = await Promise.all(
        attachmentsToGenerate.map(async attachment => {
          const signedUrl = await getSignedUrl(
            client,
            new GetObjectCommand({
              Bucket: this.bucketName,
              Key: attachment.objectStoreLocation,
            }),
            {expiresIn: ttl},
          );
          return {
            attachmentId: attachment.attachmentId,
            signedUrl,
          } as (typeof newlyGeneratedResults)[number];
        }),
      );

      if (cacheable) {
        await cache.writeSignedAttachmentUrls(
          newlyGeneratedResults.map(({attachmentId, signedUrl}) => ({
            attachmentId,
            signedUrl,
            ttlSeconds: ttl,
          })),
        );
      }
    }

    // Combine cached and generated URLs by attachment ID.
    const urlMap = new Map<TAttachment['id'], TSignedAttachmentUrl>();
    for (const {attachmentId, signedUrl: url} of [...attachmentsWithCache, ...newlyGeneratedResults]) {
      urlMap.set(attachmentId, url);
    }

    const source =
      attachmentsWithCache.length > 0 && newlyGeneratedResults.length > 0
        ? undefined // "mixed" source
        : attachmentsWithCache.length > 0
          ? 'cache'
          : 'object_store';

    this.logger.info('Retrieved signed attachment URLs', {
      count: attachments.length,
      cachedCount: attachmentsWithCache.length,
      generatedCount: newlyGeneratedResults.length,
      ttl,
    });

    return {signedUrls: urlMap, source};
  }

  async signPreview(id: string, location: string, options: SignedUrlOptions) {
    try {
      return await this.generateSignedUrl({id, location}, options, this.previewCache);
    } catch {
      this.logger.warn('Preview signing failed, using stored attachment');
      return undefined;
    }
  }

  private async signPreviews(records: {id: string; previewLocation?: string | null}[], options: SignedUrlOptions) {
    const inputs = records.flatMap(r =>
      r.previewLocation ? [{attachmentId: r.id as TAttachment['id'], objectStoreLocation: r.previewLocation}] : [],
    );
    if (!inputs.length) return new Map<TAttachment['id'], string>();
    try {
      return (await this.generateSignedUrls(inputs, options, this.previewCache)).signedUrls;
    } catch {
      this.logger.warn('Preview signing failed, using stored attachments');
      return new Map<TAttachment['id'], string>();
    }
  }

  async storePreview(location: string, source: Buffer, storedBytes = source.length) {
    const preview = await createPreview(source, config.attachments.imageOptimization.maxInputPixels);
    if (!preview || preview.length >= storedBytes) return null;
    const {PutObjectCommand} = await import('@aws-sdk/client-s3');
    const key = location + '.preview.webp';
    const client = await getS3Client();
    await client.send(
      new PutObjectCommand({Bucket: this.bucketName, Key: key, Body: preview, ContentType: 'image/webp'}),
    );
    return key;
  }

  async cleanupStorageObjects(locations: readonly string[]): Promise<void> {
    if (locations.length === 0) return;

    for (let attempt = 1; attempt <= STORAGE_CLEANUP_ATTEMPTS; attempt += 1) {
      try {
        const {DeleteObjectsCommand} = await import('@aws-sdk/client-s3');
        const command = new DeleteObjectsCommand({
          Bucket: this.bucketName,
          Delete: {Objects: locations.map(Key => ({Key}))},
        });
        const client = await getS3Client();
        const response = await client.send(command);
        if (response?.Errors?.length) throw new Error('Some storage objects could not be deleted');
        return;
      } catch (error) {
        if (attempt === STORAGE_CLEANUP_ATTEMPTS) {
          this.logger.error(
            'Unable to clean up attachment objects from storage',
            error instanceof Error ? error : new Error(String(error)),
            {count: locations.length, attempt},
          );
          return;
        }

        this.logger.warn('Retrying attachment object cleanup', {attempt, count: locations.length});
      }
    }
  }

  /**
   * Delete attachments from S3 and database
   */
  public async deleteAttachments(userId: string, attachmentIds: string[]): Promise<number> {
    // RETURNING captures a preview even if the backfill finished during deletion.
    const targetAttachments = await db
      .delete(attachments)
      .where(and(eq(attachments.ownerId, userId), inArray(attachments.id, attachmentIds)))
      .returning({id: attachments.id, location: attachments.location, previewLocation: attachments.previewLocation});
    this.logger.info('Deleted attachment entries from database', {count: targetAttachments.length});

    await this.cleanupDeletedAttachments(targetAttachments);
    return targetAttachments.length;
  }

  /** Only run after the metadata deletion has committed. */
  async cleanupDeletedAttachments(records: readonly {id: string; location: string; previewLocation?: string | null}[]) {
    for (let offset = 0; offset < records.length; offset += 500) {
      const batch = records.slice(offset, offset + 500);
      await this.cleanupStorageObjects(
        batch.flatMap(record =>
          record.previewLocation ? [record.location, record.previewLocation] : [record.location],
        ),
      );
      await Promise.all(
        batch.flatMap(record => [
          this.cache.deleteSignedAttachmentUrl(record.id),
          ...(record.previewLocation ? [this.previewCache.deleteSignedAttachmentUrl(record.id)] : []),
        ]),
      );
    }
  }

  private generateAttachmentStoragePath(
    userId: string,
    transactionId: string,
    attachmentId: string,
    fileExtension: string,
  ): string {
    return `${userId}/transactions/${transactionId}/${attachmentId}.${fileExtension}`;
  }

  /**
   * Upload one or more files for a specific transaction.
   * Creates attachment records, uploads to S3, and creates junction table entries.
   */
  async uploadTransactionAttachments(
    userId: string,
    transactionId: string,
    files: Express.Multer.File[],
  ): Promise<AttachmentWithSignedUrl[]> {
    const prepared = files.map(file => {
      const attachmentId = uuidv7() as TAttachment['id'];
      const fileExtension = TransactionAttachmentHandler.getFileExtension(file);
      const mimeType = TransactionAttachmentHandler.resolveMimeType(file);
      const location = this.generateAttachmentStoragePath(userId, transactionId, attachmentId, fileExtension);
      return {attachmentId, fileExtension, mimeType, location, file};
    });

    // Upload all files to S3 before registering metadata so failed DB writes cannot leave broken records.
    const {PutObjectCommand} = await import('@aws-sdk/client-s3');
    const client = await getS3Client();
    const previews = new Map<string, string>();
    const uploadResults = await mapWithConcurrencySettled(
      prepared,
      config.attachments.upload.processingConcurrency,
      async ({attachmentId, mimeType, location, file}) => {
        const preparedBuffer = await TransactionAttachmentHandler.prepareAttachmentBuffer(file.buffer, mimeType);
        this.logger.debug('Uploading attachment to S3');
        await client.send(
          new PutObjectCommand({
            Bucket: this.bucketName,
            Key: location,
            Body: preparedBuffer.buffer,
            ContentType: mimeType,
            ContentEncoding: preparedBuffer.contentEncoding,
          }),
        );
        try {
          const source = preparedBuffer.contentEncoding === 'gzip' ? file.buffer : preparedBuffer.buffer;
          const preview = await this.storePreview(location, source, preparedBuffer.buffer.length);
          if (preview) previews.set(attachmentId, preview);
        } catch {
          this.logger.warn('Preview unavailable, keeping stored attachment');
        }
      },
    );

    const uploadedLocations = uploadResults.flatMap((result, index) =>
      result.status === 'fulfilled' ? [prepared[index].location] : [],
    );
    uploadedLocations.push(...previews.values());
    const failedUpload = uploadResults.find(result => result.status === 'rejected');
    if (failedUpload) {
      await this.cleanupStorageObjects(uploadedLocations);
      throw failedUpload.reason instanceof Error ? failedUpload.reason : new Error(String(failedUpload.reason));
    }

    try {
      await db.transaction(async tx => {
        await tx.insert(attachments).values(
          prepared.map(({attachmentId, fileExtension, mimeType, location, file}) => ({
            id: attachmentId,
            ownerId: userId,
            fileName: file.originalname,
            fileExtension,
            contentType: mimeType,
            location,
            previewLocation: previews.get(attachmentId),
          })),
        );
        await tx
          .insert(transactionAttachments)
          .values(prepared.map(({attachmentId}) => ({transactionId, attachmentId})));
        this.logger.debug('Registered transaction attachments', {count: prepared.length});
      });
    } catch (error) {
      await this.cleanupStorageObjects(uploadedLocations);
      throw error;
    }

    this.logger.info('Uploaded transaction attachments', {count: prepared.length});

    // Generate signed URLs for all uploaded files
    const [{signedUrls}, previewUrls] = await Promise.all([
      this.generateSignedUrls(
        prepared.map(({attachmentId, location}) => ({attachmentId, objectStoreLocation: location})),
        {ttl: this.defaultTtl},
      ),
      this.signPreviews(
        Array.from(previews, ([id, previewLocation]) => ({id, previewLocation})),
        {},
      ),
    ]);

    return prepared.map(({attachmentId, fileExtension, mimeType, location, file}) => ({
      id: attachmentId,
      ownerId: userId,
      fileName: file.originalname,
      fileExtension,
      contentType: mimeType,
      location,
      createdAt: new Date(),
      previewSignedUrl: previewUrls.get(attachmentId),
      signedUrl: signedUrls.get(attachmentId) as TAttachmentWithUrl['signedUrl'],
    }));
  }

  /**
   * Find all transaction attachments for the authenticated user (paginated).
   */
  async findTransactionAttachmentsByOwner(
    userId: string,
    query: PaginationQuery = {},
  ): Promise<{attachments: AttachmentWithSignedUrl[]; totalCount: number}> {
    return this.listAttachments(userId, query);
  }

  async findAttachmentsByTransactionId(
    userId: string,
    transactionId: string,
    query: PaginationQuery = {},
  ): Promise<{attachments: AttachmentWithSignedUrl[]; totalCount: number}> {
    return this.listAttachments(userId, query, transactionId);
  }

  private async listAttachments(userId: string, query: PaginationQuery, transactionId?: string) {
    const {ttl} = query;
    const {from, limit} = getPaginationWindow(query);

    const ownerAndTransaction = and(
      eq(attachments.ownerId, userId),
      transactionId === undefined ? undefined : eq(transactionAttachments.transactionId, transactionId),
    );

    const [totalCountResult, records] = await Promise.all([
      db
        .select({count: count()})
        .from(attachments)
        .innerJoin(transactionAttachments, eq(transactionAttachments.attachmentId, attachments.id))
        .where(ownerAndTransaction),
      db
        .select({
          id: attachments.id,
          ownerId: attachments.ownerId,
          fileName: attachments.fileName,
          fileExtension: attachments.fileExtension,
          contentType: attachments.contentType,
          location: attachments.location,
          previewLocation: attachments.previewLocation,
          createdAt: attachments.createdAt,
        })
        .from(attachments)
        .innerJoin(transactionAttachments, eq(transactionAttachments.attachmentId, attachments.id))
        .where(ownerAndTransaction)
        .orderBy(attachments.createdAt, attachments.id, transactionAttachments.transactionId)
        .offset(from)
        .limit(limit),
    ]);

    const totalCount = totalCountResult[0]?.count ?? 0;

    if (records.length === 0) {
      this.logger.warn('No attachments found for transaction');
      return {attachments: [], totalCount};
    }

    const [{signedUrls}, previewUrls] = await Promise.all([
      this.generateSignedUrls(
        records.map(r => ({
          attachmentId: r.id as TAttachment['id'],
          objectStoreLocation: r.location,
        })),
        {ttl},
      ),
      this.signPreviews(records, {ttl}),
    ]);

    const result: AttachmentWithSignedUrl[] = records.map(({previewLocation: _previewLocation, ...r}) => ({
      ...r,
      previewSignedUrl: previewUrls.get(r.id as TAttachment['id']),
      id: r.id as TAttachment['id'],
      signedUrl: signedUrls.get(r.id as TAttachment['id']) as TAttachmentWithUrl['signedUrl'],
    }));

    this.logger.info('Retrieved attachments for transaction', {count: result.length, totalCount});
    return {attachments: result, totalCount};
  }

  /**
   * Delete specific attachments from a transaction.
   * If no attachmentIds are provided, all attachments for that transaction are deleted.
   */
  async deleteTransactionAttachments(userId: string, transactionId: string, attachmentIds?: string[]): Promise<number> {
    const baseCondition = and(eq(attachments.ownerId, userId), eq(transactionAttachments.transactionId, transactionId));
    const whereCondition =
      attachmentIds && attachmentIds.length > 0
        ? and(baseCondition, inArray(attachments.id, attachmentIds))
        : baseCondition;

    const targets = await db
      .select({id: attachments.id, location: attachments.location})
      .from(attachments)
      .innerJoin(transactionAttachments, eq(transactionAttachments.attachmentId, attachments.id))
      .where(whereCondition);

    if (targets.length === 0) {
      this.logger.warn('No attachments found to delete for transaction');
      return 0;
    }

    const deletedCount = await this.deleteAttachments(
      userId,
      targets.map(t => t.id),
    );

    this.logger.info('Deleted transaction attachments', {count: deletedCount});
    return deletedCount;
  }
}
