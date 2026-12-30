---
title: API keys and MCP
description: Connect scripts and AI assistants to your BudgetBuddyDE data.
icon: KeyRound
---

API keys give external clients access to your account without sharing your password. Manage API keys and MCP connections under **Settings** → **API & MCP**. Use API keys with the REST API and with the MCP service, for example to connect an AI assistant.

## Create an API key

1. Open **Settings** and select the **API & MCP** tab.
2. In **API keys**, select **Create API key**.
3. Enter a **Name**. The name is required and helps you recognize the key.
4. Optional: select **Expires at**. Leave the field empty for no expiration. The expiration date must be in the future.
5. Select **Save**.
6. In **Copy your API key now**, copy the key and store it in a safe place. This is the only time the full key is shown. Keys start with `bb-`.
7. Select **I have copied and securely stored this API key.**, then select **I understand, close**.

The **API keys** table shows **Active keys**, **Disabled / expired**, and **Last created**. Use the table to check **Name**, **Key**, **Status**, and **Created**. Expand a row to see **Expires**, **Last request**, usage, and **Rate limit**.

To revoke a key, select **Delete API key** and confirm. Applications that use the key lose access immediately. This action cannot be undone.

## Security

- Treat an API key like a password. Store it in a secret manager or an environment variable. Never put a key in source code.
- API keys currently act with full access to your account. Fine-grained per-key permissions are not available yet.
- Each API key is rate limited to 250 requests per 5 minutes. In production, the instance rate limits and MCP limits also apply.
- Delete keys that you no longer need immediately. Delete a key immediately if it may have been exposed.

## Use with the REST API

Send the key in the `x-api-key` header. For example, run this request against the hosted service:

```bash
curl -H "x-api-key: bb-your-api-key" \
  "https://prod.backend.budget-buddy.de/api/transaction?from=0&to=5"
```

Replace the URL with your backend URL. For a local instance, use `http://localhost:9000`. Replace the example key with your API key.

A runnable example is included in the repository: [`examples/api-key-client`](https://github.com/BudgetBuddyDE/BudgetBuddyDE/tree/main/examples/api-key-client). It reads `BUDGETBUDDY_API_KEY` and `BUDGETBUDDY_BACKEND_URL` from a `.env` file and prints recent transactions and recurring payments.

## Use with MCP

Connect to `https://prod.mcp.budget-buddy.de/mcp` for the hosted service or your instance's MCP URL. For a local instance, use `http://localhost:8070/mcp`.

A valid API key or OAuth token is required for every request, including initialization. Browser cookies alone do not grant access. All 28 tools cover categories, payment methods, transactions, recurring payments, budgets, and attachments.

### OAuth connections

For OAuth, sign in and review the client, the **Redirect URI**, and **Permissions**. Approve only the access you need. Select **Allow** to approve or **Deny** to reject the request.

Manage active grants in **MCP connections** under **Settings** → **API & MCP**. Expand a connection and select **Revoke** to block further calls and refreshes immediately. Previously issued download links for files remain valid until they expire.

### API key authentication

For API-key clients, use either header:

- `x-api-key: bb-your-api-key`
- `Authorization: Bearer bb-your-api-key`

If both headers are present, `x-api-key` takes precedence. API keys grant all tools.

Example configuration for an MCP client that supports command-based servers. Replace the placeholder key before use:

```json
{
  "mcpServers": {
    "budgetbuddy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://prod.mcp.budget-buddy.de/mcp", "--header", "x-api-key:bb-your-api-key"]
    }
  }
}
```

**Warning:** Do not commit a real API key to a shared configuration file.

### Limits and origins

In production, the MCP service limits requests to 120 per minute and IP address. This limit is independent of the API-key rate limit. Browser clients must use an origin that the operator configured in the MCP service's `TRUSTED_ORIGINS`. Clients without an `Origin` header are allowed.

## Related pages

- [Account](/users/account)
- [Self-hosting: configuration](/self-hosting/configuration)
- [API and MCP](/developers/api-and-mcp)
