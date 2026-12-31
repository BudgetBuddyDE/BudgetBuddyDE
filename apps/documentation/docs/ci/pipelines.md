---
title: Pipelines
description: Concourse jobs, triggers and dependencies in ci/pipeline.yaml.
icon: GitBranch
---

`ci/pipeline.yaml` defines one pipeline. `ci/vars.yaml` supplies the branch, PR target and timer intervals. Reusable tasks come from `repository/ci/tasks/` on `main`.

## Main: `set-self` → `build` → `apply-iac`

1. `set-self` runs serially when `repository` detects a new revision of `main`, including direct pushes and dependency updates. It reads `ci/pipeline.yaml` and `ci/vars.yaml` from that revision and updates the running pipeline with `set_pipeline: self`. It writes nothing to Git. Concourse can skip intermediate revisions when commits arrive close together.
2. `build` requires `passed: [set-self]` for its `repository` version. It runs `build.task.yaml` to install dependencies with the frozen lockfile, type-check `.railway/railway.ts` without a Railway token, and run `pnpm run ci` across the workspace. Cogito reports the commit status to GitHub.
3. `apply-iac` requires `passed: [build]`. Only this job receives the production Railway token. It skips empty plans and blocks destructive changes for manual review. For permitted changes, it applies the saved plan and checks production again. If differences remain, the job fails. Check the latest plan before you retry because Railway may have already applied changes.

The following jobs keep their own triggers and run independently of `set-self`.

## Pull requests

- `pr-checks` processes every detected PR version targeting `pull-request.target-branch`. It runs workspace verification, including a credential-free TypeScript check of `.railway/railway.ts`, then reports status to GitHub. Pull requests do not receive a Railway token or run a live infrastructure plan. PR files never configure the active pipeline.
- `auto-merge-dependabot` checks versions that passed `pr-checks` and enables GitHub auto-merge for eligible Dependabot PRs.

## Dependency updates

`update-dependencies` runs every 168 hours or manually, one build at a time. `update-deps.task.yaml` updates dependencies, runs the audit and verifies the workspace before pushing changes through `repository`. Updates can include major versions. A concurrent push to `main` can reject the update safely.

## Database jobs

- `update-test-database` triggers on `packages/db/**` changes from `db-definition-repository`. It runs `apply-db-migration.task.yaml` against test. Changes to task definitions alone do not trigger migrations.
- `update-prod-database` runs manually using a database revision that passed `update-test-database`.
- `database-backup` runs independently every 24 hours. An inline task creates a PostgreSQL custom-format dump and uploads it to S3.

See [Architecture](/ci/architecture) for credentials and [Operating](/ci/operating) for setup and recovery.
