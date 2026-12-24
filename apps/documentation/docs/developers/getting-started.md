---
title: Getting started
description: Set up the monorepo and run the development workflow.
icon: Terminal
---

## Prerequisites

- **Node.js 24.21.0** and **pnpm 11.28.6** (pinned in `packageManager`).
- **Docker** for PostgreSQL 16, Redis 7, and the Drizzle Gateway.
- Workspace `.env` files copied from the matching `.env.example` files. See [Installation](/self-hosting/installation#3-create-environment-files).

## Setup

Run these commands from the repository root:

1. Clone the repository and install dependencies:

   ```bash
   git clone https://github.com/BudgetBuddyDE/BudgetBuddyDE.git
   cd BudgetBuddyDE
   pnpm install --frozen-lockfile
   ```

2. Start the local infrastructure:

   ```bash
   docker compose up -d
   ```

3. Create the environment files:

   ```bash
   cp packages/db/.env.example packages/db/.env
   cp services/backend/.env.example services/backend/.env
   cp services/mcp/.env.example services/mcp/.env
   cp apps/webapp/.env.example apps/webapp/.env
   ```

   Set the required values as described in [Installation](/self-hosting/installation#3-create-environment-files). Set the same `MCP_SERVICE_SECRET` in the backend and MCP service files.

4. Build the packages and apply the database migrations:

   ```bash
   pnpm run build-packages
   pnpm --filter @budgetbuddyde/db run db:migrate
   ```

5. Start the development services:

   ```bash
   pnpm run dev
   ```

The web app runs at `http://localhost:3000`. The backend runs at `http://localhost:9000`. The MCP service runs at `http://localhost:8070`. For complete installation steps and health checks, see [Installation](/self-hosting/installation).

`pnpm run dev` runs every development task through Turbo. Use `pnpm run dev-services` if you need only the backend and MCP service.

## Root commands

| Command                   | Purpose                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm run dev`            | Start all development tasks through Turbo.                                             |
| `pnpm run dev-services`   | Start development tasks for `services/*` only.                                         |
| `pnpm run build`          | Build all workspaces in dependency order.                                              |
| `pnpm run build-packages` | Build `packages/*`. Run this after package source changes and before dependent builds. |
| `pnpm test`               | Run all tests through Turbo.                                                           |
| `pnpm run typecheck`      | Type-check all workspaces.                                                             |
| `pnpm run check`          | Run read-only format and lint checks where defined.                                    |
| `pnpm run check:write`    | Apply formatting and lint fixes.                                                       |
| `pnpm run format:check`   | Check formatting through Turbo.                                                        |
| `pnpm run lint:check`     | Run lint checks through Turbo.                                                         |
| `pnpm run ci`             | Run format check, lint, typecheck, tests, and build.                                   |

Run one workspace with pnpm:

```bash
pnpm --filter @budgetbuddyde/api test
pnpm exec turbo run test --filter=@budgetbuddyde/api
```

## Vite+ toolchain

Vite+ 1.3.0 and pnpm 11.28.6 are pinned in the repository. A global Vite+ installation is optional.

- `pnpm install --frozen-lockfile` installs dependencies.
- `pnpm exec vp check` runs formatting and lint checks with Oxfmt and Oxlint.
- `pnpm run typecheck` runs the workspace TypeScript checks. The bundled TS7 checker is disabled because the CommonJS packages use Node10 module resolution.
- `pnpm exec vp test` uses the workspace test configurations. The web app test project runs in a separate execution group with six workers. `pnpm test` keeps Turbo dependency builds, prechecks, and backend coverage enforcement.

Vite+ built-ins do not replace repository scripts:

- `vp dev` starts Vite. `vp run dev` runs the Turbo development script, including Next.js and the backend.
- Use `vp run build` for Next.js, Fumapress, and CommonJS library builds. Libraries keep their `tsc` output layouts and exports. They do not use `vp pack`.
- `vp hooks` manages the Git dispatcher. `vp staged` applies the staged-file rules from root `vite.config.ts` before the Turbo typecheck.
- Generated dispatcher files live under `.vite-hooks/_`. The project hook is `.vite-hooks/pre-commit`.
- Shared formatting and lint rules live in root `vite.config.ts`. Shared test transforms and defaults live in `vite.shared.ts`.

## Test conventions

Vitest runs in every tested workspace. Root defaults live in `vite.shared.ts`:

- `isolate: false`, global APIs, `silent: 'passed-only'`, and a Node environment.
- Exclusions for `build/**` and `node_modules/**`.

Passing tests stay quiet. A failed test replays its console and logger output. Container configs with `test.projects` MUST set `silent` explicitly with the `silentConsole` constant. Do not pass `--silent`.

- Package tests usually sit next to source files under `src`.
- Service tests usually live in `src/__tests__` and load `.env.test` where configured.
- The backend declares two projects. `backend` runs unit tests with shared doubles from `src/__tests__/mocks`, registered in `setup.ts`. `backend-integration` runs with `isolate: true` for the listed suites that reset modules, replace modules, or use real infrastructure.
- Web app utilities use `.spec.ts`. Component tests use `.test.tsx` with Testing Library and `happy-dom`. The setup file is `apps/webapp/src/vitest.setup.ts`. Global mocks for Next.js navigation, image and link, `@/authClient`, `DateRangePicker`, and chart primitives live in `apps/webapp/src/test/mocks`. Configure these doubles in the test. Do not add another `vi.mock` for them.
- A non-isolated worker evaluates each module once. The first `vi.mock` for a module wins. Put suites that call `vi.resetModules`, patch native fetch, or replace a source module in an isolated project.
- Test observable behavior and boundaries: Zod validation, query serialization, `TResult` error tuples, auth context, owner scope, cache behavior, and UI state transitions. Do not test implementation details.
- Backend tests enforce 80% minimum coverage for statements, branches, functions, and lines. Other workspaces keep their current coverage defaults.

## Repository conventions

- Workspaces are `packages/*`, `services/*`, `apps/webapp`, `apps/documentation`, and `examples/*`. Keep one root `pnpm-lock.yaml`.
- Use strict TypeScript. Packages emit to `lib/`, services to `build/`, and the web app uses Next.js no-emit configuration.
- Oxfmt uses 2 spaces, 120 columns, LF, single quotes, semicolons, and trailing commas. Oxlint keeps import ordering through the existing JavaScript plugin. Duplicate and unused imports are errors.
- Use Conventional Commits (`feat:`, `fix:`, `chore:`, `docs:`). Do not commit secrets or generated output.
- See [Workspaces](/developers/workspaces) for the package layout and [Documentation style](/developers/documentation) for documentation rules.

## Next steps

- [Architecture](/developers/architecture)
- [Workspaces](/developers/workspaces)
- [Adding a feature](/developers/adding-a-feature)
- [CI and pipelines](/ci/overview)
