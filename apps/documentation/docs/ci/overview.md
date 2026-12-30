---
title: Overview
description: Project validation, dependency updates, database migrations, and backups.
icon: Workflow
---

BudgetBuddyDE uses Concourse CI for project-wide validation and database maintenance.
The current definitions live directly in `ci/`, with reusable tasks in `ci/tasks/`.

## What Concourse does

- Updates the pipeline from `main` before validating, testing, and building all pnpm workspaces.
- Applies safe Railway changes after a successful build. Destructive changes require manual approval.
- Runs the same verification for GitHub pull requests and reports their status.
- Reports main build statuses to GitHub through Cogito.
- Updates development dependencies weekly or manually, validates changes, and pushes successful updates to `main`.
- Applies database migrations to test first; production migrations require a manual build using a version that passed test.
- Creates daily PostgreSQL backups and uploads them to S3.

There is currently no automatic versioning, Git tag creation, npm publishing, Docker image publishing, or deployment. Existing tags and S3 version data are not removed. S3 is still used for database backups.

## Documentation

- [Architecture](/ci/architecture) - resources, Git access, and Vault credentials.
- [Pipelines](/ci/pipelines) - jobs, triggers, and dependencies.
- [Operating](/ci/operating) - validation, configuration, and manual job execution with `fly`.

Install `set-self` once using the [operating guide](/ci/operating). Subsequent merges to `main` update the same pipeline automatically.

## Related pages

- [Developer setup](/developers/getting-started)
- [Workspaces](/developers/workspaces)
