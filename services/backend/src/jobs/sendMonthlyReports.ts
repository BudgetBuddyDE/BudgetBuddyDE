import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {identify, operation, pseudonym, requestScope} from '@budgetbuddyde/logger/node';
import {config} from '../config';
import {createLimiter, mapWithConcurrencySettled} from '../lib/concurrency';
import {logger} from '../lib/logger';
import {ensureReport} from '../lib/reports/archive';
import {assertDatasetWithinLimits, computeContentHash, loadReportDatasets} from '../lib/reports/dataset';
import {buildReportEmailContent} from '../lib/reports/email';
import {getPreviousMonthPeriod, isPeriodEligible} from '../lib/reports/period';
import {readWorkbook} from '../lib/reports/storage';
import {
  claimDelivery,
  clearForceRedelivery,
  findDeliveryByKey,
  findLatestSuccessfulDelivery,
  canDeliverReport,
  loadEnabledReportUsers,
  beginDispatch,
  finishDelivery,
  reserveDelivery,
} from '../lib/reports/store';
import type {IEnabledReportUser} from '../lib/reports/store';
import {createUnsubscribeToken} from '../lib/reports/tokens';
import type {IReportDataset, IReportPeriod, TReportErrorCode} from '../lib/reports/types';
import {ReportError} from '../lib/reports/types';
import {resendManager} from '../lib/resend';

export interface IReportJobSummary {
  processed: number;
  sent: number;
  skippedUnchanged: number;
  skippedDuplicate: number;
  failed: number;
}

interface IReportUser extends IEnabledReportUser {
  period: IReportPeriod;
  dataAt: Date;
}

interface IClaimIdentity {
  id: string;
  attemptCount: number;
}

function errorCodeFrom(error: unknown, fallback: TReportErrorCode): TReportErrorCode {
  return error instanceof ReportError ? error.code : fallback;
}

function upstreamStatusFrom(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('statusCode' in error)) return undefined;
  const statusCode = error.statusCode;
  return typeof statusCode === 'number' && Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599
    ? statusCode
    : undefined;
}

function classifyRejection(error: unknown): TReportErrorCode {
  const status = upstreamStatusFrom(error);
  const name = error && typeof error === 'object' && 'name' in error ? error.name : undefined;
  if (status === 429 || name === 'rate_limit_exceeded') return 'RATE_LIMITED';
  if (status === 503 || name === 'service_unavailable') return 'PROVIDER_UNAVAILABLE';
  // A timeout, idempotency conflict or missing response cannot rule out acceptance.
  if (!status || status === 408 || status === 409 || status >= 500) return 'DELIVERY_UNKNOWN';
  return 'DELIVERY_REJECTED';
}

async function markFailed(
  user: IReportUser,
  delivery: IClaimIdentity,
  errorCode: TReportErrorCode,
  clock: () => Date,
  started: number,
  dataset: IReportDataset | undefined,
  upstreamStatus?: number,
): Promise<'failed' | 'skipped_duplicate'> {
  const now = clock();
  const updated = await finishDelivery(user, delivery, {status: 'failed', errorCode}, now);
  if (!updated) {
    logger.info('Report delivery skipped', {
      deliveryId: delivery.id,
      periodKey: user.period.key,
      status: 'skipped_stale_claim',
    });
    return 'skipped_duplicate';
  }
  logger.warn('Report delivery failed', {
    deliveryId: delivery.id,
    periodKey: user.period.key,
    status: 'failed',
    errorCode,
    ...(upstreamStatus !== undefined ? {upstreamStatus} : {}),
    transactionCount: dataset?.overview.transactionCount,
    executionCount: dataset?.overview.executionCount,
    durationMs: Math.round(performance.now() - started),
  });
  return 'failed';
}

