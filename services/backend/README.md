# `@budgetbuddyde/backend`

For full documentation, visit **[docs.budget-buddy.de › Services › Backend](https://docs.budget-buddy.de/services/backend/)**.

## Quick Start

```bash
# Install dependencies
pnpm install --frozen-lockfile

# Copy and configure environment variables
cp .env.example .env

# Start in development mode
pnpm run dev

# Build for production
pnpm run build

# Start in production mode
pnpm start
```

## Memory benchmark

After building the backend, run `node --optimize-for-size services/backend/scripts/memory-benchmark.mjs` from the repository root with the pinned Node version. Compare the median `rss` in bytes across three fresh processes. The script measures startup, 30 seconds of idle time after 20 `HEAD /health` requests, and another 30 seconds after loading the optional modules. It fails if those modules were already loaded on startup.

The benchmark uses synthetic configuration and loopback endpoints. An OAuth resource lookup diagnostic is expected without PostgreSQL. This measures the Node process only; verify container memory and authenticated workloads separately on Railway.

## Integrated authentication

Better Auth runs in this backend at `/api/auth/*`, including registration, sessions, OAuth, email verification, password resets, account management, and API keys. `GET /api/auth/export?format=json|csv` provides the auth metadata ZIP export. `/api/me` retains the domain `ApiResponse` request-context contract.

Set `AUTH_SECRET`, `RESEND_API_KEY`, and, in production, `BASE_URL` to the complete public backend URL. Use `NEXT_PUBLIC_BACKEND_SERVICE_HOST` in the web app for both domain and auth requests. OAuth callbacks use `<BASE_URL>/api/auth/callback/github` or `/google`.

`AUTH_REDIS_URL` / `AUTH_REDIS_DB` (default `0`) configure auth sessions independently of cache `REDIS_URL` / `REDIS_DB` (default `1`). Without auth Redis, sessions use PostgreSQL. Auth and domain tables use the existing database schemas and connection.

Follow the [cutover guide](https://docs.budget-buddy.de/self-hosting/updating#integrated-authentication-cutover) when replacing an existing standalone authentication deployment. Preserve its signing secret, cookies, and session store. External hosting, OAuth, proxy, and Concourse configuration changes must be performed by the operator.

## MCP authorization

The standalone [MCP service](../mcp/README.md) exposes the tools. This backend hosts Better Auth, OAuth discovery and the service-authenticated exchange at `POST /api/mcp/exchange`. Apply migration 0014 first. Set the same `MCP_SERVICE_SECRET` and `MCP_PUBLIC_URL` on both services and list the web app first in the backend's trusted origins. Keep the existing auth secret unchanged. See the [cutover guide](https://docs.budget-buddy.de/self-hosting/updating#standalone-mcp-cutover).

## Tests

Backend unit tests mock external database, Redis, mail, storage, and HTTP boundaries. Coverage requires at least 80% for statements, branches, functions, and lines:

```bash
pnpm exec turbo run test --filter=@budgetbuddyde/backend
```

## Credits

- [ExpressJS](https://expressjs.com/)
- [Drizzle ORM](https://orm.drizzle.team/)

## Configuration

All service configuration is centralized in [`src/config.ts`](src/config.ts). This includes environment-backed
infrastructure settings as well as rate limiting, scheduled jobs, caching, and attachment processing limits.
Backend modules consume the exported `config` object instead of reading environment variables directly.

## Attachment performance and safety

Transaction attachment endpoints are optimized for large attachment collections:

- `GET /api/transaction/:id/attachments` is paginated. When no range is supplied, the backend returns the first 24 attachments and caps each request at 100 attachments.
- `GET /api/transaction` returns only a small signed-url preview per transaction while still returning `attachmentCount` for the full count.
- Uploads are protected with server-side limits of 10 files per request and 20 MiB per file. The backend validates attachment content types and only accepts the configured image formats.
- Signed URLs remain short-lived and are generated only for the attachments that are actually returned to the client.
