---
title: Configuration
description: Environment variables for every workspace.
icon: Settings
---

Each workspace reads its own `.env` file. Copy the matching `.env.example` file and adjust the values. This page is the reference for all variables.

## Backend (`services/backend/.env`)

The backend serves domain routes and Better Auth under `/api/auth/*`. It uses one PostgreSQL database with the auth and domain schemas.

| Variable                                      | Required    | Default                                      | Description                                                                                                                                   |
| --------------------------------------------- | ----------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                | Yes         | N/A                                          | PostgreSQL connection string for both schemas.                                                                                                |
| `AUTH_SECRET`                                 | Yes         | N/A                                          | Session and token signing secret. Preserve the existing value during migration.                                                               |
| `RESEND_API_KEY`                              | Yes         | N/A                                          | Emails for verification, password reset, email change, and account deletion.                                                                  |
| `BASE_URL`                                    | Production  | `http://localhost:<PORT>` outside production | Complete HTTP(S) backend origin, including a port if needed. Paths, queries, fragments, and credentials are rejected. Required in production. |
| `TRUSTED_ORIGINS`                             | Production  | `http://localhost:3000` for auth             | Comma-separated trusted origins. Put the web app first for OAuth redirects.                                                                   |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`   | No          | N/A                                          | Enable GitHub sign-in when both are set.                                                                                                      |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`   | No          | N/A                                          | Enable Google sign-in when both are set.                                                                                                      |
| `DISABLE_CSRF_CHECK`                          | No          | `false`                                      | Set to `true` only when the deployment requires disabling CSRF checks.                                                                        |
| `DISABLE_SIGNUP`                              | No          | `false`                                      | Close public registration.                                                                                                                    |
| `AUTH_REDIS_URL`                              | No          | N/A                                          | Independent Redis connection for auth sessions and auth HTTP rate limiting. Without it, sessions use PostgreSQL.                              |
| `AUTH_REDIS_DB`                               | No          | `0`                                          | Auth Redis database index. Preserve the previous session store during migration.                                                              |
| `REDIS_URL`                                   | No          | N/A                                          | Response cache and domain HTTP limits. Does not enable auth Redis.                                                                            |
| `REDIS_DB`                                    | No          | `1`                                          | Backend cache Redis database index.                                                                                                           |
| `AWS_ENDPOINT_URL`                            | Attachments | N/A                                          | S3-compatible storage endpoint.                                                                                                               |
| `AWS_S3_BUCKET_NAME`                          | Attachments | N/A                                          | Attachment bucket.                                                                                                                            |
| `AWS_DEFAULT_REGION`                          | Attachments | N/A                                          | Storage region, for example `eu-central-1`.                                                                                                   |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | Attachments | N/A                                          | Storage credentials.                                                                                                                          |
| `PORT`                                        | No          | `9000`                                       | Backend HTTP port.                                                                                                                            |
| `LOG_LEVEL`                                   | No          | `INFO`                                       | Log verbosity.                                                                                                                                |
| `LOG_HIDE_META`                               | No          | `false`                                      | Hide request metadata from logs.                                                                                                              |
| `TIMEZONE`                                    | No          | `Europe/Berlin`                              | Timezone for the recurring-payment job and monthly budget calculations.                                                                       |

**Important:** Set all five `AWS_*` values together to enable attachments. Auth and cache Redis can use the same server with separate database indices.

## MCP endpoint

Copy `services/mcp/.env.example` to `services/mcp/.env`.

### Shared secret and URL

Generate a random secret with `openssl rand -hex 32`. Set the same `MCP_SERVICE_SECRET` on the backend and the MCP service. Keep it separate from `AUTH_SECRET` and out of client code.

**Important:** Without `MCP_SERVICE_SECRET`, the backend rejects exchanges and the MCP service does not start.

To rotate the secret:

1. Drain MCP traffic.
2. Update the secret on both services.
3. Restart the backend and the MCP service.
4. Verify an authenticated tool call.
5. Resume traffic.

Set `MCP_PUBLIC_URL` identically on both services, including the path `/mcp`. Use `http://localhost:8070/mcp` locally and an HTTPS URL such as `https://mcp.budget-buddy.de/mcp` in production.

Set the first backend `TRUSTED_ORIGINS` entry to the web app origin for login and consent.

### MCP service settings

- Set `BACKEND_SERVICE_HOST` to the backend origin that the API SDK uses.
- Set `BACKEND_PUBLIC_URL` to the public backend origin that matches `BASE_URL`. Use HTTPS outside loopback.
- Configure the MCP `TRUSTED_ORIGINS` for browser clients. Requests without `Origin` are allowed.
- Set `TRUST_PROXY` to match your proxy chain.
- In production, MCP limits traffic to 120 requests per minute and IP. It uses the MCP `REDIS_URL` and `REDIS_DB`, or memory when Redis is omitted. Redis failures fail closed.

