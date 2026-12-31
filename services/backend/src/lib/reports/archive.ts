import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {preferences, reportVersions as versions} from '@budgetbuddyde/db/backend';
import {and, eq, isNull, lt, max} from 'drizzle-orm';
import {assertDatasetWithinLimits, computeContentHash} from './dataset';
import {archiveKey, removeWorkbook, uploadWorkbook, workbookSize} from './storage';
import {type IReportDataset, ReportError} from './types';
import {getReportWorkbookPool} from './workbookPool';
import {config} from '../../config';
import {db} from '../../db';

export class ArchiveBusy extends Error {}
type Version = typeof versions.$inferSelect;
async function publish(row: Version, bytes: number) {
  const {ownerId, periodKey, leaseUntil} = row;
  if (!leaseUntil) throw new ArchiveBusy();
  const version = await db.transaction(async tx => {
    // Serialize numbering only during publication, never during S3 or Excel work.
    const [pref] = await tx
      .select({id: preferences.ownerId})
      .from(preferences)
      .where(eq(preferences.ownerId, ownerId))
      .for('update');
    if (!pref) return undefined;
    const [last] = await tx
      .select({number: max(versions.version)})
      .from(versions)
      .where(and(eq(versions.ownerId, ownerId), eq(versions.periodKey, periodKey)));
    const [published] = await tx
      .update(versions)
      .set({bytes, version: (last.number ?? 0) + 1, createdAt: new Date(), leaseUntil: null})
      .where(
        and(
          eq(versions.ownerId, ownerId),
          eq(versions.id, row.id),
          eq(versions.leaseUntil, leaseUntil),
          isNull(versions.version),
        ),
      )
      .returning();
    return published;
  });
  if (!version) throw new ArchiveBusy();

  return version;
}

// Resume the exact file associated with this job even when the underlying data changed during downtime.
export async function resumeReport(ownerId: string, reportId: string) {
  const [row] = await db
    .select()
    .from(versions)
    .where(and(eq(versions.ownerId, ownerId), eq(versions.id, reportId)));
  if (!row) throw new ReportError('REPORT_FILE_MISSING');
  if (row.version === null && row.leaseUntil && row.leaseUntil.getTime() >= Date.now()) throw new ArchiveBusy();
  const bytes = await workbookSize(row.objectKey);
  if (row.version !== null) {
    if (!bytes || bytes !== row.bytes) throw new ReportError('REPORT_FILE_MISSING');
    return row;
  }
  if (!bytes) return undefined;
  return publish(row, bytes);
}

export async function ensureReport(
  ownerId: string,
  dataset: IReportDataset,
  source: Version['source'],
  dataAt: Date,
  bind?: (id: string, reused: boolean) => Promise<void>,
) {
  assertDatasetWithinLimits(dataset, config.reports);
  const contentHash = computeContentHash(dataset);
  const periodKey = dataset.periodKey;
  const scope = and(eq(versions.ownerId, ownerId), eq(versions.periodKey, periodKey));
  const same = and(scope, eq(versions.contentHash, contentHash));
  const id = randomUUID();
  const leaseUntil = new Date(Date.now() + config.reports.leaseTimeoutMinutes * 60000);
  const {transactionCount, incomeTotal: income, expenseTotal: expenses, netTotal: balance} = dataset.overview;
  const [reservation] = await db
    .insert(versions)
    .values({
      ownerId,
      periodKey,
      contentHash,
      source,
      id,
      dataAt,
      leaseUntil,
      transactionCount,
      income,
      expenses,
      balance,
      objectKey: archiveKey(ownerId, periodKey, id),
      currency: dataset.currency,
      language: dataset.language,
      timeZone: dataset.timeZone,
    })
    .onConflictDoNothing({target: [versions.ownerId, versions.periodKey, versions.contentHash]})
    .returning();
  let row = reservation;
  if (!row) {
    // A concurrent request owns generation. Join it rather than running Excel twice.
    for (let poll = 0; ; poll++) {
      const [current] = await db.select().from(versions).where(same);
      if (!current) throw new ArchiveBusy();
      if (poll === 0) await bind?.(current.id, true);
      if (current.version !== null) {
        if (!current.bytes || (await workbookSize(current.objectKey)) !== current.bytes) {
          throw new ReportError('REPORT_FILE_MISSING');
        }
        return {version: current, reused: true};
      }
      if (current.leaseUntil && current.leaseUntil.getTime() < Date.now()) {
        const [claimed] = await db
          .update(versions)
          .set({leaseUntil: new Date(Date.now() + config.reports.leaseTimeoutMinutes * 60000)})
          .where(and(same, isNull(versions.version), lt(versions.leaseUntil, new Date())))
          .returning();
        if (claimed) {
          row = claimed;
          break;
        }
      }
      // Manual jobs can return to the queue. Scheduled delivery joins the producer
      // until the lease expires, with bounded polling traffic and a fixed deadline.
      if (bind || Date.now() >= leaseUntil.getTime()) throw new ArchiveBusy();
      await delay(Math.min(250 * 2 ** poll, 5000));
    }
  }
  const key = row.objectKey;
  if (!row.leaseUntil) throw new ArchiveBusy();
  const owns = and(same, eq(versions.id, row.id), eq(versions.leaseUntil, row.leaseUntil), isNull(versions.version));
  try {
    await bind?.(row.id, false);
    // A previous attempt may have uploaded successfully before its transaction failed.
    let bytes = reservation ? undefined : await workbookSize(key);
    if (!bytes) {
      if (!reservation) {
        const [refreshed] = await db.update(versions).set({dataAt, source}).where(owns).returning();
        if (!refreshed) throw new ArchiveBusy();
        row = refreshed;
      }
      const workbook = await getReportWorkbookPool().generate({
        dataset,
        generatedAt: row.dataAt.toISOString(),
        limits: {
          maxTransactions: config.reports.maxTransactions,
          maxExecutions: config.reports.maxExecutions,
          maxWorkbookBytes: config.reports.maxWorkbookBytes,
        },
        settingsUrl: config.mcp.webOrigin + '/settings/reports',
      });
      await uploadWorkbook(key, workbook);
      bytes = workbook.length;
    }
    const version = await publish(row, bytes);
    return {version, reused: false};
  } catch (error) {
    // Never remove an object after an ambiguous commit or a lease takeover.
    const [existing] = await db
      .select({id: versions.id})
      .from(versions)
      .where(and(eq(versions.ownerId, ownerId), eq(versions.id, row.id)));
    if (!existing) await removeWorkbook(key);
    else
      await db
        .update(versions)
        .set({leaseUntil: new Date(0)})
        .where(owns);
    throw error;
  }
}
