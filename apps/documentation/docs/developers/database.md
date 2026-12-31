---
title: Database
description: Drizzle schema, owner scope, and migrations.
icon: Database
---

`packages/db` owns the PostgreSQL schema. Import domain tables through `@budgetbuddyde/db/backend`. Import Better Auth tables through `@budgetbuddyde/db/auth`.

## Schema layout

- `src/auth` - Better Auth tables in the `budgetbuddy_auth` schema: users, sessions, accounts, verification, API keys, and OAuth tables.
- `src/backend` - domain tables in the `budgetbuddy_backend` schema, plus enums, relations, and views.
- Backend endpoints read from views where aggregate reads are cheaper. The views live beside the tables in `src/backend`.

## Domain tables

| Table                         | Purpose                              | Notable columns                                                                                                                                     |
| ----------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preference`                  | Per-user application preferences     | `owner_id` (primary key), `onboarding_completed`, `language`, `time_zone`, `currency`                                                               |
| `payment_method`              | Payment methods                      | `name`, `provider`, `address`, `owner_id`                                                                                                           |
| `category`                    | Categories                           | `name`, `description`, `owner_id`                                                                                                                   |
| `transaction`                 | Income and expenses                  | `category_id`, `payment_method_id`, `processed_at`, `receiver`, `transfer_amount` (positive income, negative expense)                               |
| `recurring_payment`           | Scheduled payments                   | `execution_plan` (`daily`, `weekly`, `biweekly`, `monthly`, `quarterly`, `yearly`), `starts_on`, `paused`                                           |
| `recurring_payment_execution` | Internal automatic execution records | `owner_id`, `recurring_payment_id`, `scheduled_for`, `content_hash` (composite primary key), `executed_at`, nullable `transaction_id` and `content` |
| `budget`                      | Monthly goals                        | `type` (`i` income, `e` expense), `name`, `budget` (amount)                                                                                         |
| `budget_category`             | Budget to category link              | Composite primary key                                                                                                                               |
| `attachment`                  | Attachment metadata                  | `file_name`, `file_extension`, `content_type`, `location` (unique, S3 key). IDs are UUIDv7.                                                         |
| `transaction_attachment`      | Transaction to attachment link       | Composite primary key                                                                                                                               |

## Owner scope and deletion

Domain entities, including execution records, carry `owner_id` referencing the Better Auth `user` table. Join tables derive ownership from their linked entities. The backend scopes domain reads and writes to the authenticated user.

Referential actions encode the data model:

| Relation                                              | On user deletion  | On parent deletion                                                                                 |
| ----------------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------- |
| `payment_method` to user                              | cascade           | -                                                                                                  |
| `preference` to user                                  | cascade           | -                                                                                                  |
| `category` to user                                    | cascade           | -                                                                                                  |
| `transaction` to category or payment method           | cascade via those | **Deleting a category or payment method deletes its transactions**                                 |
| `recurring_payment` to category or payment method     | cascade via those | Same as transactions                                                                               |
| `recurring_payment_execution` to user or transaction  | cascade           | Deleting a transaction sets its reference to null. Deleting a schedule keeps the execution record. |
| `budget_category` to budget or category               | cascade           | Link rows are removed                                                                              |
| `attachment` to user                                  | cascade           | -                                                                                                  |
| `transaction_attachment` to transaction or attachment | cascade           | Link rows are removed                                                                              |

The backend uses one PostgreSQL connection for the auth and domain schemas. User deletion cascades to owned domain records, including recurring-payment execution records. Storage objects still need explicit cleanup. Database cascades do not delete them.

## Recurring-payment execution records

`recurring_payment_execution` implements [content identity](/reference/glossary). A record is unique for one owner, recurring-payment ID, scheduled date, and SHA-256 fingerprint of the payment content. Changing the receiver, amount, category, payment method, or information allows an additional full booking on that date. All previously booked versions stay protected, including after you revert a change. Separate schedule IDs remain independent, even when their details match.

### Atomic booking

`executeScheduledRecurringPayment` performs one Drizzle transaction:

1. Reserve the execution key with `INSERT ... ON CONFLICT DO NOTHING`.
2. Create the transaction.
3. Link the transaction to the execution record.

A conflict means **skipped**, not failed. A write failure rolls back both the reservation and the booking. Only successful commits leave execution records. A concurrent contender waits for the database to resolve the unique-key conflict. No distributed job lock or Redis key is required.

### Content snapshot

New execution records store `content` as a deterministic, compact UTF-8 JSON snapshot. The properties are `version`, `ownerId`, `scheduledFor`, `categoryId`, `paymentMethodId`, `receiver`, `transferAmount`, and `information`, in that order. Zod validates the snapshot. The fingerprint keeps the primary key bounded, even for long information fields. An unchanged fingerprint prevents duplicate reservations. Only the matching version receives the generated transaction reference. Snapshot version or serialization changes require a migration of existing fingerprints. The JSON text is directly readable. It is not encrypted.

Migration `0011_recurring_payment_content_identity` added `content_hash` and rewrote existing snapshots as Base64. Migration `0012_recurring_payment_json_content` decoded the Base64 snapshots to UTF-8 JSON and recomputed fingerprints with PostgreSQL SHA-256 in the same update. Both migrations preserve the original JSON bytes and property order. Invalid Base64 or UTF-8 stops the migration. Historical records with `content = NULL` use an empty fingerprint. They block all versions of that occurrence because the original details are unknown. New writes always provide content and a fingerprint. Each due payment uses the content-aware atomic executor; there is no global day-only prefilter.

The transaction reference always comes from the new booking for the same owner in this internal path. There is no foreign key to `recurring_payment`, so deleting a schedule does not remove its protection. Deleting a generated transaction sets `transaction_id` to null and does not reopen the occurrence. Execution records have no automatic retention cleanup. They are deleted with the owner account.

The daily job processes only today's dates in its configured timezone and uses the shared recurrence utilities. It reports created, skipped, and failed counts. It invalidates transaction, budget, and insights caches only for owners with newly created bookings. Manual execution creates independent extra transactions. REST, MCP, and application-data archive formats do not include these records. Only full database backups preserve the execution history. Old backend versions bypass this protection. Follow the coordinated [recurring-payment idempotency cutover](/self-hosting/updating#recurring-payment-idempotency-cutover) and [content-aware migration](/self-hosting/updating#content-aware-migration).

### PostgreSQL acceptance test

The backend includes `src/__tests__/executeScheduledRecurringPayment.postgres.test.ts`. It tests real concurrent connections, rollback, deletion rules, and independence of manual bookings. It migrates a dedicated database and deletes its uniquely identified test accounts after each test. Do not point it at an application database.

The database name MUST start with `budgetbuddy_test_`. The suite is skipped unless `RECURRING_PAYMENT_TEST_DATABASE_URL` is set. Run it from the repository root against a separately provisioned test database:

```bash
RECURRING_PAYMENT_TEST_DATABASE_URL='postgres://USER:PASSWORD@localhost:5432/budgetbuddy_test_recurring' \
  pnpm exec turbo run test --filter=@budgetbuddyde/backend --force
