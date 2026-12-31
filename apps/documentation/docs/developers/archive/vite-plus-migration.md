---
title: Vite+ migration
description: Toolchain migration decisions and compatibility review.
---

This page records the Vite+ migration and its compatibility review. Values for test counts, coverage, worker settings, and findings describe the state at migration time.

## Scope

The repository uses Vite+ 1.3.0 (Vite, Vitest 5.0.5, Oxlint, and Oxfmt), pnpm workspaces, and the existing Turbo dependency graph. Next.js and Fumapress keep their framework build commands. Libraries retain CommonJS JavaScript, declarations, subpath exports, and `tsc` builds. The migration did not add tsdown or `vp pack` configuration or compatibility defaults.

Vitest was upgraded from 3 to 4.1.12 before the Vite+ migrator ran. Explicit Node and Intl types, constructor-safe mock factories, and a targeted TypeScript decorator transform preserve existing behavior. Oxc does not lower standard decorators. The migration set the web app to fork workers because VM workers exhausted Windows file handles while loading MUI icons. The current web app test configuration uses six fork workers and a separate execution group. Each Turbo runner gets its own filesystem transform cache.

## Migration report review

At migration time, all 37 review findings were inspected:

- Fifteen text-content findings in six web app test files use happy-dom and Testing Library jest-dom. They do not use browser-mode assertions. Their matchers remain unchanged.
- The eight merged-config findings and seven nested-project findings use the shared `vite.shared.ts` config. It deliberately contains no project list. Only root `vite.config.ts` lists workspace configs. This prevents recursive inheritance and duplicated setup files.
- The two global-API findings belong to backend Vitest tests with `globals: true`. Their constructor mock factories return the same service objects and retain existing owner-scope assertions.
- The two class-mock findings return object mocks. They do not depend on prototype methods or `instanceof`. Constructor-safe function implementations are retained.
- The three coverage-pattern findings keep the configured source inclusion and exclusions. V5 measured 63 backend files. This includes eight `src/lib/**` files that v4 excluded accidentally through absolute-path `contains` matching of `lib/**`. This broadens coverage instead of dropping files. All four 80% thresholds remain enforced.

No browser-mode or benchmark suites are configured. The documentation Mermaid tests use the Node.js test runner, not Vitest. They are not part of the root Vitest projects.

## Lint and build compatibility

The migrated rules keep the existing policy. They do not add correctness or type-aware rules. Import ordering and the Next.js relative-location rule use their existing JavaScript plugins. TypeScript-aware unused-variable checks avoid false positives for function signatures and enum members. The strict-mode redundant `no-dupe-args` and `no-octal` rules need no replacement.

Workspace `tsc` checks remain mandatory. The bundled TS7 checker removes Node10 resolution. A direct switch of the backend to Node16 resolution produces split Drizzle ESM and CommonJS types. The backend maps only `vite-plus/test` to the same pinned upstream Vitest declarations, so application output is unchanged. A broader module-resolution migration is deferred. It is not hidden by weaker assertions or build checks.

Vite+ hooks replace Husky and direct lint-staged integration. pnpm 11.28.6 is pinned in `package.json`. Staged source files run formatting and lint fixes. Staged JSON, CSS, and Markdown files run formatting only. The project hook runs `vp staged`, then the Turbo typecheck, and keeps the CI bypass. Run `vp hooks status` to confirm the dispatcher under `.vite-hooks/_`. Vite and Vitest overrides align transitive toolchain consumers. React and React DOM overrides and root peer providers prevent Testing Library from loading a different React copy. The Waku override remains necessary for Fumapress.

## Validation

### Compatibility cleanup

- `vite.config.ts`: removed the generated `clearMocks: false` override. It duplicated `baseConfig.test.clearMocks`, and workspace configs do not inherit the root. The first isolated trial overlapped a Turbo dependency rebuild and lost one emitted logger file. That run was inconclusive. The subsequent full run with both accepted removals passed the original test set.
- `vite.shared.ts` (formerly `vitest.config.ts`): removed the added `clearMocks: false` setting and its generated comment. The effective value is now Vitest 5's `true` in all projects. `vp test run --maxWorkers=2` passed 1,214 tests with the same 16 skips. `vp -C services/backend test run --coverage --maxWorkers=2` passed 653 tests with the same 15 skips and unchanged coverage. No application or test edits were needed for removal.

No generated v4 compatibility settings remain. There were no inline-project, browser-locator, Temporal, or glob-threshold compatibility additions. There were no tsdown compatibility candidates. Existing test setup and coverage thresholds are unchanged.

At migration time, the suite contained 1,230 tests: 1,214 passed and 16 were skipped (15 database integration cases and one web app case). Backend coverage was 91.58% statements, 83.83% branches, 92.90% functions, and 92.25% lines. The two documentation Mermaid tests also passed. Package export targets, declarations, and representative CommonJS imports were checked against emitted files.

Existing web app tests still print download-navigation `URL` errors and a refused localhost backend request. These errors were also present in the Vitest 4 baseline and do not fail the suite. Live PostgreSQL integration and Docker/browser smoke tests require a separate environment. No snapshots or assertions were relaxed.

## Related pages

- [Getting started](/developers/getting-started)
- [Documentation style](/developers/documentation)
