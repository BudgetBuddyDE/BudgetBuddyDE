---
title: Installation
description: Run BudgetBuddy locally or on your own server.
icon: Rocket
---

## Prerequisites

- **Node.js 24.21.0** and **pnpm as pinned by `packageManager`**
- **Docker** (recommended, for PostgreSQL, Redis, and the Drizzle Gateway) - or your own PostgreSQL 16 and Redis 7 installations
- An **S3-compatible object storage** if you want attachments
- A **Resend API key** for transactional emails (the backend requires one)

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

This starts PostgreSQL (port 5432), Redis (port 6379, password `mycachepassword`), and the Drizzle Gateway (port 4983). The credentials in `docker-compose.yml` are development defaults; change them before exposing anything.

## 3. Create environment files

Copy the example files and adjust the values:

```bash
cp packages/db/.env.example packages/db/.env
cp services/backend/.env.example services/backend/.env
cp apps/webapp/.env.example apps/webapp/.env
```

The examples already match the defaults from `docker-compose.yml`. For a local setup, make sure these values line up:

- `DATABASE_URL` points to `localhost:5432` with the compose credentials.
- Configure `AUTH_SECRET` and `RESEND_API_KEY` in the backend.
- `NEXT_PUBLIC_BACKEND_SERVICE_HOST` points to `http://localhost:9000`; the same URL serves `/api/auth/*`.
- For Redis-backed sessions, set `AUTH_REDIS_URL` independently of cache `REDIS_URL`. Use auth DB `0` and cache DB `1`.

Every variable is documented in [Configuration](/self-hosting/configuration).

## 4. Prepare the database

```bash
pnpm run build-packages
pnpm --filter @budgetbuddyde/db run db:migrate
```

The migration scripts read `DATABASE_URL` from `packages/db/.env`.

## 5. Run BudgetBuddy

For development:

```bash
pnpm run dev
```

Turbo starts the web app and backend, alongside the standalone MCP service. Configure [MCP credentials](/self-hosting/configuration#mcp-endpoint) before starting Turbo. The web app is available at [http://localhost:3000](http://localhost:3000).

For production, build everything first and then start the services. See [Production](/self-hosting/production).

## 6. Verify

Check the health endpoints:

| Service | Endpoint                           |
| ------- | ---------------------------------- |
| Web app | `http://localhost:3000/api/health` |
| Backend | `http://localhost:9000/health`     |

The backend health response also reports database and Redis connectivity. Then open the web app, sign up, and follow [Getting started](/users/getting-started).

## Next steps

- [Configuration](/self-hosting/configuration) - every environment variable
- [Production](/self-hosting/production) - go live
- [Troubleshooting](/self-hosting/troubleshooting) - if something does not work
