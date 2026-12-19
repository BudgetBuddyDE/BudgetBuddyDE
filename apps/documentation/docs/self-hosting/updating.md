---
title: Updating
description: Upgrade a self-hosted instance and keep backups.
icon: RefreshCw
---

## Back up first

Always create a database backup before updating:

```bash
docker exec db pg_dump -U myuser mydatabase > backup-$(date +%Y-%m-%d).sql
```

If you use attachments, back up your object storage bucket as well.

## Update

```bash
git pull
pnpm install --frozen-lockfile
pnpm --filter @budgetbuddyde/db run db:migrate
pnpm run build
```

Then restart your services so they run the new build.

Migrations and any explicitly documented data backfills can change database data. Schema migrations are additive in normal releases, but a backup is still the fastest way back if something goes wrong.

## User preferences upgrade

Apply the regular Drizzle schema migrations before starting the updated backend. If your instance already has users created before user preferences were introduced, we also recommend the optional [one-time SQL backfill](/developers/user-preferences#existing-installations-recommended-one-time-sql-backfill) during the upgrade. It pre-populates missing preferences with completed onboarding and avoids warnings on those users' first requests. Without the backfill, the backend repairs missing records with `onboardingCompleted: true`; it does not force existing users into onboarding. Stop all backend instances while applying migrations and the optional backfill, then start the updated backend. Do not run a blanket backfill after new registrations resume. New installations without existing users do not need this SQL step.

## Integrated authentication cutover

Authentication is now part of the backend at `/api/auth/*`; the standalone authentication workspace has been removed. Perform a coordinated cutover of backend and web app. This is a direct cutover with no legacy auth-host variable or route aliases.

1. Back up PostgreSQL and retain the old deployment configuration for rollback. The existing auth and domain schemas remain unchanged, and both must be present in the backend's `DATABASE_URL` database.
2. Copy `AUTH_SECRET`, `RESEND_API_KEY`, OAuth credentials, and auth feature flags into the backend environment. Preserve the signing secret and cookie settings. Set `BASE_URL` to the complete public backend URL.
3. If sessions previously used Redis, copy the old auth `REDIS_URL` to backend `AUTH_REDIS_URL` and the old auth `REDIS_DB` to `AUTH_REDIS_DB` (default `0`). Keep cache `REDIS_URL` / `REDIS_DB` (default `1`) separate. Without the previous auth store, existing Redis-backed sessions cannot be recovered and users must sign in again.
4. Remove backend `AUTH_SERVICE_HOST` and web app `NEXT_PUBLIC_AUTH_SERVICE_HOST`. Set web app `NEXT_PUBLIC_BACKEND_SERVICE_HOST` and rebuild. Custom API consumers must use `new Api(backendHost, logger?)`; auth exports move from `/api/export` on the old auth host to `/api/auth/export` on the backend.
5. Update reverse proxies, GitHub/Google callback registrations, Railway environment bindings/templates, and any monitoring or health checks to the backend URL. Stop the old auth process as part of the cutover. `/api/me` retains the backend `ApiResponse` contract.
6. Verify sign-in, session continuation, OAuth, password-reset emails, API keys/MCP, and both auth and application exports. Then retire the standalone authentication deployment and Concourse pipeline. The backend pipeline covers authentication and domain code, with 80% minimum unit coverage for statements, branches, functions, and lines.

No repository command automatically changes OAuth providers, reverse proxies, hosting templates, or live pipelines. Rollback requires restoring the previous environment layout, callback URLs, web app build, and standalone auth process together.

## Standalone MCP cutover

1. Back up PostgreSQL, the previous builds and proxy settings. Keep the existing auth secret and cookies. Apply migration 0014 using the database pipeline before starting the new backend.
2. Deploy the backend and web app with the [MCP configuration](/self-hosting/configuration#mcp-endpoint). Build `services/mcp/Dockerfile` from the repository root or use `services/mcp/railway.json`. Route the MCP subdomain to port 8070 including discovery and health paths. Preserve Authorization, DPoP, Origin and streaming responses. Exclude credentials, query strings and signed links from proxy logs.
3. Check both health endpoints, discovery, login, consent, refresh and revocation. Move clients from backend /mcp to the new host with existing keys. Test initialization, tool listing, reads, writes, ownership and cache invalidation. Retire the old route.
4. To roll back, stop MCP, restore the previous backend and web app, route clients back to the old endpoint and use API keys. Retain the additive tables and protect the signing keys.

## Recurring-payment idempotency cutover

The idempotency update adds internal execution records. They protect automatic bookings by recurring-payment ID, scheduled date, and payment content, including repeated or concurrent runs of updated backend instances sharing the same database. Old transactions have no reliable schedule association and are not backfilled.

1. Back up the complete database and retain the previous build and configuration.
2. Stop **all** old backend instances and allow their in-flight jobs to finish before starting the new version.
3. Apply the migrations with `pnpm --filter @budgetbuddyde/db run db:migrate`.
4. Start only the updated backend, before the first scheduled run of a day for which the old version has not already generated transactions. If the old version already booked today's occurrences, do not run the new job for today; the first protected run must be on a later day. Dates follow the configured `TIMEZONE`.
5. Check the first run's logs: newly booked occurrences count as processed, existing records as skipped, and unsuccessful attempts as failed.

Do not mix old and updated backend versions: the old version bypasses execution records and can still generate duplicate transactions. Rolling back to the old version also removes the guarantee, even if the new table remains in the database. The job does not catch up missed days or add automatic retries. Plan the cutover around the configured schedule so that stopping services does not miss a needed run.

The content-aware update requires a coordinated migration as well: stop all backend instances, back up, apply all migrations through `0012_recurring_payment_json_content`, then start only the updated build. Migration 0011 adds a content fingerprint to the primary key. Migration 0012 converts its Base64 snapshots back to compact UTF-8 JSON and recomputes the fingerprints atomically without changing the JSON bytes. Invalid Base64 or UTF-8 aborts migration; investigate the affected data rather than deleting execution records. Earlier execution records without snapshots remain protected for the entire occurrence. Do not mix older and updated builds: earlier builds either use an incompatible conflict target or hash Base64 rather than JSON, which could allow duplicate bookings. A rollback needs the previous database backup, not just the previous application build. Changed payment details can now produce an additional full transaction on the same day; reverting to already booked details does not.

Full database backups preserve execution history. Application-data ZIP exports do not; restoring them into a fresh database starts without that history.

## Verify

After restarting:

- Check the [health endpoints](/self-hosting/installation#6-verify), including database and Redis connectivity.
- Sign in and open the dashboard once.
- Check the backend logs for errors from the daily recurring-payment job.

## Rolling back

1. Stop the services.
2. Check out the previous release (`git checkout <tag>`).
3. Restore the backup if the update included a schema migration you need to undo.
4. Run `pnpm install --frozen-lockfile` and `pnpm run build` again, then restart.

## Next step

- [Troubleshooting](/self-hosting/troubleshooting)