The example client `BUDGETBUDDY_BACKEND_URL` remains supported. See [Example client](#example-client-examplesapi-key-clientenv).

## Web app (`apps/webapp/.env`)

| Variable                           | Required | Default | Description                                                     |
| ---------------------------------- | -------- | ------- | --------------------------------------------------------------- |
| `NEXT_PUBLIC_BACKEND_SERVICE_HOST` | Yes      | -       | Public URL of the backend, for example `http://localhost:9000`. |

**Note:** Next.js inlines `NEXT_PUBLIC_*` variables during the build. Set them before you run `vp run build`. Rebuild the web app after you change them.

## Server logging and OpenTelemetry

The backend, MCP service, and Next.js server use Pino through the shared logger. Production writes JSON to stdout. Development formats log output for local reading.

Set server `LOG_LEVEL` to `trace`, `debug`, `info` (default), `warn`, `error`, or `silent`. Only `NEXT_PUBLIC_LOG_LEVEL` controls browser logging.

### Request and error logs

Use `requestId` to match failures with request completion logs. Successful requests log at `debug`, client errors at `warn`, and server errors at `error`.

Keep development stdout local. It can include formatted arguments, sanitized error messages, source locations, and nested causes. Sensitive adapters such as Better Auth use fixed diagnostic labels. Production JSON includes the error type and selected error codes. OTLP logs use restricted message templates and approved fields in every environment.

### Structured auth logs

Auth logs use safe structured fields such as `authStage`, `authMethod`, `authOutcome`, and `authReason`.

- `info` reports successful exchanges, policy rejections, and service errors.
- `debug` adds validation checkpoints, timings, and successful delegated request details.
- Cookies, API keys, OAuth tokens, service secrets, emails, and raw user IDs never appear in structured logs.

### Exporters

| `OTEL_LOGS_EXPORTER` | `OTEL_TRACES_EXPORTER` | Collector receives                                  |
| -------------------- | ---------------------- | --------------------------------------------------- |
| `none`               | `none`                 | Nothing (default)                                   |
| `otlp`               | `none`                 | Logs                                                |
| `none`               | `otlp`                 | Traces                                              |
| `otlp`               | `otlp`                 | Logs and traces, correlated by trace ID and span ID |

Example for a local collector with an OTLP HTTP/protobuf receiver:

```dotenv
OTEL_LOGS_EXPORTER=otlp
OTEL_TRACES_EXPORTER=otlp
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
OTEL_METRICS_EXPORTER=none
OTEL_TRACES_SAMPLER=parentbased_always_on
```

Set these variables per process and restart the process.

- Default service names are `budgetbuddy-backend`, `budgetbuddy-mcp`, and `budgetbuddy-webapp`. Override them with `OTEL_SERVICE_NAME`.
- Use a reachable collector hostname inside containers.
- The common endpoint adds `/v1/logs` and `/v1/traces`. Signal-specific `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` and `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` require complete URLs.
- Use HTTPS in production. Inject `OTEL_EXPORTER_OTLP_HEADERS` from the secret store. Keep all values on the server.
- Only HTTP/protobuf is supported. No metrics are sent.

Generate `LOG_USER_PSEUDONYM_KEY` with `openssl rand -hex 32`. Set the same value in the backend and the web server only. Use a value that is separate from auth secrets and unique per environment.

Missing keys or keys shorter than 32 characters disable account correlation. Rotate both services together. Rotation changes future pseudonyms. Protect access to these records. The MCP service receives the pseudonym from the internal exchange and does not receive the key.

### Rollout

1. Deploy the backend before MCP.
2. Start with exports off.
3. Enable each exporter separately.
4. Check an authenticated dashboard request and the MCP tool `list_transactions`.
5. Search for the same `user_pseudonym` and inspect the exchange and API call in one MCP trace.
6. Check JSON and OTLP logs for unexpected identifiers before you enable production export.

Avoid ingesting stdout twice. Compare request latency, memory, and collector volume under representative load. For lower volume, use `OTEL_TRACES_SAMPLER=parentbased_traceidratio` with `OTEL_TRACES_SAMPLER_ARG=0.1` for a 10% root sampling target.

An absent endpoint disables the affected export. Batches can be lost when the collector is unavailable, the queue fills, or the process exits abruptly. For immediate rollback, set `OTEL_SDK_DISABLED=true` and restart. Local logging stays active. Restore the previous builds if the issue affects the logger itself.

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

Create OAuth apps in the provider consoles. Register the redirect URIs with the public backend URL from `BASE_URL`:

- GitHub: `https://backend.example.com/api/auth/callback/github`
- Google: `https://backend.example.com/api/auth/callback/google`

Then set the client ID and client secret in `services/backend/.env`. A provider is enabled only when both values are present.

## Email delivery with Resend

All transactional emails go through [Resend](https://resend.com). Create an API key, verify your sending domain, and set `RESEND_API_KEY`.

**Important:** Without a working key, registration and password reset emails cannot be delivered.

## Object storage

Attachments work with any S3-compatible storage. Set all five `AWS_*` variables in `services/backend/.env`.

BudgetBuddy uses virtual-hosted-style addressing. The endpoint MUST support it. The bucket needs permissions to read, write, and delete objects.

## Related pages

- [Installation](/self-hosting/installation)
- [Troubleshooting](/self-hosting/troubleshooting)
