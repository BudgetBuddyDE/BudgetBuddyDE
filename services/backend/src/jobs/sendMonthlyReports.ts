import {createHash} from 'node:crypto';
import {identify, operation, pseudonym, requestScope} from '@budgetbuddyde/logger/node';
import {config} from '../config';
import {createLimiter, mapWithConcurrencySettled} from '../lib/concurrency';
import {logger} from '../lib/logger';
import {assertDatasetWithinLimits, computeContentHash, loadReportDatasets} from '../lib/reports/dataset';
import {buildReportEmailContent} from '../lib/reports/email';
import {getPreviousMonthPeriod, isPeriodEligible} from '../lib/reports/period';
import {
  claimDelivery,
  clearForceRedelivery,
  findDeliveryByKey,
  findLatestSuccessfulDelivery,
  canDeliverReport,
  loadEnabledReportUsers,
  markDeliveryFailed,
  markDeliverySent,
  recordPreferenceDelivery,
  reserveDelivery,
} from '../lib/reports/store';
import type {IEnabledReportUser} from '../lib/reports/store';
import {createUnsubscribeToken} from '../lib/reports/tokens';
import type {IReportDataset, IReportPeriod, TReportErrorCode} from '../lib/reports/types';
import {ReportError} from '../lib/reports/types';
import {getReportWorkbookPool} from '../lib/reports/workbookPool';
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
}

interface IClaimIdentity {
  id: string;
  attemptCount: number;
}

interface IFailureDetails {
  errorMessage?: string;
  upstreamStatus?: number;
}

function errorCodeFrom(error: unknown, fallback: TReportErrorCode): TReportErrorCode {
  return error instanceof ReportError ? error.code : fallback;
}

function sanitizeErrorMessage(error: unknown): string | undefined {
  const message =
    typeof error === 'string'
      ? error
      : error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
        ? error.message
        : undefined;
  if (!message) return undefined;
  const sanitized = message
    .replace(/\s+/g, ' ')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/\b(?:re|sk|pk)_[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]')
    .trim();
  return sanitized ? sanitized.slice(0, 300) : undefined;
}

function upstreamStatusFrom(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('statusCode' in error)) return undefined;
  const statusCode = error.statusCode;
  return typeof statusCode === 'number' && Number.isInteger(statusCode) && statusCode >= 100 && statusCode <= 599
    ? statusCode
    : undefined;
}

function failureDetailsFrom(error: unknown): IFailureDetails {
  const errorMessage = sanitizeErrorMessage(error);
  const upstreamStatus = upstreamStatusFrom(error);
  return {
    ...(errorMessage ? {errorMessage} : {}),
    ...(upstreamStatus !== undefined ? {upstreamStatus} : {}),
  };
}

