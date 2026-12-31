---
title: Architecture
description: How a request flows through the monorepo.
icon: Network
---

BudgetBuddyDE is a TypeScript pnpm-workspace monorepo orchestrated by Turborepo. Builds follow the dependency graph (`dependsOn: ["^build"]`). Packages build before the services and apps that consume them.

## Request flow

```text
Browser
  │  fetch with credentials: 'include'
  ▼
Web app (apps/webapp)
  │  server components prefetch via apiClient; client components fetch on interaction
  ▼
API SDK (@budgetbuddyde/api)
  │  BackendService: query serialization, GET cache, invalidation, TResult
  │  EntityService: Zod-validated CRUD and batch calls
  ▼
Backend (services/backend)
  │  CORS → logging → auth endpoints and rate limits → request context
  │  → JSON parsing → MCP delegation → cache → router
  ▼
Router (Zod validation)
  │  ownerId filter on every query and write
  ▼
Drizzle → PostgreSQL
```

Supporting components:

- **Integrated Better Auth** handles authentication under `/api/auth/*` and validates domain request sessions in-process. Auth endpoints run before JSON parsing and domain cache middleware.
- **Redis** stores auth sessions when configured. It also stores cached responses and rate-limit counters.
- **S3-compatible storage** holds attachment files.
- **MCP service** provides 28 tools through the API SDK. The backend exchanges API keys or OAuth tokens for short-lived REST access.

## Error convention: `TResult`

API calls return a tuple and do not throw for expected failures:

```ts
type TResult<T> = [T, null] | [null, Error];
```

Keep this shape when you extend the API layer. Do not add a second error convention. Components present failures, usually with Snackbar retry flows.

## Response format

Domain backend routes return an `ApiResponse` object. Better Auth endpoints keep their native response formats.

```json
{
  "status": 200,
  "message": "Fetched user's transactions successfully",
  "data": [],
  "totalCount": 0,
  "from": "db"
}
```

Validation failures return HTTP 400 with message `Validation Error` and the Zod issues in `data`.

## Caching

There are two cache layers:

1. **Browser GET cache** in `BackendService`. It caches successful JSON GET responses for 30 seconds and invalidates them after mutations.
2. **Backend cache** in Redis, per route, with these TTLs:

| Route prefix            | TTL   |
| ----------------------- | ----- |
| `/api/category`         | 300 s |
| `/api/paymentMethod`    | 300 s |
| `/api/preference`       | 300 s |
| `/api/transaction`      | 60 s  |
| `/api/recurringPayment` | 300 s |
| `/api/budget`           | 300 s |
| `/api/insights`         | 120 s |

Only listed routes are cached. Successful REST and MCP mutations invalidate the affected owner-scoped cache keys through shared invalidation logic. Without `REDIS_URL`, the backend cache is disabled.

## Rate limiting

Production HTTP rate limits use Redis. Auth HTTP limits use `AUTH_REDIS_URL` when set, otherwise cache `REDIS_URL`. Domain limits use `REDIS_URL`. The MCP service uses its own production limiter with cache Redis or an in-memory fallback. The API-key plugin enforces its per-key limit in all environments.

| Service                    | Limit                |
| -------------------------- | -------------------- |
| Authentication             | 500 requests / 5 min |
| Backend                    | 300 requests / 5 min |
| Backend application export | 4 / 15 min           |
| Auth export                | 2 / 15 min           |
| MCP (`/mcp`)               | 120 / min / IP       |
| API keys                   | 250 requests / 5 min |

## Owner scope and writes

- Every domain entity is owner-scoped through `ownerId`. REST handlers and MCP tools pass the authenticated user to shared domain services. Those services filter every query and write by owner. Join tables derive ownership from linked entities.
- Batch operations are limited to 100 records. The backend verifies ownership of every ID before writing.
- Multi-step writes run in Drizzle transactions. Examples are batch create and update, category merge, and import.

## Web app state

Paged entity lists live in Redux Toolkit slices for transactions, categories, payment methods, recurring payments, and budgets. Component-only state, such as open dialogs, stays local. Server route pages parse URL and search filters, prefetch selected data, and pass it to client components. Domain mutations refresh Redux state. Better Auth uses `authClient.ts` and local API-key table state.

