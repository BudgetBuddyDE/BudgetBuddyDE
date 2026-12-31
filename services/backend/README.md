# `@budgetbuddyde/backend`

The backend serves the domain REST API and integrated Better Auth. For full documentation, see [Workspaces](https://docs.budget-buddy.de/developers/workspaces), [Authentication](https://docs.budget-buddy.de/developers/authentication), and [API and MCP](https://docs.budget-buddy.de/developers/api-and-mcp).

## Quick start

```bash
pnpm install --frozen-lockfile
cp .env.example .env
pnpm run dev
```

For production:

```bash
pnpm run build
pnpm start
```

## Configuration

All service configuration is centralized in `src/config.ts`. It covers environment settings, rate limiting, scheduled jobs, caching, and attachment limits. Backend modules use the exported `config` object and do not read environment variables directly.

See the [configuration reference](https://docs.budget-buddy.de/self-hosting/configuration) for all variables.

## Integrated authentication

Better Auth runs in the backend at `/api/auth/*`. It covers registration, sessions, OAuth, email verification, password resets, account management, and API keys. `GET /api/auth/export?format=json|csv` returns the auth metadata ZIP export. `/api/me` keeps the domain `ApiResponse` contract.

Set `AUTH_SECRET`, `RESEND_API_KEY`, and, in production, `BASE_URL`. Set the web app `NEXT_PUBLIC_BACKEND_SERVICE_HOST` to the same backend origin.

`AUTH_REDIS_URL` and `AUTH_REDIS_DB` (default `0`) configure auth sessions independently of cache `REDIS_URL` and `REDIS_DB` (default `1`). Without auth Redis, sessions use PostgreSQL.

Follow the [integrated authentication cutover](https://docs.budget-buddy.de/self-hosting/updating#integrated-authentication-cutover) when you replace a standalone authentication deployment.

## MCP authorization

The standalone [MCP service](../mcp/README.md) exposes the MCP tools. The backend hosts Better Auth, OAuth discovery, and the service-authenticated exchange at `POST /api/mcp/exchange`.

Apply migration 0014 first. Set the same `MCP_SERVICE_SECRET` and `MCP_PUBLIC_URL` on the backend and MCP service. List the web app first in the backend `TRUSTED_ORIGINS`. Keep the existing auth secret unchanged.

See the [standalone MCP cutover](https://docs.budget-buddy.de/self-hosting/updating#standalone-mcp-cutover).

## Attachment safety

- `GET /api/transaction/:id/attachments` is paginated. Without a range, it returns the first 24 attachments and caps each request at 100.
- `GET /api/transaction` returns a small signed-URL preview and the `attachmentCount` for each transaction.
- Uploads are limited to 10 files per request and 20 MiB per file. The backend validates content types and accepts only configured image formats.
- Signed URLs are short-lived and exist only for returned attachments.

## Attachment screen previews

New uploads generate a private WebP preview when it is smaller than the stored file. The lightbox uses the
stored file for attachments without a preview. Downloads always use the stored file.

Migration `0016_retire_attachment_backfill` drops the temporary queue and its pending entries. It preserves
attachments and existing previews. The backend no longer processes old attachments at startup.

## Memory benchmark

After the build, run this command from the repository root with the pinned Node version:

```bash
node --optimize-for-size services/backend/scripts/memory-benchmark.mjs
```

Compare the median `rss` in bytes across three fresh processes. The script measures startup, 30 seconds of idle time after 20 `HEAD /health` requests, and another 30 seconds after loading the optional modules. It fails if those modules are already loaded on startup.

The benchmark uses synthetic configuration and loopback endpoints. An OAuth resource lookup diagnostic is expected without PostgreSQL. The result measures the Node process only. Verify container memory and authenticated workloads separately.

## Tests

Backend unit tests mock external database, Redis, mail, storage, and HTTP boundaries. Coverage requires at least 80% for statements, branches, functions, and lines.

```bash
pnpm exec turbo run test --filter=@budgetbuddyde/backend
```

## Credits

- [ExpressJS](https://expressjs.com/)
- [Drizzle ORM](https://orm.drizzle.team/)
