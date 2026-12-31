---
title: Authentication
description: Better Auth setup, sessions, cookies, and API keys.
icon: KeySquare
---

Authentication runs in the backend. Better Auth is mounted under `/api/auth/*`. `services/backend/src/auth.ts` holds the configuration, and `src/config.ts` supplies environment values. The web app sends authentication and domain requests to the same public backend URL.

## Sign-in and account flows

- **Email and password** - enabled. Sign-up signs in automatically. The backend sends a verification email link on sign-up and sign-in. `requireEmailVerification` is off, so unverified users can use the app.
- **Social sign-in** - GitHub and Google. Better Auth enables a provider when both its client ID and secret are set.
- **Password reset** - sent with Resend. A password reset revokes all sessions.
- **Email change** - enabled with mandatory verification. The confirmation link goes to the current email address. The change applies only after the user opens the link.
- **Account deletion** - enabled. The backend sends a final confirmation email before deletion.

Account linking is enabled for `email-password`, GitHub, and Google. Unlinking the last credential is not allowed. Account linking does not allow different emails.

## Sessions

- Better Auth uses `AUTH_REDIS_URL` as `secondaryStorage` when it is set. `AUTH_REDIS_DB` defaults to `0`. Without auth Redis, session data uses PostgreSQL. `storeSessionInDatabase` remains enabled.
- The auth Redis connection is separate from the backend cache Redis. Cache Redis uses `REDIS_URL` and `REDIS_DB` (default `1`).
- A cookie cache with a 30-minute max age reduces session lookups.
- The cookie prefix is `budget-buddy`.

## Cookies

- Cookies use `SameSite=None` and `Secure`. `useSecureCookies` is enabled in production.
- Cross-subdomain cookies are enabled. The domain is `.budget-buddy.de` in production and `localhost` in development.
- **Important:** The code hardcodes the production cookie domain. Self-hosters MUST change it in `services/backend/src/auth.ts` for their own domain.

## API keys

The Better Auth API-key plugin (`@better-auth/api-key`) is configured as follows:

- Prefix `bb-` and required key names.
- Session usage is enabled (`enableSessionForAPIKeys`). Keys can be sent to the backend as `x-api-key`. The MCP service accepts `x-api-key` or `Authorization: Bearer <API key>`. The MCP service exchanges a key at the backend on every request. `x-api-key` takes precedence. Cookies alone are rejected. Missing, invalid, expired, or disabled keys return `401`. Unexpected authentication errors return a generic `503`.
- The rate limit is 250 requests per key in a 5-minute window. This is half of the authentication request limit.
- Permissions use an empty default set with a TODO for scoped permissions. Keys act with full account access.

Create and revoke keys in the web app under **Settings → API & MCP**. Auth data exports include key metadata but never secret values.

### API-key request counting

The API-key `requestCount` is a rate-limit counter. It is not a lifetime usage total. The current configuration allows 250 authenticated requests per key in a 5-minute window. Each accepted request increments the counter and updates `lastRequest`. If more than 5 minutes pass since the last accepted request, the next accepted request starts the counter at 1. Rejected requests do not increment the counter. Invalid, disabled, and expired keys are rejected before this counter check. When per-key rate limiting is disabled, requests do not increment `requestCount`.

The separate `remaining` value is a quota. It can be consumed and refilled. It is not the same as `requestCount`. A UI value based on `requestCount` shows usage in the current rate-limit window. It does not show total usage since key creation. The production-wide IP rate limit and the MCP per-IP rate limit are separate limits.

## Request validation

The backend calls the local `auth.api.getSession` with incoming cookies or API keys. It records the result in the request context. There is no HTTP round trip and no separate auth service.

- `req.context.user` and `req.context.session` contain the authenticated principal for authorized routes.
- Backend handlers MUST check `req.context.user` and return a 401 `ApiResponse` when it is missing.
- `setRequestContext` returns 401 when no session exists. It returns 503 when the session lookup fails.

CORS allows `Content-Type`, `Authorization`, `X-User-Id`, `X-Api-Key`, `MCP-Protocol-Version`, `Mcp-Session-Id`, and `Last-Event-ID` headers with credentials.

## Auth data export

`GET /api/auth/export?format=json|csv` returns a ZIP archive. The archive contains user, session, account, and API-key metadata. Secret API-key values and account tokens are excluded.

The server mounts the export route before the Better Auth catch-all. The route requires authentication and never uses response caching. `/api/me` keeps the standard domain `ApiResponse` contract.

## Development extras

- The Better Auth OpenAPI plugin is enabled in development only.
- `DISABLE_CSRF_CHECK` and `DISABLE_SIGNUP` environment flags map to the matching Better Auth options.

## Related pages

- [API and MCP](/developers/api-and-mcp)
- [Database](/developers/database)
- [User preferences](/developers/user-preferences)
- [Configuration](/self-hosting/configuration)