```

Use only a disposable database. The suite applies the repository migrations and temporarily installs a failure-injection trigger. Do not run other clients or test suites against that database. Remove the database after testing. `--force` prevents a cached test result from replacing the database test.

## Migrations

Migrations run through drizzle-kit from `packages/db`:

| Script                                                   | Purpose                                                   |
| -------------------------------------------------------- | --------------------------------------------------------- |
| `pnpm --filter @budgetbuddyde/db run db:generate`        | Generate a migration from schema changes.                 |
| `pnpm --filter @budgetbuddyde/db run db:full-generate`   | Regenerate Better Auth tables, then generate migrations.  |
| `pnpm --filter @budgetbuddyde/db run ba:schema-generate` | Regenerate `src/auth/tables.ts` from the Better Auth CLI. |
| `pnpm --filter @budgetbuddyde/db run db:migrate`         | Apply pending migrations.                                 |
| `pnpm --filter @budgetbuddyde/db run db:studio`          | Open Drizzle Studio.                                      |

The scripts read `DATABASE_URL` from `packages/db/.env`. The development `docker-compose.yml` also runs the Drizzle Gateway on port 4983 for remote Drizzle Studio access.

After a schema change, build the package so consumers see the updated types:

```bash
pnpm run build-packages
```

## Related pages

- [Authentication](/developers/authentication)
- [API and MCP](/developers/api-and-mcp)
- [User preferences](/developers/user-preferences)
- [Updating a self-hosted instance](/self-hosting/updating)
