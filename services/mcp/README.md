# `@budgetbuddyde/mcp`

The MCP service is a stateless Streamable HTTP service. It calls the backend through `@budgetbuddyde/api`. It needs no database connection and no backend auth secret.

## Quick start

1. Copy `.env.example` to `.env`. Set the same random `MCP_SERVICE_SECRET` and `MCP_PUBLIC_URL` here and in the [backend](../backend/README.md). Use a separate secret value from `AUTH_SECRET`. Apply the backend database migrations first.
2. Start both services with `pnpm run dev-services` at the repository root. To start only MCP, run `pnpm exec turbo run dev --filter=@budgetbuddyde/mcp`.
3. Check `http://localhost:8070/health` and `http://localhost:8070/.well-known/oauth-protected-resource/mcp`. Connect clients to `http://localhost:8070/mcp`.
4. Authenticate with OAuth and PKCE, or with an API key in `x-api-key` or a Bearer header.

Build the Dockerfile with the repository root as the build context.

## Documentation

- [API keys and MCP](https://docs.budget-buddy.de/users/api-keys)
- [API and MCP](https://docs.budget-buddy.de/developers/api-and-mcp)
- [Configuration](https://docs.budget-buddy.de/self-hosting/configuration)

## Railway deployment

For Railway, verify that the **active deployment** starts `node --optimize-for-size services/mcp/build/src/server.js` directly. A skipped deployment can leave an older pnpm or Turbo process tree running.

Compare idle memory before and after an authenticated `tools/list` request. The first authorized request loads the MCP SDK and tool schemas. Later requests use the cache.
