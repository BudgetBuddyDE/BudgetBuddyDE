# `@budgetbuddyde/api`

![CI](https://ci.tklein.it/api/v1/teams/budgetbuddyde/pipelines/api/jobs/build-api/badge)
![NPM Version](https://img.shields.io/npm/v/%40budgetbuddyde%2Fapi)
![NPM License](https://img.shields.io/npm/l/%40budgetbuddyde%2Fapi)
![NPM Last Update](https://img.shields.io/npm/last-update/%40budgetbuddyde%2Fapi)

A type-safe, Zod-validated API client for BudgetBuddyDE backend services. It provides one interface for all backend endpoints, runtime validation, and TypeScript types.

## Install

```bash
pnpm add @budgetbuddyde/api zod
```

`zod` is a peer dependency.

## Usage

```typescript
import {Api} from '@budgetbuddyde/api';

const api = new Api('https://backend.example.com');

const [transactions, error] = await api.backend.transaction.getAll();

if (error) {
  console.error('Error loading transactions:', error);
  return;
}

console.log('Transactions:', transactions);
```

All API calls return a `TResult` tuple: `[data, null]` on success and `[null, error]` on failure. The client does not throw for expected request failures.

Entity services provide standard CRUD methods:

- `getAll(query?, config?)`
- `getById(id, config?)`
- `create(payload, config?)`
- `updateById(id, payload, config?)`
- `deleteById(id, config?)`

Domain services are available at `api.backend.category`, `api.backend.paymentMethod`, `api.backend.transaction`, `api.backend.recurringPayment`, `api.backend.budget`, and `api.backend.insights`.

Request options, such as custom headers and an `AbortSignal`, can be passed as the last argument:

```typescript
const [data, error] = await api.backend.transaction.getAll(undefined, {
  headers: {'X-Custom-Header': 'value'},
  signal: abortController.signal,
});
```

`new Api(backendHost, logger?)` uses one backend URL for all services, including `api.auth.dataExport`. Better Auth client calls use the same backend origin under `/api/auth/*`.

## Architecture

- `src/api.ts` creates and exposes the service instances.
- `src/services/backend.service.ts` handles query serialization, the browser GET cache, cache invalidation, HTTP and JSON errors, and returns `TResult`.
- `src/services/entity.service.ts` implements generic CRUD and batch calls with Zod response validation.
- `src/services/requestCache.ts` provides the 30-second browser GET cache and request deduplication.
- `src/types/schemas` contains the shared Zod contracts.

## Development

```bash
pnpm run build
pnpm --filter @budgetbuddyde/api test
pnpm run check
```

## Documentation

- [API and MCP](https://docs.budget-buddy.de/developers/api-and-mcp)
- [Architecture](https://docs.budget-buddy.de/developers/architecture)
- [Adding a feature](https://docs.budget-buddy.de/developers/adding-a-feature)
- [API-key example](https://github.com/BudgetBuddyDE/BudgetBuddyDE/tree/main/examples/api-key-client)

## Contributing

Follow the [documentation style](https://docs.budget-buddy.de/developers/documentation) and the [developer setup](https://docs.budget-buddy.de/developers/getting-started).
