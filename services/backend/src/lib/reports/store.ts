import {user} from '@budgetbuddyde/db/auth';
import {preferences, reportDeliveries} from '@budgetbuddyde/db/backend';
import {and, asc, desc, eq, gt, inArray, isNull, lt, or, sql} from 'drizzle-orm';
import {REPORT_CONSENT_VERSION} from './consent';
import type {TReportErrorCode} from './types';
import {db} from '../../db';
import {invalidateUserCaches} from '../../middleware/cache.middleware';

export interface IEnabledReportUser {
  ownerId: string;
  email: string;
  emailVerified: boolean;
  language: string;
  currency: string;
  timeZone: string;
  reportOptedInAt: Date | null;
  reportForceRedeliveryAt: string | null;
}

const retryableFailures: TReportErrorCode[] = [
  'RATE_LIMITED',
  'PROVIDER_UNAVAILABLE',
  'WORKBOOK_GENERATION_FAILED',
  'TRANSACTION_LIMIT_EXCEEDED',
  'EXECUTION_LIMIT_EXCEEDED',
  'WORKBOOK_SIZE_LIMIT_EXCEEDED',
  'REPORT_CONFIG_MISSING',
  'REPORT_FILE_MISSING',
];

export interface IClaimedDelivery {
  id: string;
  deliveryKey: string;
  status: 'pending' | 'sent' | 'failed';
  attemptCount: number;
  errorCode: string | null;
}

