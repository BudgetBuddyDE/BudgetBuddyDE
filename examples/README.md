# Examples

This directory contains small runnable examples for using BudgetBuddyDE packages in your own integrations.

## API key client

`api-key-client` is a minimal Node.js TypeScript project. It uses `@budgetbuddyde/api` with a user API key, reads recent transactions and recurring payments, and prints a summary.

### Run

Copy `.env.example` to `.env` and set the values, or export them in your shell:

```bash
export BUDGETBUDDY_API_KEY="bb-your-api-key"
export BUDGETBUDDY_BACKEND_URL="https://backend.budget-buddy.de"

pnpm --filter @budgetbuddyde/example-api-key-client run build
pnpm --filter @budgetbuddyde/example-api-key-client run start
```

### Environment variables

| Variable                   | Required | Description                                                              |
| -------------------------- | -------- | ------------------------------------------------------------------------ |
| `BUDGETBUDDY_API_KEY`      | Yes      | User API key created in the BudgetBuddyDE settings.                      |
| `BUDGETBUDDY_BACKEND_URL`  | Yes      | Base URL of the BudgetBuddyDE backend. There is no default value.        |
| `BUDGETBUDDY_RESULT_LIMIT` | No       | Number of transactions and recurring payments to fetch. Defaults to `5`. |

### What it demonstrates

- Passing the API key in the `x-api-key` header.
- Calling `api.backend.transaction.getAll()` and `api.backend.recurringPayment.getAll()`.
- Handling the `[data, error]` result tuples of the API package.

The example is part of the pnpm workspace and Turborepo setup. CI covers its formatting, linting, type checking, tests, and build.

## Documentation

- [API keys and MCP](https://docs.budget-buddy.de/users/api-keys)
- [API and MCP](https://docs.budget-buddy.de/developers/api-and-mcp)
