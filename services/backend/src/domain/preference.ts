import {UpdatePreferencePayload} from '@budgetbuddyde/api/preference';
import {user} from '@budgetbuddyde/db/auth';
import {preferences, reportDeliveries} from '@budgetbuddyde/db/backend';
import {and, eq} from 'drizzle-orm';
import {db} from '../db';
import {invalidateDomainMutation} from './cache';
import {normalizeResponse} from './response';
import {logger} from '../lib/logger';
import {initializePreferences} from '../lib/preferences';
import {ApiResponse, HTTPStatusCode} from '../models';

const updateSchema = UpdatePreferencePayload;

/** Consent text version stored on opt-in; increment when the wording changes. */
export const REPORT_CONSENT_VERSION = '1';

/** Projects a preference row onto the public API contract, excluding operator-only fields. */
function toPublicPreference(preference: typeof preferences.$inferSelect) {
  return {
    ownerId: preference.ownerId,
    onboardingCompleted: preference.onboardingCompleted,
    language: preference.language,
    timeZone: preference.timeZone,
    currency: preference.currency,
    reportEnabled: preference.reportEnabled,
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
    userId,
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

  const current = await getOrCreate(userId);
  const now = new Date();
  const updateData: Partial<typeof preferences.$inferInsert> = {...parsed.data, updatedAt: now};
  let disabling = false;

  if (parsed.data.reportEnabled !== undefined && parsed.data.reportEnabled !== current.reportEnabled) {
    if (parsed.data.reportEnabled) {
      const [account] = await db
        .select({emailVerified: user.emailVerified})
        .from(user)
        .where(eq(user.id, userId))
        .limit(1);
      if (!account?.emailVerified) {
        return normalizeResponse(
          ApiResponse.builder()
            .withStatus(HTTPStatusCode.BAD_REQUEST)
            .withMessage('A verified email address is required to enable email reports')
            .withData([{path: ['reportEnabled'], message: 'Email address must be verified'}])
            .build(),
        );
      }
      updateData.reportOptedInAt = now;
      updateData.reportConsentVersion = REPORT_CONSENT_VERSION;
    } else {
      updateData.reportOptedOutAt = now;
      disabling = true;
    }
  }

  const [updated] = await db.update(preferences).set(updateData).where(eq(preferences.ownerId, userId)).returning();

  if (!updated) throw new Error('Unable to update user preferences');

  if (disabling) {
    await db
      .update(reportDeliveries)
      .set({status: 'failed', errorCode: 'disabled', updatedAt: now})
      .where(and(eq(reportDeliveries.ownerId, userId), eq(reportDeliveries.status, 'pending')));
  }

  await invalidateDomainMutation(userId, '/api/preference');
  return normalizeResponse(
    ApiResponse.builder().withStatus(HTTPStatusCode.OK).withData(toPublicPreference(updated)).withFrom('db').build(),
  );
}
