---
title: API keys and MCP
description: Connect scripts and AI assistants to your BudgetBuddy data.
icon: KeyRound
---

API keys give external clients access to your account without sharing your password. They are managed under **Settings → API keys** and can be used with the REST API and with the standalone MCP endpoint, for example to connect an AI assistant.

## Create an API key

1. Open **Settings → API keys** and create a new key.
2. Give it a name; names are required and help you recognize what the key is used for.
3. Copy the key immediately: it is shown only once. Keys start with the prefix `bb-`.

## Security

- Treat an API key like a password. Store it in a secret manager or environment variable, never in source code.
- Keys currently act with full access to your account; fine-grained per-key permissions are not available yet.
- API keys are rate limited by the server and additionally subject to the instance's general rate limits in production.
- Delete keys you no longer need immediately.

## Use with the REST API

Send the key in the `x-api-key` header:

```bash
curl -H "x-api-key: bb-your-api-key" \
  "https://mcp.example.com/api/transaction?from=0&to=5"
```

A runnable example is included in the repository: [`examples/api-key-client`](https://github.com/BudgetBuddyDE/BudgetBuddyDE/tree/main/examples/api-key-client). It reads `BUDGETBUDDY_API_KEY` and `BUDGETBUDDY_BACKEND_URL` from a `.env` file and prints recent transactions and recurring payments.

## Use with MCP

Connect to `https://mcp.budget-buddy.de/mcp` or your instance’s MCP URL (locally `http://localhost:8070/mcp`). For OAuth, sign in, check the client and callback address and approve only the requested access you need. Remove a grant under **Settings → MCP connections** to immediately block further calls and refreshes. Previously issued download links expire normally.

For API-key clients use either header. Keys grant all tools.

- `x-api-key: bb-your-api-key`, or
- `Authorization: Bearer bb-your-api-key`

Example configuration for an MCP client that supports command-based servers:

```json
{
  "mcpServers": {
    "budgetbuddy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://mcp.example.com/mcp", "--header", "x-api-key:${BUDGETBUDDY_API_KEY}"],
      "env": {
        "BUDGETBUDDY_API_KEY": "bb-your-api-key"
      }
    }
  }
}
```

All 28 tools cover categories, payment methods, transactions, recurring payments, budgets, and attachments. A valid key or OAuth token is required for every request, including initialization; browser cookies alone do not work. If both headers are present, `x-api-key` takes precedence. In production MCP limits requests independently to 120 per minute and IP, in addition to API-key limits. Browser client origins must be included in the MCP server's `TRUSTED_ORIGINS`; clients without an Origin header are allowed.

## Related pages

- [Account](/users/account)
- [Self-hosting: configuration](/self-hosting/configuration)
- [Developers: API and MCP](/developers/api-and-mcp)
