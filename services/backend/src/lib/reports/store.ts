import {user} from '@budgetbuddyde/db/auth';
import {preferences, reportDeliveries} from '@budgetbuddyde/db/backend';
import {and, asc, desc, eq, gt, lt, or, sql} from 'drizzle-orm';
import {REPORT_CONSENT_VERSION} from './consent';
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

export interface IClaimedDelivery {
  id: string;
  deliveryKey: string;
  status: 'pending' | 'sent' | 'failed';
  attemptCount: number;
}

/** Loads one keyset-paginated batch of enabled report users with their email. */
export async function loadEnabledReportUsers(
  cursor: string | undefined,
  limit: number,
): Promise<IEnabledReportUser[]> {
  const conditions = [eq(preferences.reportEnabled, true),eq(preferences.reportConsentVersion,REPORT_CONSENT_VERSION)];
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
      reportForceRedeliveryAt: sql<string | null>`to_char(${preferences.reportForceRedeliveryAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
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
          eq(reportDeliveries.status, 'failed'),
          and(eq(reportDeliveries.status, 'pending'), lt(reportDeliveries.updatedAt, leaseCutoff)),
        ),
      ),
    )
    .returning({
      id: reportDeliveries.id,
      deliveryKey: reportDeliveries.deliveryKey,
      status: reportDeliveries.status,
      attemptCount: reportDeliveries.attemptCount,
    });
  return row;
}

export async function markDeliverySent(
  deliveryId: string,
  attemptCount: number,
  messageId: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(reportDeliveries)
    .set({status: 'sent', resendMessageId: messageId, errorCode: null, sentAt: now, updatedAt: now})
    .where(
      and(
        eq(reportDeliveries.id, deliveryId),
        eq(reportDeliveries.attemptCount, attemptCount),
        eq(reportDeliveries.status, 'pending'),
      ),
    )
    .returning({id: reportDeliveries.id});
  return rows.length > 0;
}

export async function markDeliveryFailed(
  deliveryId: string,
  attemptCount: number,
  errorCode: string,
  now: Date,
): Promise<boolean> {
  const rows = await db
    .update(reportDeliveries)
    .set({status: 'failed', errorCode, updatedAt: now})
    .where(
      and(
        eq(reportDeliveries.id, deliveryId),
        eq(reportDeliveries.attemptCount, attemptCount),
        eq(reportDeliveries.status, 'pending'),
      ),
    )
    .returning({id: reportDeliveries.id});
  return rows.length > 0;
}

export async function recordPreferenceDelivery(
  ownerId: string,
  status: 'sent' | 'failed',
  now: Date,
): Promise<void> {
  await db
    .update(preferences)
    .set({
      reportLastDeliveryStatus: status,
      ...(status === 'sent' ? {reportLastDeliveryAt: now} : {}),
      updatedAt: now,
    })
    .where(eq(preferences.ownerId, ownerId));
  await invalidateUserCaches(ownerId, ['/api/preference']);
}

export async function clearForceRedelivery(
  ownerId: string,
  forceRequestedAt: string,
  now: Date,
): Promise<void> {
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

export async function canDeliverReport(recipient: IEnabledReportUser, claim: Pick<IClaimedDelivery, 'id' | 'attemptCount'>): Promise<boolean> {
  if (!recipient.reportOptedInAt) return false;
  const [row] = await db
    .select({reportEnabled: preferences.reportEnabled})
    .from(preferences)
    .innerJoin(user, eq(user.id, preferences.ownerId))
    .innerJoin(reportDeliveries, eq(reportDeliveries.ownerId, preferences.ownerId))
    .where(and(
      eq(preferences.ownerId, recipient.ownerId), eq(preferences.reportEnabled, true),
      eq(preferences.reportOptedInAt, recipient.reportOptedInAt),
      eq(preferences.reportConsentVersion,REPORT_CONSENT_VERSION),
      eq(user.emailVerified, true), eq(user.email, recipient.email),
      eq(reportDeliveries.id, claim.id), eq(reportDeliveries.attemptCount, claim.attemptCount),
      eq(reportDeliveries.status, 'pending'),
      sql`${preferences.reportForceRedeliveryAt} is not distinct from ${reportDeliveries.forceRequestedAt}`,
    ))
    .limit(1);
  return row?.reportEnabled === true;
}

/** Disables reports for an unsubscribe request and cancels pending deliveries. */
export async function unsubscribeReports(ownerId: string, now: Date, errorCode: string): Promise<void> {
  await db.transaction(async tx => {
    await tx
      .update(preferences)
      .set({reportEnabled: false, reportOptedOutAt: now, reportForceRedeliveryAt: null, updatedAt: now})
      .where(and(eq(preferences.ownerId, ownerId), eq(preferences.reportEnabled,true)));
    await tx
      .update(reportDeliveries)
      .set({status: 'failed', errorCode, updatedAt: now})
      .where(and(eq(reportDeliveries.ownerId, ownerId), eq(reportDeliveries.status, 'pending')));
  });
}
