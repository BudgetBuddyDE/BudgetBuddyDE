---
title: Adding a feature
description: End-to-end recipe from database table to UI.
icon: Puzzle
---

Use this checklist to follow a domain feature through the monorepo. The category merge endpoint and the transaction list are useful reference implementations.

## 1. Database

1. Add or change tables in `packages/db/src/backend/tables.ts`. Add enums in `src/backend/enums.ts`. Add relations and views where needed.
2. Keep the owner scope. Domain entities reference the Better Auth user. Join tables derive ownership from linked entities. The backend filters every query and write by `ownerId`.
3. Generate and apply a migration:

```bash
pnpm --filter @budgetbuddyde/db run db:generate
pnpm --filter @budgetbuddyde/db run db:migrate
```

## 2. Contracts

1. Add Zod schemas under `packages/api/src/types/schemas` for entity, payload, and response shapes.
2. Extend the API SDK in `packages/api/src`, so the web app and external clients share one contract.
3. Keep `TResult` as the error convention. See [Architecture](/developers/architecture#error-convention-tresult).

## 3. Backend

1. Add or extend a `*.router.ts` module in `services/backend/src/router`. Export it from `router/index.ts` and mount it in `services/backend/src/server.ts`.
2. Understand the global middleware order. The server mounts CORS, request logging, auth endpoints, rate limits, health checks, request context, JSON parsing, MCP delegation, cache, and invalidation before router handlers. Each route adds Zod validation with `validateRequest`.
3. In each handler:
   - Read `req.context.user` and return 401 when it is missing.
   - Filter every query and write by `ownerId`.
   - Validate input with Zod through `validateRequest`.
   - Return `ApiResponse` builders.
   - Use Drizzle transactions for multi-step writes. Reuse the `batch.ts` helpers for batch operations with the 100-record limit.
4. If the route is cacheable, add it to the cache route list in `services/backend/src/config.ts`. Mutations MUST invalidate affected keys with `invalidateDomainMutation`. Domain responses use `sendDomainResponse` or `executeDomain`, so middleware invalidation does not run twice.

## 4. Web app

1. Add a Redux slice under `apps/webapp/src/lib/features` for paged entity state. Use local React state for component-only state.
2. Use the shared `apiClient` from `apps/webapp/src/apiClient.ts`. Do not add separate fetch calls.
3. Add UI under `apps/webapp/src/components`. Follow existing patterns for dialogs, tables, filters, and Snackbar retry flows. Server route pages prefetch data. Client components mutate data and refresh Redux state.
4. Validate forms with Zod. Preserve intent-based navigation and unrelated query parameters. Consume each intent once and remove only intent query parameters, including on failure.

## 5. Tests

- Backend: validation, owner scope, transaction and error paths in `services/backend/src/__tests__`.
- API SDK: query serialization, `TResult` behavior, and Zod validation.
- Web app: component behavior with Testing Library and semantic queries.

Run the narrow test first. Then run the full checks:

```bash
pnpm --filter @budgetbuddyde/backend test
pnpm run check
pnpm run typecheck
```

## 6. Documentation

- Put user-facing behavior in the [user guide](/users/getting-started).
- Put configuration or deployment impact in [Configuration](/self-hosting/configuration).
- Put architectural changes in [Architecture](/developers/architecture) or [Workspaces](/developers/workspaces).
- Follow [Documentation style](/developers/documentation) for page structure and validation.

## Next steps

- [Architecture](/developers/architecture)
- [Database](/developers/database)
- [API and MCP](/developers/api-and-mcp)
- [Documentation style](/developers/documentation)