async function markFailed(
  user: IReportUser,
  delivery: IClaimIdentity,
  errorCode: TReportErrorCode,
  clock: () => Date,
  started: number,
  dataset: IReportDataset | undefined,
  failure: IFailureDetails = {},
): Promise<'failed' | 'skipped_duplicate'> {
  const now = clock();
  const updated = await markDeliveryFailed(delivery.id, delivery.attemptCount, errorCode, now);
  if (!updated) {
    logger.info('Report delivery skipped', {
      deliveryId: delivery.id,
      periodKey: user.period.key,
      status: 'skipped_stale_claim',
    });
    return 'skipped_duplicate';
  }
  await recordPreferenceDelivery(user.ownerId, 'failed', now);
  logger.warn('Report delivery failed', {
    deliveryId: delivery.id,
    periodKey: user.period.key,
    status: 'failed',
    errorCode,
    ...(failure.errorMessage ? {errorMessage: failure.errorMessage} : {}),
    ...(failure.upstreamStatus !== undefined ? {upstreamStatus: failure.upstreamStatus} : {}),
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
    const claimedAt = clock();
    const leaseCutoff = new Date(claimedAt.getTime() - config.reports.leaseTimeoutMinutes * 60_000);
    delivery = await claimDelivery(deliveryKey, contentHash, leaseCutoff, claimedAt);
    if (!delivery) {
      logger.info('Report delivery skipped', {
        ...(existing ? {deliveryId: existing.id} : {}),
        periodKey: user.period.key,
        status: 'skipped_in_flight',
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
    return markFailed(
      user,
      claim,
      errorCodeFrom(error, 'WORKBOOK_GENERATION_FAILED'),
      clock,
      started,
      dataset,
      failureDetailsFrom(error),
    );
  }

  if (!(await canDeliverReport(user, claim))) {
    return markFailed(user, claim, 'DISABLED', clock, started, dataset);
  }

  let workbook: Buffer;
  try {
    const generatedAt = clock();
    workbook = await workbookLimiter(() =>
      getReportWorkbookPool().generate({
        dataset,
        generatedAt: generatedAt.toISOString(),
        limits: config.reports,
        settingsUrl: `${config.mcp.webOrigin}/settings/reports`,
      }),
    );
  } catch (error) {
    return markFailed(
      user,
      claim,
      errorCodeFrom(error, 'WORKBOOK_GENERATION_FAILED'),
      clock,
      started,
      dataset,
      failureDetailsFrom(error),
    );
  }

  const secret = config.reports.unsubscribeSecret;
  if (!secret) {
    return markFailed(user, claim, 'EMAIL_DELIVERY_FAILED', clock, started, dataset, {
      errorMessage: 'REPORT_UNSUBSCRIBE_SECRET is not configured',
    });
  }
  const token = createUnsubscribeToken(user.ownerId, secret, clock());
  const unsubscribeUrl = `${config.auth.baseUrl}/api/report/unsubscribe?token=${encodeURIComponent(token)}`;
  const settingsUrl = `${config.mcp.webOrigin}/settings/reports`;
  const emailContent = buildReportEmailContent(dataset, settingsUrl, unsubscribeUrl);
  const idempotencyKey = createHash('sha256').update(deliveryKey, 'utf8').digest('hex');

  if (!(await canDeliverReport(user, claim))) {
    return markFailed(user, claim, 'DISABLED', clock, started, dataset);
  }

  let sendResult: Awaited<ReturnType<typeof resendManager.sendReportEmail>>;
  try {
    sendResult = await resendManager.sendReportEmail(
      user.email,
      {...emailContent, attachment: workbook},
      idempotencyKey,
    );
  } catch (error) {
    return markFailed(user, claim, 'EMAIL_DELIVERY_FAILED', clock, started, dataset, failureDetailsFrom(error));
  }

  const [result, error] = sendResult;
  if (error || !result) {
    const rateLimited =
      error !== null &&
      (('name' in error && error.name === 'rate_limit_exceeded') ||
        ('statusCode' in error && error.statusCode === 429));
    const errorCode: TReportErrorCode = rateLimited ? 'RATE_LIMITED' : 'EMAIL_DELIVERY_FAILED';
    return markFailed(user, claim, errorCode, clock, started, dataset, failureDetailsFrom(error));
  }

  // Resend accepted the email. Never downgrade the delivery to failed due to later bookkeeping errors.
  let recorded: boolean;
  try {
    recorded = await markDeliverySent(claim.id, claim.attemptCount, result.id, clock());
  } catch (error) {
    logger.error('Report delivery bookkeeping failed', {
      deliveryId: claim.id,
      periodKey: user.period.key,
      status: 'failed',
      errorCode: 'BOOKKEEPING_FAILED',
      ...failureDetailsFrom(error),
    });
    return 'failed';
  }
  if (!recorded) {
    logger.info('Report delivery skipped', {
      deliveryId: claim.id,
      periodKey: user.period.key,
      status: 'skipped_stale_claim',
    });
    return 'skipped_duplicate';
  }

  try {
    await recordPreferenceDelivery(user.ownerId, 'sent', clock());
  } catch (error) {
    logger.error('Report preference update failed', {
      deliveryId: claim.id,
      periodKey: user.period.key,
      status: 'sent',
      errorCode: 'BOOKKEEPING_FAILED',
      ...failureDetailsFrom(error),
    });
  }
  if (forced) {
    try {
      await clearForceRedelivery(user.ownerId, forceAt, clock());
    } catch (error) {
      logger.error('Report force flag update failed', {
        deliveryId: claim.id,
        periodKey: user.period.key,
        status: 'sent',
        errorCode: 'BOOKKEEPING_FAILED',
        ...failureDetailsFrom(error),
      });
    }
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

      const eligible: IReportUser[] = users
        .filter(user => user.emailVerified)
        .map(user => ({...user, period: getPreviousMonthPeriod(now, user.timeZone)}))
        .filter(user => isPeriodEligible(user.period, user.reportOptedInAt));

      if (eligible.length > 0) {
        const batch = await loadReportDatasets(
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
    logger.error('Error processing monthly reports', {
      status: 'failed',
      errorCode: error instanceof ReportError ? error.code : 'JOB_FAILED',
      ...failureDetailsFrom(error),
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