async function deliverReport(
  user: IReportUser,
  dataset: IReportDataset | undefined,
  workbookLimiter: <T>(task: () => Promise<T>) => Promise<T>,
  clock: () => Date,
  preflightError?: TReportErrorCode,
): Promise<'sent' | 'skipped_unchanged' | 'skipped_duplicate' | 'failed'> {
  const started = performance.now();
  // A limit failure must never collide with an already delivered empty month.
  const contentHash = dataset
    ? computeContentHash(dataset)
    : createHash('sha256').update(`limit:${preflightError}`).digest('hex');
  const forceAt = user.reportForceRedeliveryAt;
  const forced = forceAt !== null;

  if (!forced && dataset) {
    const latest = await findLatestSuccessfulDelivery(user.ownerId, user.period.key);
    if (latest?.contentHash === contentHash) {
      logger.info('Report delivery skipped', {
        periodKey: user.period.key,
        status: 'skipped_unchanged',
        transactionCount: dataset?.overview.transactionCount,
        executionCount: dataset?.overview.executionCount,
        durationMs: Math.round(performance.now() - started),
      });
      return 'skipped_unchanged';
    }
  }

  const deliveryKey = forced
    ? `${user.ownerId}:${user.period.key}:force:${forceAt}`
    : `${user.ownerId}:${user.period.key}:${contentHash}`;
  let delivery = await reserveDelivery({
    ownerId: user.ownerId,
    periodKey: user.period.key,
    contentHash,
    deliveryKey,
    forced,
    forceRequestedAt: forced ? forceAt : null,
    now: clock(),
  });

  if (!delivery) {
    const existing = await findDeliveryByKey(deliveryKey);
    if (existing?.status === 'sent') {
      if (forced) await clearForceRedelivery(user.ownerId, forceAt, clock());
      logger.info('Report delivery skipped', {
        deliveryId: existing.id,
        periodKey: user.period.key,
        status: 'skipped_duplicate',
      });
      return 'skipped_duplicate';
    }
    if (existing?.errorCode === 'DELIVERY_UNKNOWN' || existing?.errorCode === 'DELIVERY_REJECTED') {
      logger.info('Report delivery skipped', {
        deliveryId: existing.id,
        periodKey: user.period.key,
        status: 'skipped_blocked',
        errorCode: existing.errorCode,
      });
      return 'skipped_duplicate';
    }
    const claimedAt = clock();
    const leaseCutoff = new Date(claimedAt.getTime() - config.reports.leaseTimeoutMinutes * 60_000);
    delivery = await claimDelivery(deliveryKey, contentHash, leaseCutoff, claimedAt);
    if (!delivery) {
      logger.info('Report delivery skipped', {
        ...(existing ? {deliveryId: existing.id} : {}),
        periodKey: user.period.key,
        status: existing?.status === 'failed' ? 'skipped_backoff' : 'skipped_in_flight',
      });
      return 'skipped_duplicate';
    }
  }

  const claim: IClaimIdentity = {id: delivery.id, attemptCount: delivery.attemptCount};
  if (!dataset) {
    return markFailed(user, claim, preflightError ?? 'WORKBOOK_GENERATION_FAILED', clock, started, dataset);
  }

  try {
    assertDatasetWithinLimits(dataset, config.reports);
  } catch (error) {
    return markFailed(user, claim, errorCodeFrom(error, 'WORKBOOK_GENERATION_FAILED'), clock, started, dataset);
  }

  if (!(await canDeliverReport(user, claim))) {
    return markFailed(user, claim, 'DISABLED', clock, started, dataset);
  }

  let workbook: Buffer;
  let reportId: string;
  try {
    const {version} = await workbookLimiter(() => ensureReport(user.ownerId, dataset, 'automatic', user.dataAt));
    reportId = version.id;
    workbook = await readWorkbook(version.objectKey);
  } catch (error) {
    return markFailed(user, claim, errorCodeFrom(error, 'WORKBOOK_GENERATION_FAILED'), clock, started, dataset);
  }

  const secret = config.reports.unsubscribeSecret;
  if (!secret) {
    return markFailed(user, claim, 'REPORT_CONFIG_MISSING', clock, started, dataset);
  }
  const token = createUnsubscribeToken(user.ownerId, secret, clock());
  const unsubscribeUrl = `${config.auth.baseUrl}/api/report/unsubscribe?token=${encodeURIComponent(token)}`;
  const settingsUrl = `${config.mcp.webOrigin}/settings/reports`;
  const emailContent = buildReportEmailContent(dataset, settingsUrl, unsubscribeUrl);
  const idempotencyKey = createHash('sha256').update(deliveryKey, 'utf8').digest('hex');

  if (!(await canDeliverReport(user, claim))) {
    return markFailed(user, claim, 'DISABLED', clock, started, dataset);
  }

  if (!(await beginDispatch(user.ownerId, claim, clock(), reportId))) return 'skipped_duplicate';
  let sendResult: Awaited<ReturnType<typeof resendManager.sendReportEmail>>;
  try {
    sendResult = await resendManager.sendReportEmail(
      user.email,
      {...emailContent, attachment: workbook},
      idempotencyKey,
    );
  } catch {
    return markFailed(user, claim, 'DELIVERY_UNKNOWN', clock, started, dataset);
  }

  const [result, error] = sendResult;
  if (error || !result?.id) {
    return markFailed(user, claim, classifyRejection(error), clock, started, dataset, upstreamStatusFrom(error));
  }

  // Retry only the local transaction. Never replay a possibly accepted request.
  const acceptedAt = clock();
  let recorded = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      recorded = await finishDelivery(user, claim, {status: 'sent', messageId: result.id}, acceptedAt);
      break;
    } catch {
      if (attempt === 2) {
        logger.error('Report delivery bookkeeping failed', {
          deliveryId: claim.id,
          periodKey: user.period.key,
          status: 'unknown',
          errorCode: 'BOOKKEEPING_FAILED',
        });
        return 'failed';
      }
      await delay(100 * 2 ** attempt);
    }
  }
  if (!recorded) {
    logger.info('Report delivery skipped', {
      deliveryId: claim.id,
      periodKey: user.period.key,
      status: 'skipped_stale_claim',
    });
    return 'skipped_duplicate';
  }

  logger.info('Report delivery completed', {
    deliveryId: claim.id,
    periodKey: user.period.key,
    status: 'sent',
    transactionCount: dataset?.overview.transactionCount,
    executionCount: dataset?.overview.executionCount,
    durationMs: Math.round(performance.now() - started),
  });
  return 'sent';
}

