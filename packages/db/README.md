# `@budgetbuddyde/db`

`@budgetbuddyde/db` is the shared database schema library. It provides Drizzle ORM schemas, relations, enums, views, and types for the backend and Better Auth tables.

## Exports

| Export                      | Contents                                                                        |
| --------------------------- | ------------------------------------------------------------------------------- |
| `@budgetbuddyde/db/backend` | Domain tables in the `budgetbuddy_backend` schema, relations, enums, and views. |
| `@budgetbuddyde/db/auth`    | Better Auth tables in the `budgetbuddy_auth` schema.                            |

Import through these package boundaries. Do not import package internals.

## Usage

```typescript
import {categories} from '@budgetbuddyde/db/backend';
import {drizzle} from 'drizzle-orm/node-postgres';
import {eq} from 'drizzle-orm';

const db = drizzle(process.env.DATABASE_URL);

const userCategories = await db.select().from(categories).where(eq(categories.ownerId, userId));
```

## Migrations

Set `DATABASE_URL` in `packages/db/.env` or export it in your shell before you run migration commands.

| Command                                                  | Purpose                                                   |
| -------------------------------------------------------- | --------------------------------------------------------- |
| `pnpm --filter @budgetbuddyde/db run db:generate`        | Generate a migration from schema changes.                 |
| `pnpm --filter @budgetbuddyde/db run db:full-generate`   | Regenerate Better Auth tables, then generate migrations.  |
| `pnpm --filter @budgetbuddyde/db run ba:schema-generate` | Regenerate `src/auth/tables.ts` from the Better Auth CLI. |
| `pnpm --filter @budgetbuddyde/db run db:migrate`         | Apply pending migrations.                                 |
| `pnpm --filter @budgetbuddyde/db run db:studio`          | Open Drizzle Studio.                                      |

**Warning:** After you regenerate the auth schema, review the generated files. Manual adjustments can be necessary to keep them compatible with the backend schema.

After schema changes, build the package so consumers receive the updated types:

```bash
pnpm run build-packages
```

## Documentation

- [Database](https://docs.budget-buddy.de/developers/database)
- [User preferences](https://docs.budget-buddy.de/developers/user-preferences)
- [Updating](https://docs.budget-buddy.de/self-hosting/updating)

## Credits

- [Drizzle ORM](https://orm.drizzle.team/)
- [Better Auth](https://www.better-auth.com/)
