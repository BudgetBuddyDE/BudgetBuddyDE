---
title: Installation
description: Run BudgetBuddy locally or on your own server.
icon: Rocket
---

This guide installs a local BudgetBuddy instance. For a production deployment, continue with [Production](/self-hosting/production).

## Prerequisites

- **Node.js 24.21.0** and **pnpm** as pinned by `packageManager`.
- **Docker** for PostgreSQL 16, Redis 7, and the Drizzle Gateway. You can use your own PostgreSQL 16 and Redis 7 installations instead.
- An **S3-compatible object storage** service if you want attachments.
- A **Resend API key** for transactional emails. The backend requires it.

## 1. Clone and install

```bash
git clone https://github.com/BudgetBuddyDE/BudgetBuddyDE.git
cd BudgetBuddyDE
pnpm install --frozen-lockfile
```

## 2. Start the infrastructure

```bash
docker compose up -d
```

This command starts PostgreSQL (port 5432), Redis (port 6379, password `mycachepassword`), and the Drizzle Gateway (port 4983).

**Warning:** The credentials in `docker-compose.yml` are development defaults. Change them before you expose the services.

## 3. Create environment files

Copy the example files and adjust the values:

```bash
cp packages/db/.env.example packages/db/.env
cp services/backend/.env.example services/backend/.env
cp services/mcp/.env.example services/mcp/.env
cp apps/webapp/.env.example apps/webapp/.env
```

The example values match the defaults in `docker-compose.yml`. For a local setup, check these values:

- `DATABASE_URL` points to `localhost:5432` with the Compose credentials.
- `AUTH_SECRET` and `RESEND_API_KEY` are set in the backend.
- `NEXT_PUBLIC_BACKEND_SERVICE_HOST` points to `http://localhost:9000`. The same URL serves `/api/auth/*`.
- `MCP_SERVICE_SECRET` has the same random value in the backend and the MCP service. Use a separate value from `AUTH_SECRET`.
- `MCP_PUBLIC_URL` is `http://localhost:8070/mcp` on both services.
- For Redis-backed sessions, set `AUTH_REDIS_URL` independently of cache `REDIS_URL`. Use auth database `0` and cache database `1`.

The [configuration reference](/self-hosting/configuration) documents every variable.

## 4. Prepare the database

```bash
pnpm run build-packages
pnpm --filter @budgetbuddyde/db run db:migrate
```

The migration scripts read `DATABASE_URL` from `packages/db/.env`.

## 5. Run BudgetBuddy

For development, start all services:

```bash
pnpm run dev
```

Turbo starts the web app, the backend, and the MCP service. Open the web app at [http://localhost:3000](http://localhost:3000).

For production, build all workspaces first, then start the services. See [Production](/self-hosting/production).

## 6. Verify

Check the health endpoints:

| Service | Endpoint                           |
| ------- | ---------------------------------- |
| Web app | `http://localhost:3000/api/health` |
| Backend | `http://localhost:9000/health`     |
| MCP     | `http://localhost:8070/health`     |

The backend health response also reports database and Redis connectivity. Then open the web app, sign up, and follow [Getting started](/users/getting-started).

## Next steps

- [Configuration](/self-hosting/configuration): every environment variable.
- [Production](/self-hosting/production): go live.
- [Troubleshooting](/self-hosting/troubleshooting): solve common problems.