async function processReports(now: Date, clock: () => Date): Promise<IReportJobSummary> {
  const summary: IReportJobSummary = {
    processed: 0,
    sent: 0,
    skippedUnchanged: 0,
    skippedDuplicate: 0,
    failed: 0,
  };
  let cursor: string | undefined;
  const workbookLimiter = createLimiter(config.reports.workbookConcurrency);
  logger.info('Starting monthly report processing job...', {periodMarker: now.toISOString().slice(0, 7)});

  try {
    while (true) {
      const users = await loadEnabledReportUsers(cursor, config.reports.userBatchSize);
      if (users.length === 0) break;
      cursor = users.at(-1)?.ownerId;
      summary.processed += users.length;

      const eligible: IReportUser[] = [];
      const dataAt = clock();
      for (const user of users) {
        if (!user.emailVerified) continue;
        try {
          const period = getPreviousMonthPeriod(now, user.timeZone);
          if (isPeriodEligible(period, user.reportOptedInAt)) eligible.push({...user, period, dataAt});
        } catch {
          summary.failed++;
          logger.error('Invalid report period', {status: 'failed', errorCode: 'INVALID_PERIOD'});
        }
      }

      if (eligible.length > 0) {
        let batch: Awaited<ReturnType<typeof loadReportDatasets>>;
        try {
          batch = await loadReportDatasets(
            eligible.map(user => ({
              ownerId: user.ownerId,
              language: user.language,
              currency: user.currency,
              timeZone: user.timeZone,
              period: user.period,
            })),
            config.reports,
            config.reports.dataConcurrency,
          );
        } catch {
          summary.failed += eligible.length;
          logger.error('Report batch failed', {status: 'failed', errorCode: 'BATCH_FAILED', failed: eligible.length});
          if (users.length < config.reports.userBatchSize) break;
          continue;
        }
        const results = await mapWithConcurrencySettled(eligible, config.reports.deliveryConcurrency, async user => {
          const failure = batch.failures.get(user.ownerId);
          const dataset = batch.datasets.get(user.ownerId);
          if (!dataset && !failure) return 'failed' as const;
          return requestScope(() => {
            identify(pseudonym(user.ownerId));
            return operation(
              'reports.delivery',
              () => deliverReport(user, dataset, workbookLimiter, clock, failure),
              true,
            );
          });
        });
        for (const result of results) {
          if (result.status === 'rejected') {
            summary.failed += 1;
            logger.error('Report delivery failed', {status: 'failed', errorCode: 'UNEXPECTED_ERROR'});
            continue;
          }
          if (result.value === 'sent') summary.sent += 1;
          else if (result.value === 'skipped_unchanged') summary.skippedUnchanged += 1;
          else if (result.value === 'skipped_duplicate') summary.skippedDuplicate += 1;
          else summary.failed += 1;
        }
      }

      if (users.length < config.reports.userBatchSize) break;
    }
  } catch (error) {
    summary.failed++;
    logger.error('Error processing monthly reports', {
      status: 'failed',
      errorCode: error instanceof ReportError ? error.code : 'JOB_FAILED',
    });
  }

  logger.info('Monthly report processing completed', {...summary});
  return summary;
}

/** Processes all enabled users in bounded batches; safe to run repeatedly and in parallel. */
export async function processMonthlyReports(
  now = new Date(),
  clock: () => Date = () => new Date(),
): Promise<IReportJobSummary> {
  return requestScope(() => operation('reports.job', () => processReports(now, clock), true));
}
