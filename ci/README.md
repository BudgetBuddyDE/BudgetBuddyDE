# Concourse CI

`pipeline.yaml` runs the same workspace verification for branch builds and pull
requests: Node and pnpm versions are checked against the repository pins, then
`vp install --frozen-lockfile` and `pnpm run ci` run in the pinned Vite+ image.
Turborepo builds workspace dependencies in order. Workers need network access
to download the pinned tools and dependencies. Both jobs type-check
`.railway/railway.ts` locally. Pull requests do not receive a Railway token or
run a live infrastructure plan.

## Other jobs

After a successful `build` on the configured branch, `apply-iac` installs the
pinned Railway CLI, saves a plan, and applies exactly that plan. Only this job
receives the production Railway token. Destructive changes such as deleting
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

When rolling out this change, pause pull-request checks if the former
credentialed validation is active, then reload the pipeline before resuming
them. The apply task rejects the former validation mode, but updating the
repository does not change an already running job.

Local verification:

```sh
fly validate-pipeline -c ci/pipeline.yaml -l ci/vars.yaml --strict
pnpm exec tsc --noEmit --strict --skipLibCheck \
  --target es2023 --module esnext --moduleResolution bundler .railway/railway.ts
pnpm run ci
```

Pipeline validation does not execute jobs. Do not run IaC apply, migration,
backup, update, or auto-merge jobs merely to validate the pipeline: they have
remote side effects.
