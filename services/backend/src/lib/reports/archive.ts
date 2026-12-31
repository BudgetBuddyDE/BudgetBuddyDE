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
export async function ensureReport(ownerId: string, dataset: IReportDataset, source: Version['source'], dataAt: Date) {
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
    for (let poll = 0; poll < 12; poll++) {
      const [current] = await db.select().from(versions).where(same);
      if (!current) throw new ArchiveBusy();
      if (current.version !== null) {
        if (!current.bytes || (await workbookSize(current.objectKey)) !== current.bytes) {
          throw new ReportError('REPORT_FILE_MISSING');
        }
        return {version: current, reused: true};
      }
      if (current.leaseUntil && current.leaseUntil.getTime() < Date.now()) {
        const [claimed] = await db
          .update(versions)
          .set({leaseUntil})
          .where(and(same, isNull(versions.version), lt(versions.leaseUntil, new Date())))
          .returning();
        if (claimed) {
          row = claimed;
          break;
        }
      }
      await delay(250);
    }
    if (!row) throw new ArchiveBusy();
  }
  const key = row.objectKey;
  const owns = and(same, eq(versions.id, row.id), eq(versions.leaseUntil, leaseUntil), isNull(versions.version));
  try {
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
        .where(scope);
      const [published] = await tx
        .update(versions)
        .set({bytes, version: (last.number ?? 0) + 1, createdAt: new Date(), leaseUntil: null})
        .where(owns)
        .returning();
      return published;
    });
    if (!version) throw new ArchiveBusy();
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
