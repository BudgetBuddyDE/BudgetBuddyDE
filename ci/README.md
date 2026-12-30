# Concourse CI

`pipeline.yaml` runs the same workspace verification for branch builds and pull
requests: Node and pnpm versions are checked against the repository pins, then
`vp install --frozen-lockfile` and `pnpm run ci` run in the pinned Vite+ image.
Turborepo builds workspace dependencies in order. Workers need network access
to download the pinned tools and dependencies. Both jobs type-check
`.railway/railway.ts` locally. Pull requests do not receive a Railway token or
run a live infrastructure plan.

## Automatic pipeline updates

After the merge, use a clean checkout of the latest `main` and run the local
validation below. Confirm the existing pipeline name before setting it once:

```sh
fly -t ci pipelines --team budgetbuddyde
read -r -p 'Existing pipeline name: ' PIPELINE
fly -t ci set-pipeline --team budgetbuddyde -p "$PIPELINE" -c ci/pipeline.yaml -l ci/vars.yaml
```

Review the diff and cancel if Fly proposes creating a pipeline. From then on,
`set-self` loads both files from the same `main` revision using `set_pipeline: self`.
Only revisions that pass `set-self` can reach `build` and then `apply-iac`.
Pull request checkouts never supply the pipeline configuration.

If Concourse rejects an update, the previous configuration stays active. Check
the `set-self` log, validate the fix and merge it to `main`. If an accepted
change breaks the trigger, repeat the manual setup from corrected `main`.
See the [operations guide](../apps/documentation/docs/ci/operating.md).

## Other jobs

After `build` passes, private `apply-iac` skips empty plans and automatically
applies safe plans. For known destructive or mixed plans, it succeeds without
applying any changes. It logs a sanitized summary and publishes a fingerprint
as the `railway-plan` resource version. The fingerprint expires after 30 minutes.

Manually triggering `apply-iac-destructive` in the Concourse UI is the approval.
No new credential is required. Follow the
[approval procedure](../apps/documentation/docs/ci/operating.md#approve-destructive-railway-changes):
pin the reviewed `railway-plan` version before triggering and unpin it after the run.
Otherwise, Concourse can select a newer plan when it schedules the build.

Both jobs share the production Railway token and `serial_groups: [release]`.
Both reject unknown operations and unsupported plan formats. Neither retains
raw plans. Each apply requires a fresh, empty verification plan. If verification
fails, check production before retrying. Run a private, read-only plan from the
same Git revision and reconcile unexpected changes in Git.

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

The apply task rejects the former validation mode once the updated task
definition is trusted. Updating the repository does not change an already
running job, and the old job still runs PR-controlled task files. If the active
pipeline still runs credentialed PR validation, pause `pr-checks` and review
in-flight jobs before resuming them. After the merge, check that `set-self`
removed the Railway token from `pr-checks`.

Local verification:

```sh
fly validate-pipeline -c ci/pipeline.yaml -l ci/vars.yaml --strict
node --test ci/railway-iac.test.mjs
pnpm exec tsc --noEmit --strict --skipLibCheck \
  --target es2023 --module esnext --moduleResolution bundler .railway/railway.ts
pnpm run ci
```

Pipeline validation does not execute jobs. Do not run IaC apply, migration,
backup, update, or auto-merge jobs merely to validate the pipeline: they have
remote side effects.
