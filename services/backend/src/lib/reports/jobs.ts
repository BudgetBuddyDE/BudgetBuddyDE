import {createHash} from 'node:crypto';
import type {TReportRequest} from '@budgetbuddyde/api/reports';
import {user} from '@budgetbuddyde/db/auth';
import {preferences, reportJobs as jobs, reportVersions as versions} from '@budgetbuddyde/db/backend';
import {and, asc, count, desc, eq, gte, inArray, isNotNull, lt, lte, sql} from 'drizzle-orm';
import {ArchiveBusy, ensureReport, resumeReport} from './archive';
import {loadReportDatasets} from './dataset';
import {buildReportEmailContent} from './email';
import {currentMonth, selectedMonthPeriod} from './period';
import {readWorkbook} from './storage';
import {ReportError} from './types';
import {config} from '../../config';
import {db} from '../../db';
import {logger} from '../logger';
import {resendManager} from '../resend';

type Job = typeof jobs.$inferSelect;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const jobFields = {
  id: jobs.id,
  periodKey: jobs.periodKey,
  status: jobs.status,
  reportId: sql<string | null>`case when ${jobs.status} = 'ready' then ${jobs.reportId} end`.as('report_id'),
  reused: jobs.reused,
  mailStatus: jobs.mailStatus,
  errorCode: jobs.errorCode,
};

export async function account(ownerId: string) {
  const [row] = await db
    .select({
      ownerId: preferences.ownerId,
      language: preferences.language,
      timeZone: preferences.timeZone,
      currency: preferences.currency,
      email: user.email,
      verified: user.emailVerified,
    })
    .from(preferences)
    .innerJoin(user, eq(preferences.ownerId, user.id))
    .where(and(eq(preferences.ownerId, ownerId), eq(preferences.reportsEnabled, true)));
  return row;
}

export async function submitReport(ownerId: string, input: TReportRequest) {
  return db.transaction(async tx => {
    const [pref] = await tx.select().from(preferences).where(eq(preferences.ownerId, ownerId)).for('update');
    if (!pref?.reportsEnabled) return 'disabled';
    const [previous] = await tx
      .select()
      .from(jobs)
      .where(and(eq(jobs.ownerId, ownerId), eq(jobs.requestId, input.requestId)));
    if (previous)
      return previous.periodKey === input.periodKey && previous.sendEmail === input.sendEmail ? previous.id : 'invalid';
    if (input.periodKey > currentMonth(new Date(), pref.timeZone)) return 'invalid';
    const [address] = await tx
      .select({verified: user.emailVerified, email: user.email})
      .from(user)
      .where(eq(user.id, ownerId));
    if (input.sendEmail && !address?.verified) return 'unverified';
    const [recent] = await tx
      .select({n: count()})
      .from(jobs)
      .where(and(eq(jobs.ownerId, ownerId), gte(jobs.createdAt, new Date(Date.now() - 60000))));
    if (recent.n >= 6) return 'limited';
    const [job] = await tx
      .insert(jobs)
      .values({...input, ownerId, addressHash: input.sendEmail ? digest(address.email) : null})
      .returning({id: jobs.id});
    return job.id;
  });
}

export async function findJob(ownerId: string, id: string) {
  const [row] = await db
    .select(jobFields)
    .from(jobs)
    .where(and(eq(jobs.ownerId, ownerId), eq(jobs.id, id)));
  return row;
}
export async function listArchive(ownerId: string, before?: string) {
  const scope = and(
    eq(versions.ownerId, ownerId),
    isNotNull(versions.version),
    before ? lt(versions.periodKey, before) : undefined,
  );
  const [periods, recent] = await Promise.all([
    db
      .selectDistinct({period: versions.periodKey})
      .from(versions)
      .where(scope)
      .orderBy(desc(versions.periodKey))
      .limit(7),
    db.select(jobFields).from(jobs).where(eq(jobs.ownerId, ownerId)).orderBy(desc(jobs.createdAt)).limit(20),
  ]);
  const months = periods.slice(0, 6).map(row => row.period);
  const rows = months.length
    ? await db
        .select({
          id: versions.id,
          periodKey: versions.periodKey,
          version: versions.version,
          createdAt: versions.createdAt,
          dataAt: versions.dataAt,
          source: versions.source,
          bytes: versions.bytes,
          transactionCount: versions.transactionCount,
          currency: versions.currency,
          income: versions.income,
          expenses: versions.expenses,
          balance: versions.balance,
        })
        .from(versions)
        .where(and(scope, inArray(versions.periodKey, months)))
        .orderBy(desc(versions.periodKey), desc(versions.version))
    : [];
  return {jobs: recent, versions: rows, next: periods.length > 6 ? months.at(-1) : null};
}

