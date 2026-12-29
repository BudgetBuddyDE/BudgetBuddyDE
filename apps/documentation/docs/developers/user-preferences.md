---
title: User preferences
description: Per-user application preferences and upgrade requirements.
icon: SlidersHorizontal
---

Each user has one preference record in `budgetbuddy_backend.preference`. The backend creates the record at registration. The API reads and updates it under `/api/preference`.

**Important:** Apply the database migrations before you start the updated backend. For installations with existing users, run the optional [one-time SQL backfill](#existing-installations-recommended-one-time-sql-backfill) before the restart. Without the backfill, the backend creates missing preferences on the first request with `onboardingCompleted: true` and logs a warning. It does not force existing users into onboarding. Back up the database before you upgrade. New installations without existing users do not need the backfill.

## Overview

Preferences are stored per user in `budgetbuddy_backend.preference`. API fields use camelCase. Database columns use snake_case.

| Field                 | Default         | Purpose                                    |
| --------------------- | --------------- | ------------------------------------------ |
| `onboardingCompleted` | `false`         | Whether the user has completed onboarding. |
| `language`            | `en_US`         | Preferred language and region locale.      |
| `timeZone`            | `Europe/Berlin` | Preferred IANA time zone.                  |
| `currency`            | `EUR`           | Preferred ISO 4217 currency code.          |

`owner_id` is the primary key and references `budgetbuddy_auth.user`. Deleting a user cascades to the preference record. The table also has server-managed `created_at` and `updated_at` columns.

## Registration and missing records

When Better Auth creates a user, the backend runs `initializePreferences(user.id)`. The insert uses `onboardingCompleted: false` and leaves the other values to the database defaults. The insert uses `ON CONFLICT DO NOTHING`, so retries do not replace existing preferences.

The registration hook awaits initialization. It logs failures without failing registration, because the user row may already be committed. User creation and preference initialization do not share one transaction.

`GET /api/preference` returns the current user preference. If no record exists, the backend logs a warning, creates one with defaults, and returns the persisted record. The repair path sets `onboardingCompleted: true`, because missing records are treated as existing accounts. Database failures return a request failure. The API does not return fabricated preference data.

This tradeoff is intentional. A missing record cannot distinguish an existing account from a new account whose registration hook failed. If initialization fails for a new user, a later successful preference request repairs the record with `onboardingCompleted: true`. This can skip onboarding. Initialization and repair never overwrite existing preferences.

## API

`PUT /api/preference` partially updates the current user preference. The payload MUST contain at least one supported field.

- `onboardingCompleted` is a boolean.
- `language` uses an underscore-separated locale such as `en_US` or `de_DE`.
- `timeZone` MUST be a valid IANA time zone.
- `currency` MUST be a valid ISO 4217 code.

Unknown fields, user IDs, and server-managed timestamps are rejected. The API SDK exposes the service as `apiClient.backend.preference`. Use its `get()` and `update(payload)` methods to keep the shared API response and error handling conventions.

## Web app language and currency

The web app supports English (`en_US`) and German (`de_DE`). Display currencies are EUR and USD.

The web app normalizes stored language codes to `en-US` and `de-DE` for browser formatting. Missing or unsupported language values fall back to English. Missing or unsupported currencies fall back to EUR. A fallback does not overwrite the stored value until the user saves settings.

The language list is an explicit allowlist in `apps/webapp/src/i18n/config.ts`. Additional locales need a catalog in `apps/webapp/src/i18n/messages`, an entry in `SUPPORTED_LOCALES`, message selection in `apps/webapp/src/i18n/request.ts`, and an option in `UserPreferences.tsx`. The currency selector lists only `EUR` and `USD`.

Changing the display currency changes formatting only. It does not convert transaction, budget, or recurring-payment amounts. English and German translation catalogs are shipped.

## Existing installations: recommended one-time SQL backfill

For instances with users created before user preferences existed, we recommend this backfill. It creates missing preference records and prevents repair warnings on those users' first requests. The backfill is optional because the backend can repair missing records. The regular Drizzle migrations are required in all cases.

Back up the database first. Stop all backend instances during the cutover so registrations or preference requests cannot race with the backfill. Apply the regular migrations before the backfill. Start the updated backend only after these steps.

```bash
pnpm --filter @budgetbuddyde/db run db:migrate
```

Run this SQL against the same database used by the backend:

```sql
INSERT INTO budgetbuddy_backend.preference (
  owner_id,
  onboarding_completed
)
SELECT id, true
FROM budgetbuddy_auth."user"
ON CONFLICT (owner_id) DO NOTHING;
```

The SQL creates preferences for existing users that do not have a record. Existing preference values are preserved. `language`, `time_zone`, and `currency` use their database defaults (`en_US`, `Europe/Berlin`, and `EUR`).

The backfill marks pre-existing accounts with `onboarding_completed = true`. The automatic repair path uses the same value. New registrations use `onboarding_completed = false`.

**Warning:** Do not run the backfill after new registrations resume. It would mark newly registered users with missing preferences as having completed onboarding. Do not use it as a general repair.

While the backend is stopped, the SQL is safe to rerun because of `ON CONFLICT DO NOTHING`. It inserts preference records only. It does not modify or delete user or financial data. For the complete upgrade procedure, see [Updating a self-hosted instance](/self-hosting/updating#user-preferences-upgrade).

## Related pages

- [Authentication](/developers/authentication)
- [Database](/developers/database)
- [Updating a self-hosted instance](/self-hosting/updating)
