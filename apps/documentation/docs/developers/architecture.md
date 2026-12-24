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

## Related pages

- [Workspaces](/developers/workspaces)
- [Database](/developers/database)
- [Authentication](/developers/authentication)
- [API and MCP](/developers/api-and-mcp)
