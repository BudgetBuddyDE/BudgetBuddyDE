<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/wordmark-logo/budgetbuddyde-wordmark-light.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/wordmark-logo/budgetbuddyde-wordmark-dark.svg" />
    <img src="assets/wordmark-logo/budgetbuddyde-wordmark-light.svg" alt="BudgetBuddyDE" width="520" style="border-radius: 1rem; corner-shape: bevel;" />
  </picture>

  <p align="center">
    <img src="https://img.shields.io/github/license/BudgetBuddyDE/BudgetBuddyDE?label=License" alt="GitHub License" />
    <img src="https://img.shields.io/github/issues/BudgetBuddyDE/BudgetBuddyDE?label=Issues" alt="GitHub Open Issues" />
    <img src="https://img.shields.io/github/issues-pr/BudgetBuddyDE/BudgetBuddyDE?label=Pull%20Requests" alt="GitHub Open Pull Requests" />
    <img src="https://img.shields.io/github/repo-size/BudgetBuddyDE/BudgetBuddyDE?label=Repo%20Size" alt="GitHub Repo Size" />
  </p>

  <p align="center">
    <a href="https://budget-buddy.de">Website</a>
    ·
    <a href="https://app.budget-buddy.de">App</a>
    ·
    <a href="https://docs.budget-buddy.de">Docs</a>
    ·
    <a href="https://github.com/BudgetBuddyDE/BudgetBuddyDE/issues">Issues</a>
  </p>
</p>

# BudgetBuddyDE

BudgetBuddyDE is an open-source personal finance manager. It tracks transactions, recurring payments, budgets, categories, payment methods, attachments, and insights. The application consists of a Next.js web app, an authenticated Express backend, and shared TypeScript packages.

## Quick start

For hosted use, open the [BudgetBuddyDE app](https://app.budget-buddy.de).

To run the full stack locally, you need Node.js 24.21.0, pnpm as pinned in `package.json`, Vite+, and Docker Compose:

```bash
git clone https://github.com/BudgetBuddyDE/BudgetBuddyDE.git
cd BudgetBuddyDE
docker compose up -d
```

From the repository root, copy each `.env.example` template to `.env`. If you already have a local `.env` file, skip its copy command to preserve your settings.

```bash
cp apps/webapp/.env.example apps/webapp/.env
cp services/backend/.env.example services/backend/.env
cp services/mcp/.env.example services/mcp/.env
```

Set the following values in your local `.env` files:

- Set the same random `MCP_SERVICE_SECRET` in the backend and MCP files. Generate it with `openssl rand -hex 32`.
- Set a secure `AUTH_SECRET` and a valid `RESEND_API_KEY` in the backend.
- Set `NEXT_PUBLIC_BACKEND_SERVICE_HOST=http://localhost:9000` in the web app.

The [configuration reference](https://docs.budget-buddy.de/self-hosting/configuration) lists all variables.

Install the workspace dependencies and build the internal packages:

```bash
pnpm install --frozen-lockfile
pnpm run build-packages
```

The [installation guide](https://docs.budget-buddy.de/self-hosting/installation) has the complete setup.

## Repository layout

The repository is a pnpm-workspace monorepo orchestrated by Turborepo.

- `apps/webapp`: Next.js personal-finance web app.
- `apps/documentation`: Fumapress documentation site.
- `apps/website`: static landing page.
- `services/backend`: Express backend, Better Auth, REST API, and OAuth issuer.
- `services/mcp`: standalone MCP service with Streamable HTTP tools on port 8070.
- `packages/api`, `packages/db`, `packages/core`, `packages/logger`, `packages/charts`: shared API, database, runtime, logging, and chart packages.
- `examples/api-key-client`: runnable API-key example.

## Development

Start all development services through Turbo:

```bash
pnpm run dev
```

To start only the backend and MCP service, run:

```bash
pnpm run dev-services
```

Run checks, tests, and builds from the repository root:

```bash
pnpm run check
pnpm run check:write
pnpm run lint:check
pnpm run typecheck
pnpm test
pnpm run build
pnpm run ci
```

Run a single workspace with pnpm, for example:

```bash
pnpm --filter @budgetbuddyde/api test
```

See the [developer setup](https://docs.budget-buddy.de/developers/getting-started) for test conventions and workspace details.

## Deployment

<p align="center">
  <strong>One-click deploy on Railway:</strong><br/>
  <a href="https://railway.com/deploy/WjE5vD?referralCode=SD-6Xm&utm_medium=integration&utm_source=template&utm_campaign=generic">
    <img src="https://railway.com/button.svg" alt="Deploy on Railway" />
  </a>
</p>

For self-hosting, configure the backend, PostgreSQL, Redis, and object storage with the [production guide](https://docs.budget-buddy.de/self-hosting/production). The [updating guide](https://docs.budget-buddy.de/self-hosting/updating) covers database migrations, backups, and coordinated cutovers.

**Note:** The one-click Railway template can omit optional integrations, such as attachment object storage.

## Resources

- [Website](https://budget-buddy.de)
- [Hosted app](https://app.budget-buddy.de)
- [Documentation](https://docs.budget-buddy.de)
- [Developer setup](https://docs.budget-buddy.de/developers/getting-started)
- [Architecture](https://docs.budget-buddy.de/developers/architecture)
- [API and MCP](https://docs.budget-buddy.de/developers/api-and-mcp)
- [Self-hosting](https://docs.budget-buddy.de/self-hosting/overview)
- [Issues and feature requests](https://github.com/BudgetBuddyDE/BudgetBuddyDE/issues)

## Credits

Built with open-source projects:

- [Vite+](https://viteplus.dev/) and [Vite](https://vite.dev/): development toolchain and build tooling.
- [Turborepo](https://turbo.build/repo): monorepo task orchestration.
- [Concourse CI](https://concourse-ci.org/): continuous integration pipelines.
- [Next.js](https://nextjs.org/): web application framework.
- [Material UI](https://mui.com/): React UI components and data grid.
- [Express.js](https://expressjs.com/): backend HTTP framework.
