import {UpdatePreferencePayload} from '@budgetbuddyde/api/preference';
import {user} from '@budgetbuddyde/db/auth';
import {preferences, reportDeliveries} from '@budgetbuddyde/db/backend';
import {and, eq, isNull} from 'drizzle-orm';
import {db} from '../db';
import {invalidateDomainMutation} from './cache';
import {normalizeResponse} from './response';
import {logger} from '../lib/logger';
import {initializePreferences} from '../lib/preferences';
import {REPORT_CONSENT_VERSION} from '../lib/reports/consent';
import {ApiResponse, HTTPStatusCode} from '../models';

const updateSchema = UpdatePreferencePayload;

function hasConsent(row: typeof preferences.$inferSelect) {
  return (
    row.reportsEnabled &&
    row.reportEmailsEnabled &&
    row.reportConsentVersion === REPORT_CONSENT_VERSION &&
    !!row.reportOptedInAt
  );
}

/** Projects a preference row onto the public API contract, excluding operator-only fields. */
function toPublicPreference(preference: typeof preferences.$inferSelect) {
  return {
    ownerId: preference.ownerId,
    onboardingCompleted: preference.onboardingCompleted,
    language: preference.language,
    timeZone: preference.timeZone,
    currency: preference.currency,
    reportsEnabled: preference.reportsEnabled,
    reportEmailsEnabled: hasConsent(preference),
    reportOptedInAt: preference.reportOptedInAt,
    reportOptedOutAt: preference.reportOptedOutAt,
    reportLastDeliveryAt: preference.reportLastDeliveryAt,
    reportLastDeliveryStatus: preference.reportLastDeliveryStatus,
    createdAt: preference.createdAt,
    updatedAt: preference.updatedAt,
  };
}

async function getOrCreate(userId: string) {
  const [current] = await db.select().from(preferences).where(eq(preferences.ownerId, userId)).limit(1);
  if (current) return current;

  // Missing records are treated as legacy accounts, never as first-run users.
  logger.warn('User preferences missing; initializing legacy defaults', {
    event: 'preferences.missing',
  });
  await initializePreferences(userId, true);
  const [created] = await db.select().from(preferences).where(eq(preferences.ownerId, userId)).limit(1);
  if (!created) throw new Error('Unable to initialize user preferences');
  return created;
}

export async function get(userId: string) {
  const preference = await getOrCreate(userId);
  return normalizeResponse(
    ApiResponse.builder().withStatus(HTTPStatusCode.OK).withData(toPublicPreference(preference)).withFrom('db').build(),
  );
}

export async function update(userId: string, input: unknown) {
  const parsed = updateSchema.safeParse(input);
  if (!parsed.success) {
    return normalizeResponse(
      ApiResponse.builder()
        .withStatus(HTTPStatusCode.BAD_REQUEST)
        .withMessage('Invalid preference payload')
        .withData(parsed.error.issues)
        .build(),
    );
  }

  await getOrCreate(userId);
  const updated = await db.transaction(async tx => {
    const [current] = await tx.select().from(preferences).where(eq(preferences.ownerId, userId)).limit(1).for('update');
    if (!current) throw new Error('Missing preference');
    const now = new Date();
    const updateData: Partial<typeof preferences.$inferInsert> = {...parsed.data, updatedAt: now};
    let disabling = false;

    const enabled = parsed.data.reportsEnabled ?? current.reportsEnabled;
    if (!enabled && parsed.data.reportEmailsEnabled) return 'disabled' as const;
    if (!enabled) updateData.reportEmailsEnabled = false;
    const requested = updateData.reportEmailsEnabled;
    if (requested && !hasConsent(current)) {
      const [account] = await tx
        .select({emailVerified: user.emailVerified})
        .from(user)
        .where(eq(user.id, userId))
        .limit(1);
      if (!account?.emailVerified) {
        return null;
      }
      updateData.reportOptedInAt = now;
      updateData.reportConsentVersion = REPORT_CONSENT_VERSION;
    } else if (requested === false && current.reportEmailsEnabled) {
      updateData.reportOptedOutAt = now;
      updateData.reportForceRedeliveryAt = null;
      disabling = true;
    }

    const [saved] = await tx.update(preferences).set(updateData).where(eq(preferences.ownerId, userId)).returning();

    if (!saved) throw new Error('Unable to update user preferences');

    if (disabling) {
      await tx
        .update(reportDeliveries)
        .set({status: 'failed', errorCode: 'disabled', updatedAt: now})
        .where(
          and(
            eq(reportDeliveries.ownerId, userId),
            eq(reportDeliveries.status, 'pending'),
            isNull(reportDeliveries.errorCode),
          ),
        );
    }

    return saved;
  });
  if (updated === 'disabled')
    return normalizeResponse(
      ApiResponse.builder().withStatus(HTTPStatusCode.BAD_REQUEST).withMessage('Enable reports first').build(),
    );
  if (!updated)
    return normalizeResponse(
      ApiResponse.builder()
        .withStatus(HTTPStatusCode.BAD_REQUEST)
        .withMessage('A verified email address is required to enable email reports')
        .withData([{path: ['reportEmailsEnabled'], message: 'Email address must be verified'}])
        .build(),
    );
  await invalidateDomainMutation(userId, '/api/preference');
  return normalizeResponse(
    ApiResponse.builder().withStatus(HTTPStatusCode.OK).withData(toPublicPreference(updated)).withFrom('db').build(),
  );
}