async function claim() {
  return db.transaction(async tx => {
    const [next] = await tx
      .select()
      .from(jobs)
      .where(and(inArray(jobs.status, ['queued', 'running']), lte(jobs.availableAt, new Date())))
      .orderBy(asc(jobs.availableAt))
      .limit(1)
      .for('update', {skipLocked: true});
    if (!next) return;
    const [claimed] = await tx
      .update(jobs)
      .set({
        status: 'running',
        attempts: next.attempts + 1,
        availableAt: new Date(Date.now() + config.reports.leaseTimeoutMinutes * 60000),
      })
      .where(and(eq(jobs.ownerId, next.ownerId), eq(jobs.id, next.id)))
      .returning();
    return claimed;
  });
}
function owned(job: Job) {
  return and(
    eq(jobs.ownerId, job.ownerId),
    eq(jobs.id, job.id),
    eq(jobs.attempts, job.attempts),
    eq(jobs.status, 'running'),
  );
}

async function processJob(job: Job) {
  const {ownerId} = job;
  try {
    const profile = await account(ownerId);
    if (!profile) throw new ReportError('DISABLED');
    let version = job.reportId ? await resumeReport(ownerId, job.reportId) : undefined;
    let reused = job.reused;
    if (!version) {
      const dataAt = new Date();
      const period = selectedMonthPeriod(job.periodKey, profile.timeZone);
      const batch = await loadReportDatasets([{...profile, period}], config.reports);
      const dataset = batch.datasets.get(ownerId);
      if (!dataset) throw new ReportError(batch.failures.get(ownerId) ?? 'WORKBOOK_GENERATION_FAILED');
      const result = await ensureReport(ownerId, dataset, 'manual', dataAt, async (reportId, existing) => {
        const [bound] = await db
          .update(jobs)
          .set({reportId, reused: existing})
          .where(owned(job))
          .returning({id: jobs.id});
        if (!bound) throw new ArchiveBusy();
      });
      version = result.version;
      reused = result.reused;
    }
    const [saved] = await db
      .update(jobs)
      .set({
        status: 'ready',
        reportId: version.id,
        reused,
        mailStatus: job.sendEmail ? 'sending' : null,
        availableAt: new Date(Date.now() + config.reports.leaseTimeoutMinutes * 60000),
      })
      .where(owned(job))
      .returning({id: jobs.id});
    if (!saved || !job.sendEmail) return;
    // Only this successful state transition can dispatch. An ambiguous send never re-enters the work queue.
    let mailStatus: Job['mailStatus'] = 'failed';
    let messageId: string | undefined;
    try {
      const attachment = await readWorkbook(version.objectKey);
      const recipient = await account(ownerId);
      if (recipient?.verified && digest(recipient.email) === job.addressHash) {
        const period = selectedMonthPeriod(version.periodKey, version.timeZone);
        const content = buildReportEmailContent(
          {
            language: version.language,
            periodKey: version.periodKey,
            periodStart: period.startDate,
            periodEnd: period.endDate,
          },
          config.mcp.webOrigin + '/settings/reports',
          '',
        );
        mailStatus = 'unknown';
        const [result, error] = await resendManager.sendReportEmail(
          recipient.email,
          {...content, unsubscribeUrl: undefined, attachment},
          'manual-report-' + job.id,
        );
        if (result?.id) {
          mailStatus = 'sent';
          messageId = result.id;
        } else if (
          error &&
          'statusCode' in error &&
          typeof error.statusCode === 'number' &&
          error.statusCode >= 400 &&
          error.statusCode < 500 &&
          ![408, 409].includes(error.statusCode)
        )
          mailStatus = 'failed';
      }
    } catch {
      logger.warn('Manual report email unavailable', {status: mailStatus});
    }
    await db
      .update(jobs)
      .set({mailStatus, messageId})
      .where(and(eq(jobs.id, job.id), eq(jobs.ownerId, ownerId), eq(jobs.mailStatus, 'sending')));
  } catch (error) {
    // Waiting on another worker is not a failed generation. Preserve the attempt counter as a fencing token.
    if (error instanceof ArchiveBusy) {
      await db
        .update(jobs)
        .set({status: 'queued', availableAt: new Date(Date.now() + 5000)})
        .where(owned(job));
      return;
    }
    const retry = !(error instanceof ReportError) && job.attempts < 3;
    await db
      .update(jobs)
      .set({
        status: retry ? 'queued' : 'failed',
        availableAt: new Date(Date.now() + job.attempts * 5000),
        errorCode: retry ? null : error instanceof ReportError ? error.code : 'GENERATION_FAILED',
      })
      .where(owned(job));
  }
}

export async function runReportQueue() {
  await db
    .update(jobs)
    .set({mailStatus: 'unknown'})
    .where(and(eq(jobs.status, 'ready'), eq(jobs.mailStatus, 'sending'), lte(jobs.availableAt, new Date())));
  const job = await claim();
  if (job) await processJob(job);
}
let current: Promise<void> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
export function startReportQueue() {
  if (timer) return;
  timer = setInterval(() => {
    current ??= runReportQueue()
      .catch(() => {
        logger.error('Report queue failed', {errorCode: 'QUEUE_FAILED'});
      })
      .finally(() => {
        current = undefined;
      });
  }, 2000);
  timer.unref();
}
export async function stopReportQueue() {
  clearInterval(timer);
  timer = undefined;
  await current;
}
