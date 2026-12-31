---
title: Troubleshooting
description: Common problems and their solutions.
icon: Wrench
---

Use this page to solve common problems with a self-hosted instance.

## A service does not start

The services log a clear error when a required variable is missing, for example:

```text
EnvironmentNotSetError: RESEND_API_KEY
```

Compare the workspace `.env` file with the [configuration reference](/self-hosting/configuration). Each service reads only its own `.env` file. It does not read a shared file.

## Sign-in fails or sessions are lost

- **HTTP instead of HTTPS in production:** Production cookies are `Secure` and `SameSite=None`. Browsers reject them over plain HTTP. Use TLS.
- **Wrong `TRUSTED_ORIGINS`:** The backend accepts only the origins in this variable. Include the exact web app origin, including the scheme and port.
- **Custom domain:** Production cross-subdomain cookies use `.budget-buddy.de`. Change the domain in `services/backend/src/auth.ts` for your domain. See [Cookie domain](/self-hosting/production#cookie-domain).
- **The web app cannot reach authentication:** The web app sends auth requests to `/api/auth/*` on the browser-facing URL from `NEXT_PUBLIC_BACKEND_SERVICE_HOST`. After you change this value, rebuild the web app. Next.js inlines the value at build time.

## OAuth login fails

The redirect URI registered with GitHub or Google MUST match your public backend URL exactly:

- `https://backend.example.com/api/auth/callback/github`
- `https://backend.example.com/api/auth/callback/google`

Also check that the client ID and client secret are both set. A provider is enabled only when both values are present.

## The backend returns 401 for every request

The backend validates sessions locally with Better Auth. Check these items:

- The browser sends the cookie to the backend origin.
- `AUTH_SECRET` matches the previous deployment.
- `AUTH_REDIS_URL` and `AUTH_REDIS_DB` point to the previous session store.
- API-key callers send the key in the `x-api-key` header.

See [Integrated authentication cutover](/self-hosting/updating#integrated-authentication-cutover).

## Attachments fail

The error `Object storage is not configured. Set AWS_ENDPOINT_URL, ...` means that at least one of the five `AWS_*` variables is missing. Set all five variables.

If uploads still fail, check these items:

- The bucket name is correct.
- The credentials are valid.
- The storage supports virtual-hosted-style addressing.

## Emails are not delivered

The backend requires `RESEND_API_KEY`. Check the key and confirm that your sending domain is verified in Resend. Without working email delivery, users cannot reset passwords, change email addresses, or delete accounts.

## The app is slow or the cache seems inactive

Redis is optional.

- Without `REDIS_URL`, the backend response cache and domain rate limiting are disabled.
- Without `AUTH_REDIS_URL`, sessions are stored in PostgreSQL.
- Auth HTTP rate limits use auth Redis or cache Redis. They are disabled when neither URL is set.

Configure the applicable Redis connection to enable these features.

## Recurring payments are not created

- The backend MUST be running. The job runs once per day at 01:30 in the configured `TIMEZONE`.
- The job skips paused recurring payments.
- The job processes only occurrences scheduled for **today** in that timezone. It does not catch up missed days after downtime or after you unpause a payment.
- The job counts executed occurrences as **skipped**, not as failed. Editing or deleting their transactions does not make them executable again. Changing payment details does not reset this protection.
- **Failed** bookings leave no execution record. A later job run on the same day can try them again. The job schedules no extra retry run, and the next day does not retry the missed occurrence.
- The occurrences view shows a projection of the current schedule. It does not prove that a transaction exists. Check transactions and backend logs for actual results.
- Protection starts at the coordinated [idempotency cutover](/self-hosting/updating#recurring-payment-idempotency-cutover). Mixed old and new backend versions or an application-data restore into a new database do not preserve the guarantee.

## "relation does not exist" errors

The database migrations are not applied. Run:

```bash
pnpm --filter @budgetbuddyde/db run db:migrate
```

The command reads `DATABASE_URL` from `packages/db/.env`. Make sure that the value points to the same database as the backend `DATABASE_URL`.

## Still stuck?

- Check the service logs. Each service logs configuration, requests, and job runs.
- Check the health endpoints: `/api/health` on the web app and `/health` on the backend and MCP service.
- For `401` responses from MCP, check the MCP URL and issuer, the shared service secret, and the active grant or API key.
- For `403` responses, check the granted scopes and the MCP `TRUSTED_ORIGINS`.
- Search or open an issue on [GitHub](https://github.com/BudgetBuddyDE/BudgetBuddyDE/issues).

## Related pages

- [Configuration](/self-hosting/configuration)
- [Updating](/self-hosting/updating)