/** Loads one keyset-paginated batch of enabled report users with their email. */
export async function loadEnabledReportUsers(cursor: string | undefined, limit: number): Promise<IEnabledReportUser[]> {
  const conditions = [
    eq(preferences.reportsEnabled, true),
    eq(preferences.reportEmailsEnabled, true),
    eq(preferences.reportConsentVersion, REPORT_CONSENT_VERSION),
  ];
  if (cursor !== undefined) conditions.push(gt(preferences.ownerId, cursor));
  return db
    .select({
      ownerId: preferences.ownerId,
      email: user.email,
      emailVerified: user.emailVerified,
      language: preferences.language,
      currency: preferences.currency,
      timeZone: preferences.timeZone,
      reportOptedInAt: preferences.reportOptedInAt,
      // Preserve PostgreSQL microseconds for both the delivery key and compare-and-clear.
      reportForceRedeliveryAt: sql<
        string | null
      >`to_char(${preferences.reportForceRedeliveryAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
    })
    .from(preferences)
    .innerJoin(user, eq(preferences.ownerId, user.id))
    .where(and(...conditions))
    .orderBy(asc(preferences.ownerId))
    .limit(limit);
}

export async function findLatestSuccessfulDelivery(
  ownerId: string,
  periodKey: string,
): Promise<{contentHash: string} | undefined> {
  const [row] = await db
    .select({contentHash: reportDeliveries.contentHash})
    .from(reportDeliveries)
    .where(
      and(
        eq(reportDeliveries.ownerId, ownerId),
        eq(reportDeliveries.periodKey, periodKey),
        eq(reportDeliveries.status, 'sent'),
      ),
    )
    .orderBy(desc(reportDeliveries.sentAt))
    .limit(1);
  return row;
}

export async function reserveDelivery(input: {
  ownerId: string;
  periodKey: string;
  contentHash: string;
  deliveryKey: string;
  forced: boolean;
  forceRequestedAt: string | null;
  now: Date;
}): Promise<IClaimedDelivery | undefined> {
  const [row] = await db
    .insert(reportDeliveries)
    .values({
      ownerId: input.ownerId,
      periodKey: input.periodKey,
      contentHash: input.contentHash,
      deliveryKey: input.deliveryKey,
      forced: input.forced,
      forceRequestedAt: input.forceRequestedAt ? sql`${input.forceRequestedAt}::timestamptz` : null,
      status: 'pending',
      attemptCount: 1,
      createdAt: input.now,
      updatedAt: input.now,
    })
    .onConflictDoNothing({target: reportDeliveries.deliveryKey})
    .returning();
  return row;
}

export async function findDeliveryByKey(deliveryKey: string): Promise<IClaimedDelivery | undefined> {
  const [row] = await db
    .select({
      id: reportDeliveries.id,
      deliveryKey: reportDeliveries.deliveryKey,
      status: reportDeliveries.status,
      attemptCount: reportDeliveries.attemptCount,
      errorCode: reportDeliveries.errorCode,
    })
    .from(reportDeliveries)
    .where(eq(reportDeliveries.deliveryKey, deliveryKey))
    .limit(1);
  return row;
}

/** Reclaims a failed row or an expired pending lease atomically without blocking other instances. */
export async function claimDelivery(
  deliveryKey: string,
  contentHash: string,
  leaseCutoff: Date,
  now: Date,
): Promise<IClaimedDelivery | undefined> {
  const [row] = await db
    .update(reportDeliveries)
    .set({
      status: 'pending',
      contentHash,
      attemptCount: sql`${reportDeliveries.attemptCount} + 1`,
      errorCode: null,
      resendMessageId: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(reportDeliveries.deliveryKey, deliveryKey),
        or(
          and(
            eq(reportDeliveries.status, 'failed'),
            inArray(reportDeliveries.errorCode, retryableFailures),
            sql`${reportDeliveries.updatedAt} + interval '1 hour' * power(2, least(${reportDeliveries.attemptCount} - 1, 6)) <= ${now.toISOString()}::timestamptz`,
          ),
          and(
            eq(reportDeliveries.status, 'pending'),
            isNull(reportDeliveries.errorCode),
            lt(reportDeliveries.updatedAt, leaseCutoff),
          ),
        ),
      ),
    )
    .returning({
      id: reportDeliveries.id,
      deliveryKey: reportDeliveries.deliveryKey,
      status: reportDeliveries.status,
      attemptCount: reportDeliveries.attemptCount,
      errorCode: reportDeliveries.errorCode,
    });
  return row;
}

// Commit this barrier before contacting Resend. An expired lease cannot prove
// that a request was rejected, even after the provider's idempotency window.
export async function beginDispatch(
  ownerId: string,
  claim: Pick<IClaimedDelivery, 'id' | 'attemptCount'>,
  now: Date,
  reportId?: string,
) {
  const rows = await db
    .update(reportDeliveries)
    .set({errorCode: 'DELIVERY_UNKNOWN', updatedAt: now, reportId})
    .where(
      and(
        eq(reportDeliveries.ownerId, ownerId),
        eq(reportDeliveries.id, claim.id),
        eq(reportDeliveries.attemptCount, claim.attemptCount),
        eq(reportDeliveries.status, 'pending'),
        isNull(reportDeliveries.errorCode),
      ),
    )
    .returning({id: reportDeliveries.id});
  return rows.length === 1;
}

type Outcome = {status: 'sent'; messageId: string} | {status: 'failed'; errorCode: TReportErrorCode};

export async function finishDelivery(
  recipient: Pick<IEnabledReportUser, 'ownerId' | 'reportForceRedeliveryAt'>,
  claim: Pick<IClaimedDelivery, 'id' | 'attemptCount'>,
  outcome: Outcome,
  now: Date,
): Promise<boolean> {
  const {ownerId, reportForceRedeliveryAt: forceAt} = recipient;
  const recorded = await db.transaction(async tx => {
    // Match the lock order used by unsubscribe and preference changes.
    await tx.select({id: preferences.ownerId}).from(preferences).where(eq(preferences.ownerId, ownerId)).for('update');
    const sent = outcome.status === 'sent';
    const rows = await tx
      .update(reportDeliveries)
      .set({
        status: outcome.status,
        updatedAt: now,
        ...(sent ? {resendMessageId: outcome.messageId, sentAt: now, errorCode: null} : {errorCode: outcome.errorCode}),
      })
      .where(
        and(
          eq(reportDeliveries.ownerId, ownerId),
          eq(reportDeliveries.id, claim.id),
          eq(reportDeliveries.attemptCount, claim.attemptCount),
          eq(reportDeliveries.status, 'pending'),
          sent ? eq(reportDeliveries.errorCode, 'DELIVERY_UNKNOWN') : undefined,
        ),
      )
      .returning({id: reportDeliveries.id});
    if (!rows.length) return false;
    await tx
      .update(preferences)
      .set({
        reportLastDeliveryStatus: outcome.status,
        ...(sent ? {reportLastDeliveryAt: now} : {}),
        ...(sent && forceAt
          ? {
              reportForceRedeliveryAt: sql`case when ${preferences.reportForceRedeliveryAt} = ${forceAt}::timestamptz then null else ${preferences.reportForceRedeliveryAt} end`,
            }
          : {}),
        updatedAt: now,
      })
      .where(eq(preferences.ownerId, ownerId));
    return true;
  });
  if (recorded) await invalidateUserCaches(ownerId, ['/api/preference']);
  return recorded;
}

export async function clearForceRedelivery(ownerId: string, forceRequestedAt: string, now: Date): Promise<void> {
  await db
    .update(preferences)
    .set({reportForceRedeliveryAt: null, updatedAt: now})
    .where(
      and(
        eq(preferences.ownerId, ownerId),
        sql`${preferences.reportForceRedeliveryAt} = ${forceRequestedAt}::timestamptz`,
      ),
    );
  await invalidateUserCaches(ownerId, ['/api/preference']);
}

export async function canDeliverReport(
  recipient: IEnabledReportUser,
  claim: Pick<IClaimedDelivery, 'id' | 'attemptCount'>,
): Promise<boolean> {
  if (!recipient.reportOptedInAt) return false;
  const [row] = await db
    .select({reportEmailsEnabled: preferences.reportEmailsEnabled})
    .from(preferences)
    .innerJoin(user, eq(user.id, preferences.ownerId))
    .innerJoin(reportDeliveries, eq(reportDeliveries.ownerId, preferences.ownerId))
    .where(
      and(
        eq(preferences.ownerId, recipient.ownerId),
        eq(preferences.reportsEnabled, true),
        eq(preferences.reportEmailsEnabled, true),
        eq(preferences.reportOptedInAt, recipient.reportOptedInAt),
        eq(preferences.reportConsentVersion, REPORT_CONSENT_VERSION),
        eq(user.emailVerified, true),
        eq(user.email, recipient.email),
        eq(reportDeliveries.id, claim.id),
        eq(reportDeliveries.attemptCount, claim.attemptCount),
        eq(reportDeliveries.status, 'pending'),
        isNull(reportDeliveries.errorCode),
        sql`${preferences.reportForceRedeliveryAt} is not distinct from ${reportDeliveries.forceRequestedAt}`,
      ),
    )
    .limit(1);
  return row?.reportEmailsEnabled === true;
}

/** Disables reports for an unsubscribe request and cancels pending deliveries. */
export async function unsubscribeReports(ownerId: string, now: Date, errorCode: string): Promise<void> {
  await db.transaction(async tx => {
    await tx
      .update(preferences)
      .set({reportEmailsEnabled: false, reportOptedOutAt: now, reportForceRedeliveryAt: null, updatedAt: now})
      .where(and(eq(preferences.ownerId, ownerId), eq(preferences.reportEmailsEnabled, true)));
    await tx
      .update(reportDeliveries)
      .set({status: 'failed', errorCode, updatedAt: now})
      .where(
        and(
          eq(reportDeliveries.ownerId, ownerId),
          isNull(reportDeliveries.errorCode),
          eq(reportDeliveries.status, 'pending'),
        ),
      );
  });
}
