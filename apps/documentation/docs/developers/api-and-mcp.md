---
title: API and MCP
description: REST contracts and standalone MCP tools.
icon: Cable
---

The MCP service calls the backend REST API through `@budgetbuddyde/api`. Domain routes validate inputs and enforce ownership. Better Auth handles `/api/auth/*`.

## REST endpoints

| Base path               | Domain                                               |
| ----------------------- | ---------------------------------------------------- |
| `/api/category`         | CRUD, batch create/update, merge, per-category stats |
| `/api/paymentMethod`    | CRUD and batch operations                            |
| `/api/transaction`      | CRUD, batch operations, filters                      |
| `/api/recurringPayment` | CRUD, batch operations, occurrences                  |
| `/api/budget`           | CRUD and `/estimated` (current-month free amount)    |
| `/api/insights`         | Aggregated analytics                                 |
| `/api/attachment`       | Fetch with signed URL, delete                        |
| `/api/application`      | Export and import (`/export`, `/import`)             |
| `/api/auth/*`           | Better Auth registration, sessions, OAuth, API keys  |
| `/api/auth/export`      | Auth metadata ZIP export (`format=json` or `csv`)    |
| `/api/me`               | Current request context                              |
| `/health`               | Health                                               |

Common list query parameters are `from`/`to` for offset/limit pagination and `search` for text search. Responses include `totalCount` where applicable.

## Response format

Domain routes answer with `ApiResponse`; `/api/me` keeps this contract. Better Auth returns its native responses, and auth export returns a ZIP archive:

```json
{
  "status": 200,
  "message": "Fetched user's transactions successfully",
  "data": [],
  "totalCount": 12,
  "from": "db"
}
```

- `status` mirrors the HTTP status code.
- Validation errors return HTTP 400 with message `Validation Error` and the Zod issues in `data`.
- Errors carry a human-readable `message`; clients surface it directly.

## Authentication

- **Session cookie** - browsers send cookies with `credentials: 'include'`; the backend validates them using its local Better Auth instance.
- **API key** - external clients send `x-api-key: bb-...`. The same key works on the separate MCP host.

## Typed client

`packages/api` is the typed boundary:

- `BackendService` handles query serialization, GET caching, cache invalidation after mutations, HTTP/JSON errors, and returns `TResult`.
- `EntityService` validates responses with Zod and implements generic CRUD and batch behavior.
- Per-domain services and Zod schemas live next to the client so the web app and external tools share the same contracts.

`new Api(backendHost, logger?)` uses one backend URL for all services, including `api.auth.dataExport` at `/api/auth/export`. The previous separate auth-host constructor argument has been removed.

See the runnable [`examples/api-key-client`](https://github.com/BudgetBuddyDE/BudgetBuddyDE/tree/main/examples/api-key-client) for API-key usage.

## Standalone MCP

`services/mcp` serves stateless Streamable HTTP at `http://localhost:8070/mcp`. Each request creates its own transport and server. All 28 tools use SDK methods for categories, payment methods, transactions, recurring payments, budgets and attachments.

Discovery starts at `/.well-known/oauth-protected-resource/mcp` on MCP. The issuer is the backend's `/api/auth` with metadata at `/.well-known/oauth-authorization-server/api/auth`. Use authorization code with S256 PKCE, the exact MCP URL as resource and either a public HTTPS client metadata document (CIMD) or a preconfigured client ID. Dynamic registration is disabled.

After the backend has seeded the resource, operators can register a public client in PostgreSQL. Replace the ID, name, resource and exact redirect URI and narrow the scopes before running this example.

```sql
BEGIN;
INSERT INTO budgetbuddy_auth.oauth_client
  (id, client_id, name, redirect_uris, scopes, token_endpoint_auth_method,
   grant_types, response_types, require_pkce, skip_consent, created_at, updated_at)
VALUES
  (gen_random_uuid(), 'example-client', 'Example', ARRAY['https://client.example.org/callback'],
   ARRAY['mcp:tools','mcp:read','offline_access'], 'none',
   ARRAY['authorization_code','refresh_token'], ARRAY['code'], true, false, now(), now());
INSERT INTO budgetbuddy_auth.oauth_client_resource (id, client_id, resource_id)
VALUES (gen_random_uuid(), 'example-client', 'https://mcp.budget-buddy.de/mcp');
COMMIT;
```

- `mcp:tools` allows discovery and is required for every call. Add `mcp:read` for reads and `mcp:write` for mutations.
- Deletes and replacing budget categories also require `mcp:destructive`. Attachments and signed links require both `mcp:read` and `mcp:attachments`.
- `offline_access` permits refresh. Revoking a connection invalidates its grant, delegated requests and refresh tokens. Existing signed links expire on their own.

MCP accepts OAuth bearer tokens or API keys (explicit `x-api-key` takes precedence over Bearer). Cookies alone are rejected. The service authenticates to `POST /api/mcp/exchange` with HTTP Basic and exchanges the credential once per request. A 30-second REST token identifies the owner and scopes. The backend checks the active OAuth grant on exchange and again for REST calls. Delegated reads bypass response caching. Writes retain domain invalidation. See [configuration](/self-hosting/configuration#mcp-endpoint).

Auth exchange, token validation, scope denial and delegation logs share structured fields across both services. `info` shows exchange outcomes and rejections. `debug` adds validation checkpoints, timings and accepted delegation details.

## Next steps

- [Adding a feature](/developers/adding-a-feature)
- [API keys and MCP (user guide)](/users/api-keys)
