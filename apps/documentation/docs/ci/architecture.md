---
title: Architecture
description: Concourse resources, repository access, and Vault credentials.
icon: Network
---

The `budgetbuddyde` team on `https://ci.tklein.it` uses `ci/pipeline.yaml` for workspace verification, Railway infrastructure and database maintenance. Reusable tasks load from `repository` on `main`.

## HashiCorp Vault credential manager

The deployment uses Vault to resolve credentials. With the documented lookup configuration, Concourse searches `/concourse/budgetbuddyde/<pipeline>/<name>` before `/concourse/budgetbuddyde/<name>`.

A dotted reference selects a field: `((github.private_key))` reads `private_key` from the `github` secret. `ci/vars.yaml` supplies static configuration. The credential manager resolves secrets at runtime. Keep secrets out of committed files, command-line arguments and task logs.

### Secret inventory

| Reference                                                             | Used by                                                                            |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `github.private_key`                                                  | Git checkouts; the project pipeline also needs write access for dependency updates |
| `github.pat`                                                          | Cogito commit statuses and GitHub PR discovery/statuses                            |
| `s3-db-backup.bucket`, `region`, `access_key_id`, `access_key_secret` | Database backup uploads                                                            |
| `database.test-database-url`                                          | Test migrations                                                                    |
| `database.prod-database-url`                                          | Production migrations and backups                                                  |
| `railway.bb-prod`                                                     | Production token for `apply-iac` and `apply-iac-destructive`                       |

The project pipeline does not use `s3-versions`, `npm_token`, Docker registry credentials, or Discord notifications. Existing credentials/data for historical release pipelines are not deleted by changing the repository.

## Resources

| Resource type    | Purpose                                                                             |
| ---------------- | ----------------------------------------------------------------------------------- |
| `git`            | Main checkouts, dependency-update pushes, and migration-filtered database checkouts |
| `mock`           | Built-in Concourse resource for `railway-plan` versions                             |
| `registry-image` | Pinned Vite+ 1.3.0 task images and PostgreSQL 17 backup image                       |
| `github-pr`      | PR discovery and statuses through `cfcommunity/github-pr-resource:0.26.0`           |
| `cogito`         | GitHub commit statuses through `pix4d/cogito`                                       |
| `time`           | Weekly dependency updates and daily database backups                                |
| `s3`             | PostgreSQL backup storage                                                           |

`repository` tracks `main`, triggers `set-self` and handles dependency pushes. `db-definition-repository` filters changes to `packages/db/**`. The `pull-request` resource triggers PR checks independently.

## Flow

```mermaid
flowchart TD
  main["GitHub: push to main"] --> update["set-self"] --> validation["build"]
  validation --> iac["apply-iac"]
  iac -->|Manual trigger approves plan| destructive["apply-iac-destructive"]
  validation --> commitStatus["GitHub commit status via Cogito"]
  pr["GitHub: PR created or updated"] --> prValidation["pr-checks"]
  prValidation --> merge["auto-merge-dependabot"]
  prValidation --> prStatus["GitHub PR status"]
  weekly["Weekly timer or manual run"] --> dependencies["Update dependencies"]
  dependencies --> verification["Full project verification"]
  verification --> push["Commit and push to main"]
  push --> main

  migrations["Migration changes"] --> testMigration["Test database migration"]
  testMigration --> approval["Manual production job trigger"]
  approval --> prodMigration["Production database migration"]

  daily["Daily timer"] --> dump["PostgreSQL dump"]
  dump --> s3["S3 backup bucket"]
```

After initial setup, `set-self` updates the running pipeline from `main`. Protect writes to this branch: merged configuration controls jobs with access to production credentials.

## Related pages

- [Pipelines](/ci/pipelines) - jobs and tasks.
- [Operating](/ci/operating) - configure pipelines with `fly`.
