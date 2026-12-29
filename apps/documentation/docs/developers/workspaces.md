---
title: Workspaces
description: What each package, service, and app is responsible for.
icon: Boxes
---

The pnpm workspace contains packages (`packages/*`), services (`services/*`), apps (`apps/webapp`, `apps/documentation`), and examples (`examples/*`). Packages emit to `lib/`, services to `build/`, the web app to `.next/`, and the documentation site to `dist/`. The static website in `apps/website` is outside the pnpm workspace.

## Applications

### `apps/webapp` - Next.js web app

Next.js 16 App Router application. Server route pages parse URL and search filters and prefetch selected data. Client components handle interaction, forms, dialogs, tables, and local UI state.

- `src/apiClient.ts` - creates the shared API SDK client from `NEXT_PUBLIC_BACKEND_SERVICE_HOST` (default `http://localhost:9000`). Authenticated browser requests send credentials.
- `src/app` - route groups `(auth)` and `(dashboard)`, plus internal Next.js routes under `api/`.
- `src/components` - domain UI grouped by area, such as Transaction, Budget, Category, Settings, and User.
- `src/lib/features` - Redux Toolkit slices for paged entity state.
- `src/i18n` - locale resolution and message catalogs.
- `src/logger.ts` - structured console logging through the shared logger package.

### `apps/documentation` - documentation site

Fumapress (Fumadocs) site served at [docs.budget-buddy.de](https://docs.budget-buddy.de). Content lives in `docs/`. Navigation uses `meta.json` files in each folder. Fumapress requires Node.js 24 or later.

## Services

### `services/backend` - domain API and authentication

Express API under `/api/*`. Routers validate with Zod, enforce owner scope, and return `ApiResponse` values. The service also hosts Better Auth under `/api/auth/*`, authentication emails, OAuth, API keys, the daily recurring-payment job, and import and export endpoints. `src/auth.ts` configures Better Auth with the shared Drizzle PostgreSQL connection.

- `src/server.ts` - middleware order, route mounts, and cron schedule.
- `src/router/index.ts` - domain router exports. Each `*.router.ts` file is one domain.
- `src/domain` - owner-scoped domain services shared by REST and MCP.
- `src/middleware` - request context, auth, cache, and logging.
- `src/lib` - S3 client, attachment handler, preferences, email, and logger.
- `src/oauth` - provider configuration, connections, and scoped REST credentials.

### `services/mcp` - MCP service

Stateless Streamable HTTP transport and SDK tools. See [API and MCP](/developers/api-and-mcp).

- `src/tools` - SDK tool definitions and tool names.
- `src/authentication.ts` - API-key and OAuth authentication and tool scope checks.
- `src/router.ts` - MCP HTTP transport, origin validation, and rate limiting.
- `src/oauth.ts` - OAuth token validation.
- `src/lib/logger.ts` - structured console logging through the shared logger package.

## Packages

| Package           | Purpose                                                                                                                                              | Entry points                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `packages/api`    | Typed HTTP boundary: query serialization, GET caching, cache invalidation, HTTP/JSON errors, `TResult`; `EntityService` validates responses with Zod | `src/api.ts`, `src/services/backend.service.ts`, `src/services/entity.service.ts`, `src/types/schemas` |
| `packages/db`     | Drizzle PostgreSQL schema: Better Auth tables (`src/auth`), backend tables, relations, enums, views (`src/backend`)                                  | `src/backend/tables.ts`, `src/backend/enums.ts`, exports `@budgetbuddyde/db/backend` and `/auth`       |
| `packages/core`   | Shared `BackendConfig` base class, environment parsing, and error primitives                                                                         | `src/config/BackendConfig.ts`, `src/error/`                                                            |
| `packages/charts` | Recharts-based chart components, primitives, and chart theme                                                                                         | `src/index.ts`, `src/primitives`, `src/theme`                                                          |
| `packages/logger` | Cross-cutting structured logging facade with Pino and OpenTelemetry adapters                                                                         | `src/`                                                                                                 |

## Examples

### `examples/api-key-client`

Runnable Node.js and TypeScript example. It authenticates against the backend with a user API key (`x-api-key`) through the API SDK and prints recent transactions and recurring payments. See [API keys and MCP](/users/api-keys).

## Import boundaries

Use `@budgetbuddyde/*` imports across workspace boundaries. Never reach into another workspace's `src` internals. Inside the web app, use the `@/*` alias for `apps/webapp/src`.

## Related pages

- [Getting started](/developers/getting-started)
- [Architecture](/developers/architecture)
- [Database](/developers/database)
- [Adding a feature](/developers/adding-a-feature)
