# `@budgetbuddyde/webapp`

The BudgetBuddyDE web app is a Next.js App Router application. It uses React 19, Material UI, and MUI X.

## Quick start

Start the backend services first. Then start the web app from the repository root:

```bash
pnpm run dev
```

The web app is available at [http://localhost:3000](http://localhost:3000).

Set `NEXT_PUBLIC_BACKEND_SERVICE_HOST` in `apps/webapp/.env` before the build. Next.js inlines this value at build time.

## Key areas

- `src/app`: App Router routes, layouts, and route handlers.
- `src/components`: domain UI grouped by area, such as transactions, budgets, and charts.
- `src/lib`: frontend utilities and intent-based navigation.
- `src/i18n`: locale configuration and messages for `en-US` and `de-DE`.

## Tests

Web app tests use Testing Library and `happy-dom`. Configure shared doubles in `apps/webapp/src/test/mocks`.

```bash
pnpm --filter @budgetbuddyde/webapp test
```

## Documentation

- [Getting started](https://docs.budget-buddy.de/users/getting-started)
- [Workspaces](https://docs.budget-buddy.de/developers/workspaces)
- [Adding a feature](https://docs.budget-buddy.de/developers/adding-a-feature)
