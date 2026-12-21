# Concourse CI

`pipeline.yaml` runs the same workspace verification for branch builds and pull
requests: Node and pnpm versions are checked against the repository pins, then
`vp install --frozen-lockfile` and `pnpm run ci` run in the pinned Vite+ image.
Turborepo builds workspace dependencies in order. Workers need network access
to download the pinned tools and dependencies. Pull requests also validate
`.railway/railway.ts` with a read-only `railway config plan` against the
configured Railway environment.

## Other jobs

After a successful `build` on the configured branch, `apply-iac` installs the
pinned Railway CLI, saves a plan, and applies exactly that plan. Destructive changes such as deleting
services or variables are rejected by the non-interactive apply and must be run
manually with `--confirm-destructive`.

Dependency updates run weekly, validate before committing, and push using the
`repository` resource. The Git identity needs permission to push
to the configured branch. Dependabot auto-merge runs only after `pr-checks`
passes for the same PR resource version. It requires a GitHub token with
appropriate pull-request permissions and repository auto-merge enabled.

Database changes trigger test migrations; production migrations are manual and
restricted to revisions that passed the test job. Backups run on the configured
interval. Migration tasks use the database revision, while task definitions are
loaded from the configured repository branch, not from pull requests.

Load `ci/vars.yaml` when configuring the pipeline. Supply `github.private_key`,
`github.pat`, `database.test-database-url`, `database.prod-database-url`,
`railway.bb-prod` (a Railway project token for the target environment), and the
`s3-db-backup` credentials and bucket settings through the credential manager.
Never commit secrets. No package or container publishing is configured.

Local verification:

```sh
fly validate-pipeline -c ci/pipeline.yaml -l ci/vars.yaml --strict
pnpm run ci
```

Pipeline validation does not execute jobs. Do not run migration, backup, update,
or auto-merge jobs merely to validate the pipeline: they have remote side effects.
