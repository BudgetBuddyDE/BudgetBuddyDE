---
title: Glossary
description: Definitions of terms used in BudgetBuddy documentation.
icon: BookOpen
---

This glossary defines the terms that BudgetBuddy documentation uses. Use these terms consistently.

## Product and components

| Term                 | Definition                                                                           |
| -------------------- | ------------------------------------------------------------------------------------ |
| BudgetBuddyDE        | The open-source project and the repository.                                          |
| Web app              | The Next.js frontend in `apps/webapp`.                                               |
| Backend              | The Express service in `services/backend`. It serves the domain API and Better Auth. |
| MCP service          | The standalone Model Context Protocol server in `services/mcp`.                      |
| Documentation site   | The Fumapress documentation site in `apps/documentation`.                            |
| Website              | The static landing page in `apps/website`.                                           |
| API SDK              | The typed API client package `@budgetbuddyde/api` in `packages/api`.                 |
| Hosted service       | The operated instance at `app.budget-buddy.de`.                                      |
| Self-hosted instance | A BudgetBuddy installation that an operator runs on their own infrastructure.        |

## Domain terms

| Term              | Definition                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| Transaction       | An income or expense entry. Positive amounts are income; negative amounts are expenses.                   |
| Recurring payment | A schedule that creates transactions automatically.                                                       |
| Occurrence        | A projected date of a recurring payment. An occurrence is not proof that a transaction exists.            |
| Execution record  | An internal record that prevents duplicate automatic bookings for one payment content and scheduled date. |
| Category          | A required group for transactions, such as groceries or salary.                                           |
| Payment method    | A required source or target of money, such as a bank account or cash.                                     |
| Budget            | A monthly income or expense goal across selected categories.                                              |
| Attachment        | A file, such as a receipt image, that is linked to a transaction.                                         |
| Insight           | An aggregated analytics value that the backend calculates from transactions.                              |
| Preference        | A per-user setting, such as language, time zone, and currency.                                            |

## Technical terms

| Term             | Definition                                                                                |
| ---------------- | ----------------------------------------------------------------------------------------- |
| Owner scope      | The rule that every query and write uses the authenticated user's `ownerId`.              |
| `TResult`        | The result tuple `[data, null] \| [null, error]` that API calls return.                   |
| `ApiResponse`    | The JSON response object `{status, message, data}` that domain routes return.             |
| Batch operation  | A write operation for up to 100 records with an ownership check for each record.          |
| Cutover          | A coordinated upgrade step that requires stopping services and applying a migration.      |
| Cache            | Stored responses in Redis or in the browser that the services invalidate after mutations. |
| Signed URL       | A short-lived URL that allows access to one attachment object in object storage.          |
| Content identity | The SHA-256 fingerprint of the deterministic payment content of a recurring payment.      |

## Related pages

- [Documentation style](/developers/documentation)
- [Architecture](/developers/architecture)
