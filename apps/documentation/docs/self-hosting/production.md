---
title: Production
description: Go live with a self-hosted instance.
icon: ShieldCheck
---

This guide prepares a self-hosted instance for production.

## Production configuration

1. Set `NODE_ENV=production` for all services and use HTTPS for the web app and backend. Production cookies are `Secure` and `SameSite=None`.
2. Set backend `TRUSTED_ORIGINS` to the exact web app origins, for example `https://app.example.com`.
3. Set backend `BASE_URL` to the complete public HTTP(S) origin. Do not include a path, query, fragment, or credentials. For example, use `https://backend.example.com`. The backend serves authentication under `/api/auth/*`.
4. Set `NEXT_PUBLIC_BACKEND_SERVICE_HOST` before you build the web app. This is the only backend and auth URL for the web app.
5. Set `AUTH_SECRET` and `RESEND_API_KEY`. Replace the development infrastructure credentials. Set `DISABLE_SIGNUP=true` if registration MUST be closed.
6. Back up PostgreSQL and attachment storage. Existing instances MUST follow the [integrated authentication cutover](/self-hosting/updating#integrated-authentication-cutover).

## Cookie domain

Production cross-subdomain cookies use the `.budget-buddy.de` domain in `services/backend/src/auth.ts`. For your own domain, change the domain value to your domain, for example `.example.com`.

Keep the existing cookie prefix and signing secret during a migration. This preserves compatible sessions.

## Build and run

```bash
pnpm install --frozen-lockfile
pnpm run build
pnpm --filter @budgetbuddyde/backend start
pnpm --filter @budgetbuddyde/webapp start
```

Turbo builds dependencies before their consumers. Run the services under a process manager such as systemd, Docker, PM2, or your hosting platform.

**Important:** Keep the backend running. It runs the daily recurring-payment job.

## Containers

The backend image builds from the repository root:

```bash
docker build --build-arg SOURCE_SHA="$(git rev-parse HEAD)" -f services/backend/Dockerfile -t budgetbuddyde/backend:local .
```

The documentation image also builds from the repository root. It uses the root lockfile and Turbo dependency graph, then serves the static output with nginx:

```bash
docker build -f apps/documentation/Dockerfile -t budgetbuddyde/documentation:local .
```

The web app has no Dockerfile in this repository. For a separately maintained web app image, pass `NEXT_PUBLIC_BACKEND_SERVICE_HOST` and other public Next.js variables during the build. Setting these variables only when you start a container does not change the compiled frontend.

The website image builds from `apps/website` because it serves checked-in static files directly:

```bash
docker build -f Dockerfile -t budgetbuddyde/website:local apps/website
```

## MCP service

Deploy the MCP service separately. Follow the [MCP cutover guide](/self-hosting/updating#standalone-mcp-cutover).

## Reverse proxy

A minimal Caddy configuration routes the web app, backend, and MCP service:

```text
app.example.com {
  reverse_proxy localhost:3000
}

backend.example.com {
  reverse_proxy localhost:9000
}

mcp.example.com {
  reverse_proxy localhost:8070
}
```

Register the GitHub and Google callbacks as `https://backend.example.com/api/auth/callback/github` and `https://backend.example.com/api/auth/callback/google`. You do not need a separate authentication process or domain.

## Rate limiting

| Surface                          | Limit                      |
| -------------------------------- | -------------------------- |
| Authentication (`/api/auth/*`)   | 500 requests per 5 minutes |
| Domain API                       | 300 requests per 5 minutes |
| Application export               | 4 per 15 minutes           |
| Auth export (`/api/auth/export`) | 2 per 15 minutes           |
| MCP (`/mcp`)                     | 120 requests/minute/IP     |
| API keys                         | 250 requests per 5 minutes |

Auth HTTP limits use `AUTH_REDIS_URL` when it is set. Otherwise they use cache `REDIS_URL`. Domain limits use `REDIS_URL`. Auth export has its own strict limit.

MCP uses cache Redis when it is configured and otherwise an in-memory limiter. Delegated REST calls use a per-user domain limit. Add browser MCP client origins to `TRUSTED_ORIGINS`. The MCP service allows clients without an `Origin` header.

## Next steps

- [Updating](/self-hosting/updating)
- [Troubleshooting](/self-hosting/troubleshooting)
