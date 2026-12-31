---
title: Overview
description: Components, ports, and storage of a BudgetBuddy instance.
icon: Server
---

A BudgetBuddy instance consists of a web app, a backend with integrated authentication, and a standalone MCP service.

## Applications

| Service | Default port | Purpose                                                                                             |
| ------- | ------------ | --------------------------------------------------------------------------------------------------- |
| Web app | 3000         | Next.js frontend.                                                                                   |
| MCP     | 8070         | Streamable HTTP endpoint and protected resource discovery.                                          |
| Backend | 9000         | Better Auth at `/api/auth/*`, domain API, imports and exports, attachments, and recurring payments. |

## Infrastructure

| Component                    | Default port | Purpose                                                                   |
| ---------------------------- | ------------ | ------------------------------------------------------------------------- |
| PostgreSQL 16                | 5432         | Auth and domain schemas in one database.                                  |
| Redis 7                      | 6379         | Optional session storage, response cache, and rate limiting.              |
| S3-compatible object storage | N/A          | Attachment files. Required for attachment uploads.                        |
| Drizzle Gateway              | 4983         | Optional remote Drizzle Studio. Included in the development Compose file. |

## Request flow

```text
Browser → Web app (3000) → Backend (9000)
                          ├─ /api/auth/*: Better Auth
                          ├─ /api/*: domain API
                          ├─ PostgreSQL: auth and domain data
                          ├─ Redis: sessions, cache, rate limits
                          └─ S3-compatible attachment storage

LLM client → MCP (8070) /mcp → API SDK → Backend (9000)
```

The web app uses one public backend URL for authentication and domain requests. The backend validates cookies and API keys with its local Better Auth instance. The MCP service exchanges user credentials at the backend and sends scoped SDK requests.

## Redis

Auth and cache connections are independent.

- `AUTH_REDIS_URL` and `AUTH_REDIS_DB` (default `0`) store auth sessions and support auth HTTP rate limiting. Without auth Redis, sessions use PostgreSQL.
- `REDIS_URL` and `REDIS_DB` (default `1`) enable backend response caching and domain rate limiting. They do not enable auth Redis.
- Auth HTTP rate limits use auth Redis when available. Otherwise they use cache Redis.
- The MCP service has its own rate limiter. It uses the MCP `REDIS_URL` and `REDIS_DB`, or memory when Redis is not configured.

Both Redis URLs can point to the same server with separate database indices.

## Hosted and self-hosted instances

When you self-host, you choose domains, email delivery, object storage, and registration policy.

**Important:** Existing installations MUST follow the [authentication cutover instructions](/self-hosting/updating#integrated-authentication-cutover) and the [MCP cutover instructions](/self-hosting/updating#standalone-mcp-cutover).

## Next steps

- [Installation](/self-hosting/installation)
- [Configuration](/self-hosting/configuration)
