---
title: Updating
description: Upgrade a self-hosted instance and keep backups.
icon: RefreshCw
---

This guide updates a self-hosted instance. Some updates need a coordinated cutover with downtime. Read the applicable section before you start.

## Back up first

**Warning:** Always back up the database before you update:

```bash
docker exec db pg_dump -U myuser mydatabase > backup-$(date +%Y-%m-%d).sql
```

If you use attachments, back up your object storage bucket as well.

## Update procedure

1. Get the new source code.
2. Install dependencies.
3. Apply database migrations.
4. Build all workspaces.
5. Restart the services.

```bash
git pull
pnpm install --frozen-lockfile
pnpm --filter @budgetbuddyde/db run db:migrate
pnpm run build
```

Migrations and documented data backfills can change database data. Schema migrations are additive in normal releases. A backup is still the fastest way to recover from a problem.

## User preferences upgrade

Apply the regular Drizzle schema migrations before you start the updated backend.

If your instance has users created before user preferences were introduced, run the optional [one-time SQL backfill](/developers/user-preferences#existing-installations-recommended-one-time-sql-backfill). It adds missing preferences with completed onboarding and prevents warnings on those users' first requests. Without the backfill, the backend adds missing records with `onboardingCompleted: true`. It does not force existing users into onboarding.

Stop all backend instances while you apply migrations and the optional backfill. Then start the updated backend.

**Important:** Do not run the backfill after new registrations resume. New installations without existing users do not need this step.

## Integrated authentication cutover

Authentication is part of the backend at `/api/auth/*`. The standalone authentication workspace is removed. Perform a coordinated cutover of the backend and web app. This cutover has no legacy auth-host variable and no route aliases.

1. Back up PostgreSQL and keep the old deployment configuration for rollback. The existing auth and domain schemas stay unchanged. The backend `DATABASE_URL` database MUST contain both schemas.
2. Copy `AUTH_SECRET`, `RESEND_API_KEY`, OAuth credentials, and auth feature flags to the backend environment. Preserve the signing secret and cookie settings. Set `BASE_URL` to the complete public backend URL.
3. If sessions used Redis, copy the old auth `REDIS_URL` to backend `AUTH_REDIS_URL` and the old auth `REDIS_DB` to `AUTH_REDIS_DB` (default `0`). Keep cache `REDIS_URL` and `REDIS_DB` (default `1`) separate. Without the previous auth store, Redis-backed sessions cannot be recovered and users must sign in again.
4. Remove backend `AUTH_SERVICE_HOST` and web app `NEXT_PUBLIC_AUTH_SERVICE_HOST`. Set web app `NEXT_PUBLIC_BACKEND_SERVICE_HOST` and rebuild the web app. Custom API consumers MUST use `new Api(backendHost, logger?)`. Auth exports move from `/api/export` on the old auth host to `/api/auth/export` on the backend.
5. Update reverse proxies, GitHub and Google callback registrations, Railway environment bindings and templates, and monitoring or health checks to the backend URL. Stop the old auth process during the cutover. `/api/me` keeps the backend `ApiResponse` contract.
6. Verify sign-in, session continuation, OAuth, password-reset emails, API keys and MCP, auth exports, and application exports. Then retire the standalone authentication deployment and Concourse pipeline. The backend pipeline covers authentication and domain code with at least 80% unit coverage for statements, branches, functions, and lines.

No repository command changes OAuth providers, reverse proxies, hosting templates, or live pipelines automatically. To roll back, restore the previous environment layout, callback URLs, web app build, and standalone auth process together.

## Standalone MCP cutover

1. Back up PostgreSQL, the previous builds, and the proxy settings. Keep the existing auth secret and cookies. Apply migration 0014 with the database pipeline before you start the new backend.
2. Deploy the backend and web app with the [MCP configuration](/self-hosting/configuration#mcp-endpoint). Build `services/mcp/Dockerfile` from the repository root or use `services/mcp/railway.json`. Route the MCP subdomain to port 8070, including discovery and health paths. Preserve `Authorization`, DPoP, `Origin`, and streaming responses. Do not log credentials, query strings, or signed links in the proxy.
3. Check both health endpoints, discovery, login, consent, refresh, and revocation. Move clients from backend `/mcp` to the new host with their existing keys. Test initialization, tool listing, reads, writes, ownership, and cache invalidation. Retire the old route.
4. To roll back, stop MCP, restore the previous backend and web app, route clients to the old endpoint, and use API keys. Keep the additive tables and protect the signing keys.

## Recurring-payment idempotency cutover

The idempotency update adds internal execution records. They protect automatic bookings by recurring-payment ID, scheduled date, and payment content. This protection also applies to repeated or concurrent runs of updated backend instances that share a database. Old transactions have no reliable schedule association and are not backfilled.

1. Back up the complete database and keep the previous build and configuration.
2. Stop **all** old backend instances. Let in-flight jobs finish before you start the new version.
3. Apply the migrations with `pnpm --filter @budgetbuddyde/db run db:migrate`.
4. Start only the updated backend before the first scheduled run of a day for which the old version has not generated transactions. If the old version already booked today's occurrences, do not run the new job today. The first protected run MUST be on a later day. Dates follow the configured `TIMEZONE`.
5. Check the first run logs. The log counts newly booked occurrences as processed, existing records as skipped, and unsuccessful attempts as failed.

**Warning:** Do not mix old and updated backend versions. The old version bypasses execution records and can create duplicate transactions. A rollback to the old version also removes the guarantee, even if the new table stays in the database. The job does not catch up missed days and adds no automatic retries. Plan the cutover around the configured schedule.

## Content-aware migration

The content-aware update also requires a coordinated migration:

1. Stop all backend instances.
2. Back up the database.
3. Apply all migrations through `0012_recurring_payment_json_content`.
4. Start only the updated build.

Migration 0011 adds a content fingerprint to the primary key. Migration 0012 converts its Base64 snapshots to compact UTF-8 JSON. It recomputes the fingerprints atomically without changing the JSON bytes. Invalid Base64 or UTF-8 aborts the migration. Investigate the affected data. Do not delete execution records.

Earlier execution records without snapshots stay protected for the entire occurrence. Do not mix older and updated builds. Earlier builds use an incompatible conflict target or hash Base64 instead of JSON. This can cause duplicate bookings. A rollback needs the previous database backup, not only the previous application build.

Changed payment details can create an additional full transaction on the same day. Reverting to details that are already booked does not.

Full database backups preserve execution history. Application-data ZIP exports do not. An import into a fresh database starts without execution history.

## Verify

After you restart the services:

- Check the [health endpoints](/self-hosting/installation#6-verify). Include database and Redis connectivity.
- Sign in and open the dashboard once.
- Check the backend logs for errors from the daily recurring-payment job.

## Rolling back

1. Stop the services.
2. Check out the previous release with `git checkout <tag>`.
3. Restore the backup if the update included a schema migration that you need to undo.
4. Run `pnpm install --frozen-lockfile` and `pnpm run build`.
5. Restart the services.

## Related pages

- [Troubleshooting](/self-hosting/troubleshooting)
- [Configuration](/self-hosting/configuration)
