import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import {attachmentPreviewBackfill as pending, attachments} from '@budgetbuddyde/db/backend';
import {and, eq, gt, isNull} from 'drizzle-orm';
import {config} from '../config';
import {db} from '../db';
import {invalidateDomainMutation} from '../domain/cache';
import {getAttachmentService} from '../lib/attachment/service';
import {logger} from '../lib/logger';
import {getS3Client} from '../lib/s3';

async function nextBatch(after?: string) {
  return db
    .select({
      id: attachments.id,
      ownerId: attachments.ownerId,
      location: attachments.location,
      preview: attachments.previewLocation,
    })
    .from(pending)
    .innerJoin(attachments, eq(attachments.id, pending.attachmentId))
    .where(after ? gt(pending.attachmentId, after) : undefined)
    .orderBy(pending.attachmentId)
    .limit(25);
}

async function processOne(row: Awaited<ReturnType<typeof nextBatch>>[number], signal: AbortSignal) {
  let key: string | null = null;
  const service = getAttachmentService();
  if (!row.preview) {
    const {GetObjectCommand} = await import('@aws-sdk/client-s3');
    const client = await getS3Client();
    const object = await client.send(
      new GetObjectCommand({Bucket: config.getRequiredObjectStorageConfig().bucketName, Key: row.location}),
      {abortSignal: signal},
    );
    if (!object.Body) throw new Error('Empty attachment response');
    const source = Buffer.from(await object.Body.transformToByteArray());
    if (signal.aborted) return;
    const decoded =
      object.ContentEncoding === 'gzip'
        ? await promisify(gunzip)(source, {maxOutputLength: config.attachments.upload.maxFileSizeBytes})
        : source;
    key = await service.storePreview(row.location, decoded, source.length);
  }

  const linked = await db.transaction(async tx => {
    const updated = key
      ? await tx
          .update(attachments)
          .set({previewLocation: key})
          .where(
            and(
              eq(attachments.id, row.id),
              eq(attachments.ownerId, row.ownerId),
              eq(attachments.location, row.location),
              isNull(attachments.previewLocation),
            ),
          )
          .returning({id: attachments.id})
      : [];
    await tx.delete(pending).where(eq(pending.attachmentId, row.id));
    return updated.length > 0;
  });
  if (key && !linked) await service.cleanupStorageObjects([key]);
  if (linked) await invalidateDomainMutation(row.ownerId, '/api/transaction');
  return linked;
}

// Remove this module and the two server hooks once migration 0015's queue is drained.
// A single worker bounds image memory. Interrupted or failed rows remain for the next start.
export async function backfillAttachmentPreviews(signal: AbortSignal) {
  let created = 0,
    skipped = 0,
    failed = 0;
  try {
    let cursor: string | undefined;
    while (!signal.aborted) {
      const rows = await nextBatch(cursor);
      if (!rows.length) break;
      for (const row of rows) {
        cursor = row.id;
        for (let attempt = 1; attempt <= 3; attempt++) {
          if (signal.aborted) return;
          try {
            const result = await processOne(row, signal);
            if (result) created++;
            else skipped++;
            break;
          } catch {
            if (signal.aborted) return;
            if (attempt === 3) failed++;
            else await delay(250 * attempt, undefined, {signal});
          }
        }
      }
    }
    logger.info('Attachment preview backfill finished', {created, skipped, failed});
  } catch {
    if (!signal.aborted) logger.warn('Attachment preview backfill interrupted, pending entries will resume on restart');
  }
}
