---
title: Pipelines
description: Concourse jobs, triggers and dependencies in ci/pipeline.yaml.
icon: GitBranch
---

`ci/pipeline.yaml` defines one pipeline. `ci/vars.yaml` supplies the branch, PR target and timer intervals. Reusable tasks come from `repository/ci/tasks/` on `main`.

## Main: `set-self` → `build` → `apply-iac`

1. `set-self` runs serially when `repository` detects a new revision of `main`, including direct pushes and dependency updates. It reads `ci/pipeline.yaml` and `ci/vars.yaml` from that revision and updates the running pipeline with `set_pipeline: self`. It writes nothing to Git. Concourse can skip intermediate revisions when commits arrive close together.
2. `build` requires `passed: [set-self]` for its `repository` version. It runs `build.task.yaml` to install dependencies with the frozen lockfile, type-check `.railway/railway.ts` without a Railway token, and run `pnpm run ci` across the workspace. Cogito reports the commit status to GitHub.
3. `apply-iac` requires `passed: [build]`. It skips empty plans and automatically applies safe plans. Both cases publish a non-applicable marker as the `railway-plan` version. For known destructive or mixed plans, the job logs a sanitized summary and publishes the plan fingerprint instead. It succeeds without applying any changes.
4. The [manual trigger in Concourse](/ci/operating#approve-destructive-railway-changes) approves `apply-iac-destructive`. Both `repository` and `railway-plan` use `passed: [apply-iac]` to select versions from the same successful build. The job regenerates the plan locally and uses `--confirm-destructive` only if the fingerprint matches and has not expired.

Both Railway jobs are private and share the production token and `serial_groups: [release]`. Unknown operations fail both jobs. After each apply, a fresh plan must be empty. Neither job retains raw plans.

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
