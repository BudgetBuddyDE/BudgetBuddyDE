# BudgetBuddyDE MCP

This stateless Streamable HTTP service calls the backend using `@budgetbuddyde/api`. It needs neither a database connection nor the backend's auth secret.

1. Copy `.env.example` to `.env`. Set the same random `MCP_SERVICE_SECRET` and `MCP_PUBLIC_URL` here and on the [backend](../backend/README.md). Use a separate value from `AUTH_SECRET`. Apply the backend database migrations first.
2. Run `pnpm run dev-services` at the repository root to start both services, or `pnpm exec turbo run dev --filter=@budgetbuddyde/mcp` to run MCP only.
3. Check `http://localhost:8070/health` and `http://localhost:8070/.well-known/oauth-protected-resource/mcp`. Connect clients to `http://localhost:8070/mcp`. Use OAuth with PKCE or an existing API key via `x-api-key` or Bearer.

See [OAuth client setup](../../apps/documentation/docs/developers/api-and-mcp.md) and [deployment configuration](../../apps/documentation/docs/self-hosting/configuration.md). Build the Dockerfile with the repository root as the build context.

For Railway, verify the **active deployment** starts `node --optimize-for-size services/mcp/build/src/server.js` directly. A skipped deployment can leave an older pnpm/Turbo process tree running. Compare idle memory before and after an authenticated `tools/list` request: the first authorized request loads the MCP SDK and tool schemas, which stay cached for subsequent requests.
