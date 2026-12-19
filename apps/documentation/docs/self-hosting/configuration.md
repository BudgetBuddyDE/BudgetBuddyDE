---
title: Configuration
description: Every environment variable for every workspace.
icon: Settings
---

Each workspace reads its own `.env` file. Copy the matching `.env.example` and adjust the values. This page is the single reference for all variables.

## Backend (`services/backend/.env`)

The backend serves domain routes and Better Auth under `/api/auth/*`. It uses one PostgreSQL database with the existing auth and domain schemas.

| Variable                                      | Required    | Default                                      | Description                                                                                                                                   |
| --------------------------------------------- | ----------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                | Yes         | N/A                                          | PostgreSQL connection string for both schemas.                                                                                                |
| `AUTH_SECRET`                                 | Yes         | N/A                                          | Session/token signing secret; preserve the existing value during migration.                                                                   |
| `RESEND_API_KEY`                              | Yes         | N/A                                          | Transactional verification, password reset, email change, and account deletion emails.                                                        |
| `BASE_URL`                                    | Production  | `http://localhost:<PORT>` outside production | Complete HTTP(S) backend origin, including a port if needed. Paths, queries, fragments, and credentials are rejected. Required in production. |
| `TRUSTED_ORIGINS`                             | Production  | `http://localhost:3000` for auth             | Comma-separated trusted origins. Put the web app first for OAuth redirects.                                                                   |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`   | No          | N/A                                          | Enable GitHub sign-in when both are set.                                                                                                      |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`   | No          | N/A                                          | Enable Google sign-in when both are set.                                                                                                      |
| `DISABLE_CSRF_CHECK`                          | No          | `false`                                      | Set to `true` only when your deployment requires disabling CSRF checks.                                                                       |
| `DISABLE_SIGNUP`                              | No          | `false`                                      | Close public registration.                                                                                                                    |
| `AUTH_REDIS_URL`                              | No          | N/A                                          | Independent Redis connection for auth sessions and auth HTTP rate limiting. Without it, sessions use PostgreSQL.                              |
| `AUTH_REDIS_DB`                               | No          | `0`                                          | Auth Redis database index; preserve the previous session store during migration.                                                              |
| `REDIS_URL`                                   | No          | N/A                                          | Response cache and domain HTTP limits. Does not enable auth Redis.                                                                            |
| `REDIS_DB`                                    | No          | `1`                                          | Backend cache Redis database index.                                                                                                           |
| `AWS_ENDPOINT_URL`                            | Attachments | N/A                                          | S3-compatible storage endpoint.                                                                                                               |
| `AWS_S3_BUCKET_NAME`                          | Attachments | N/A                                          | Attachment bucket.                                                                                                                            |
| `AWS_DEFAULT_REGION`                          | Attachments | N/A                                          | Storage region, for example `eu-central-1`.                                                                                                   |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Attachments | N/A                                          | Storage credentials.                                                                                                                          |
| `PORT`                                        | No          | `9000`                                       | Backend HTTP port.                                                                                                                            |
| `LOG_LEVEL`                                   | No          | `INFO`                                       | Log verbosity.                                                                                                                                |
| `LOG_HIDE_META`                               | No          | `false`                                      | Hide request metadata from logs.                                                                                                              |
| `TIMEZONE`                                    | No          | `Europe/Berlin`                              | Recurring-payment job and monthly budget calculations.                                                                                        |

All five `AWS_*` values must be set together for attachments. Auth and cache Redis may use the same server with separate database indices.

## MCP endpoint

Copy `services/mcp/.env.example` to `services/mcp/.env`. Generate a random secret with `openssl rand -hex 32`. Set the same `MCP_SERVICE_SECRET` on both services. Keep it separate from `AUTH_SECRET` and out of client code. Without it the backend rejects exchanges and MCP refuses to start. To rotate it, drain MCP traffic, update both secrets, restart the backend and MCP, then verify an authenticated tool call before resuming traffic.

Set `MCP_PUBLIC_URL` identically on both services, including the path `/mcp`. Use `http://localhost:8070/mcp` locally and an HTTPS URL such as `https://mcp.budget-buddy.de/mcp` in production. Set the backend's first `TRUSTED_ORIGINS` entry to the web app origin for login and consent.

On MCP, set `BACKEND_SERVICE_HOST` to the backend origin used by the SDK and `BACKEND_PUBLIC_URL` to the public backend origin matching `BASE_URL`. Use HTTPS outside loopback. Configure MCP's own `TRUSTED_ORIGINS` for browser clients. Requests without Origin are allowed. Set `TRUST_PROXY` to match your proxy chain. Production enforces 120 requests/minute/IP using MCP's `REDIS_URL` and `REDIS_DB` or memory if Redis is omitted. Redis failures fail closed.

The example client's `BUDGETBUDDY_BACKEND_URL` remains supported, as documented below.

## Web app (`apps/webapp/.env`)

| Variable                           | Required | Default | Description                                                     |
| ---------------------------------- | -------- | ------- | --------------------------------------------------------------- |
| `NEXT_PUBLIC_BACKEND_SERVICE_HOST` | Yes      | -       | Public URL of the backend, for example `http://localhost:9000`. |

> `NEXT_PUBLIC_*` variables are inlined during the build. Set them before running `vp run build`, and rebuild after changing them.

## Database migrations (`packages/db/.env`)

| Variable       | Required | Default | Description                                                        |
| -------------- | -------- | ------- | ------------------------------------------------------------------ |
| `DATABASE_URL` | Yes      | -       | PostgreSQL connection string used by `db:migrate` and `db:studio`. |

## Example client (`examples/api-key-client/.env`)

| Variable                   | Required | Default | Description                                            |
| -------------------------- | -------- | ------- | ------------------------------------------------------ |
| `BUDGETBUDDY_API_KEY`      | Yes      | -       | An API key created in the web app.                     |
| `BUDGETBUDDY_BACKEND_URL`  | Yes      | -       | Base URL of your backend.                              |
| `BUDGETBUDDY_RESULT_LIMIT` | No       | `5`     | How many transactions and recurring payments to print. |

## GitHub and Google sign-in

Create OAuth apps in the provider consoles and configure the redirect URIs with the public backend URL from `BASE_URL`:

- GitHub: `https://backend.example.com/api/auth/callback/github`
- Google: `https://backend.example.com/api/auth/callback/google`

Then set the client ID and secret in `services/backend/.env`. Providers are only enabled when both values are present.

## Email delivery with Resend

All transactional emails go through [Resend](https://resend.com). Create an API key, verify your sending domain there, and set `RESEND_API_KEY`. Without a working key, registration and password reset emails cannot be delivered.

## Object storage

Attachments work with any S3-compatible storage. Set all five `AWS_*` variables in `services/backend/.env`. BudgetBuddy uses virtual-hosted-style addressing, so the endpoint must support it. The bucket needs permissions for read, write, and delete of objects.