## Report archive

The authenticated `/api/reports` router checks the account and its `reportsEnabled` preference before serving month groups, accepting a job, returning its status or signing a download. The public unsubscribe route remains separate. Only `reportEmailsEnabled` with valid consent permits scheduled deliveries.

Manual requests use a client request ID. PostgreSQL workers claim queued or expired jobs with row locks and an attempt counter. Both the monthly job and manual requests reserve one version per owner, month and content hash before rendering. The workbook is uploaded to `{userId}/reports/{YYYY-MM}/{id}.xlsx` before publication. The version number and the original totals are stored in PostgreSQL. Jobs reuse existing content without changing its origin. Manual mail results belong to the job and never suppress a scheduled delivery.

## Monthly email reports

The backend schedules a daily report job (`0 2 * * *` in `config.timezone`) when `REPORT_EMAILS_ENABLED=true`. It evaluates the last completed calendar month in each enabled user's time zone and never sends reports for months that ended before the latest opt-in.

- Enabled users and their report data are loaded in keyset-paginated batches with owner-scoped set-based queries. Concurrency limits for data loading, workbook generation, and email delivery are configurable.
- The deterministic report dataset is hashed with SHA-256 using canonical JSON. Volatile values such as generation time, Resend metadata, delivery IDs, and styling are excluded.
- Delivered reports and idempotency keys live in `budgetbuddy_backend.report_delivery`. Normal delivery keys are `owner_id:period_key:content_hash`; forced redeliveries use `owner_id:period_key:force:<force_requested_at>`.
- The job sends a report only on first delivery, when the content hash changes for the evaluated month, or when `report_force_redelivery_at` is set. Unchanged reports skip workbook generation and email delivery. Successful forced sends clear the matching timestamp.
- Delivery rows are reserved with short atomic `INSERT ... ON CONFLICT DO NOTHING` statements and `UPDATE ... RETURNING` claims, without holding a database transaction during workbook generation or email delivery. A worker can reclaim a pending reservation after 15 minutes by default, provided dispatch has not started. Before contacting Resend, the worker commits a `DELIVERY_UNKNOWN` marker. Only one worker can make this transition. The worker retries the local success transaction up to three times in total. It saves the provider ID, updates the last delivery and clears a matching force request atomically.
- Rate limits and explicit service unavailability allow another attempt on a scheduled run after an exponential delay of 1 to 64 hours. Permanent rejections (`DELIVERY_REJECTED`) and uncertain outcomes (`DELIVERY_UNKNOWN`) block automatic retries for that key. A crash between marking dispatch and contacting Resend can therefore leave a report unsent. Check Resend's activity for the recipient and period before requesting a forced delivery. Leave the marker in place if acceptance cannot be ruled out.
- A failed dataset batch counts all eligible recipients in that batch as failures. Processing resumes at the next owner. A failure to load the next page of owners stops the run and increments the failure count.
- CPU-heavy Excel workbook generation runs in `exceljs` inside a reusable, bounded `worker_threads` pool. Reports are limited to 10,000 transactions, 10,000 execution rows, and a 10 MB workbook; exceeding a limit marks the delivery failed without sending a partial workbook.
- Emails go through Resend with the workbook attachment, a deterministic idempotency key derived from the delivery key, and `List-Unsubscribe` / `List-Unsubscribe-Post` headers. The signed unsubscribe token uses `REPORT_UNSUBSCRIBE_SECRET`, has no short expiry, and is handled by `POST /api/report/unsubscribe` outside domain authentication. `GET` redirects to the report settings.
- Logs include delivery ID, owner pseudonym, period key, status, duration, row counts, and sanitized error codes. Failures include the numeric upstream status when available. Free-form provider and exception messages are discarded. Logs never contain amounts, receivers, information text, raw user IDs, or the workbook.

## Related pages

- [Workspaces](/developers/workspaces)
- [Database](/developers/database)
- [Authentication](/developers/authentication)
- [API and MCP](/developers/api-and-mcp)
