---
title: Operating
description: Install, verify and recover the self-updating Concourse pipeline.
icon: Terminal
---

Run these Bash commands from the repository root with a `fly` CLI matching the Concourse server. Keep [credentials](/ci/architecture#secret-inventory) in Vault. The Git identity needs write access for dependency updates.

## One-time setup

After the merge, use a clean checkout of the latest `main`. The existing pipeline needs one manual update to install `set-self`.

```bash
fly validate-pipeline -c ci/pipeline.yaml -l ci/vars.yaml --strict
fly -t ci login -c https://ci.tklein.it -n budgetbuddyde
fly -t ci pipelines --team budgetbuddyde
```

Identify the existing pipeline in the team listing. Stop if the name is unclear. Inspect the current configuration before applying the update:

```bash
read -r -p 'Existing pipeline name: ' PIPELINE
fly -t ci get-pipeline --team budgetbuddyde -p "$PIPELINE"
```

Confirm that it contains the expected build, Railway and database jobs. Review the proposed diff and cancel if Fly proposes a new pipeline: duplicate jobs could affect production.

```bash
fly -t ci set-pipeline --team budgetbuddyde -p "$PIPELINE" -c ci/pipeline.yaml -l ci/vars.yaml
```

Check that the pipeline is active and `set-self` appears in the `build` group. Respect any maintenance pause.

## Verify automatic updates

Validate changes locally with the strict command above before merging. Keep `repository.branch` on `main`. The PR target is configured separately via `pull-request.target-branch`.

After a merge, inspect the `set-self` log and the resulting configuration with `get-pipeline`. Check that the expected YAML and static variable changes took effect. Compare the `repository` revision across `set-self`, `build` and `apply-iac`. With no further pushes, the update should not retrigger itself.

## Recovery

If `apply-iac` fails, check production before you retry. Railway may have applied changes before verification failed. Follow the [Railway recovery steps](https://github.com/BudgetBuddyDE/BudgetBuddyDE/blob/main/ci/README.md#other-jobs).

If Concourse rejects the configuration, the previous pipeline stays active. The failed revision cannot reach `build` or `apply-iac`. Inspect the `set-self` log, correct the files, validate and merge the fix to `main`. The next detected revision retries the update.

If an accepted configuration disables self-updates, restore the working configuration on `main` and repeat the one-time setup against the same pipeline. Check the branch, trigger and pause state before resuming scheduling.

## Manual runs

Use the verified `PIPELINE` name from setup. Run only the intended command. Dependency updates can push to `main`; backups read production and write to S3.

```bash
fly -t ci trigger-job --team budgetbuddyde -j "$PIPELINE/build" --watch
fly -t ci trigger-job --team budgetbuddyde -j "$PIPELINE/update-dependencies" --watch
fly -t ci trigger-job --team budgetbuddyde -j "$PIPELINE/database-backup" --watch
```

Before a production migration, confirm the selected database revision, its successful test migration and the target database:

```bash
fly -t ci trigger-job --team budgetbuddyde -j "$PIPELINE/update-prod-database" --watch
```
