---
title: Recurring payments
description: Track subscriptions and regular bills, with automatic transaction creation.
icon: Repeat
---

Recurring payments describe activity that repeats, such as rent, insurance, streaming subscriptions, or salary. BudgetBuddyDE uses them to create transactions automatically and to show upcoming payments in the dashboard.

## Create a recurring payment

Open **Recurring Payments** and select **Create**. Use **Create multiple** to add several recurring payments in one dialog.

| Field                    | Description                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| **Execution plan**       | How often the entry repeats: **Daily**, **Weekly**, **Every two weeks**, **Monthly**, **Quarterly**, or **Yearly**. |
| **First execution date** | The date of the first occurrence. Required.                                                                         |
| **Category**             | Required. See [Categories](/users/categories).                                                                      |
| **Payment Method**       | Required. See [Payment methods](/users/payment-methods).                                                            |
| **Receiver**             | Who receives or sends the money. Select an existing receiver or enter a new one.                                    |
| **Transfer Amount**      | Positive for income and negative for expenses.                                                                      |
| **Information**          | Optional free-text note.                                                                                            |

New recurring payments are active. Use **Pause** in the row menu to stop automatic transaction creation. Use **Resume** to continue from the schedule. Batch create and edit include a **Paused** column.

For **Monthly**, **Quarterly**, and **Yearly** plans, the schedule keeps the day of the month from **First execution date**. In shorter months, the occurrence uses the last day of the month.

## Manage recurring payments

- Use the search field to find recurring payments by receiver or information.
- Use the **Status** filter for **Active** or **Inactive**.
- Use the **Category** and **Payment Method** filters.
- Use the row menu to select **Edit**, **Delete**, **Pause** or **Resume**, and **Execute payment**.

## Automatic transaction creation

The backend processes recurring payments once per day at 01:30 in the configured instance timezone (`TIMEZONE`, default `Europe/Berlin`). It creates transactions only for occurrences scheduled for **today**. The transactions use the same receiver, amount, category, payment method, and information. The backend skips paused entries.

The job does not catch up missed days, including days when the backend was offline. A self-hosted instance must keep the backend running to process recurring payments. See [Self-hosting: overview](/self-hosting/overview).

### Duplicate protection

Each recurring payment can create **at most one automatic transaction per content identity and scheduled date**. The content identity is a SHA-256 fingerprint of the payment content: scheduled date, owner, category, payment method, receiver, amount, and information. Repeated or concurrent job runs skip content identities that are already executed for that occurrence. This includes runs in multiple updated backend instances that share a database. Two separate recurring payments with identical details are still processed independently.

You can change the amount, receiver, category, payment method, or information after execution. A later job run on the same scheduled date then creates an additional full booking. It does not replace the old transaction or book only the difference. Returning to any content identity already booked on that date is skipped. Schedule metadata such as the execution plan, first execution date, and paused state is not payment content. Editing or deleting the generated transaction does not reset its execution record. Historical records without a content snapshot continue to block that occurrence because their original payment details are unknown.

Failed bookings leave no execution record. Another job run on the same day can attempt them again. No additional automatic retries are scheduled, and the next day's job does not retry the missed date. The guarantee is at most one automatic booking per distinct payment content and occurrence, not guaranteed execution of every occurrence.

The protection starts with the idempotency update. Older transactions are not matched retrospectively. Self-hosted instances must follow the [coordinated rollout](/self-hosting/updating#recurring-payment-idempotency-cutover).

## Manual extra bookings

**Execute payment** creates an additional transaction with the current date, independently of the schedule. Every successful manual request creates another transaction, even if today's automatic occurrence is already booked. Manual bookings do not mark a scheduled occurrence as executed and do not stop its automatic booking.

Manual execution has no duplicate protection. Repeated clicks or a retry after an uncertain network response can create multiple extra bookings. Check your transactions before you retry.

## Occurrences

The **Occurrences** view calculates past and future dates from the current schedules of your recurring payments. Use the **Recurring payment view** toggle to switch between **Schedules** and **Occurrences**.

- Use the date range picker to select the period. The date range can span at most 366 days.
- Enable **Include paused** to include paused recurring payments. The view excludes them by default.
- Filter by category and payment method.

The **Occurrences** view is a schedule projection, not an execution history. It does not show whether an occurrence was booked and does not link to generated transactions. Check **Transactions** for actual bookings. A schedule change can also change projected past dates without changing existing transactions or execution records.

## Pausing and deleting

- **Pause** stops future automatic transactions without losing the entry. **Resume** continues from the schedule.
- **Delete** removes the entry. Transactions that were already created from it remain in your history.
- Internal execution records remain after you delete an entry or its generated transaction. Restoring a recurring payment with the same ID, account, database, and payment content keeps duplicate protection. A newly created payment with a new ID is independent.
- Execution records are removed when the user account is deleted. Application-data exports do not include execution records. A full database backup preserves them. See [Export and import data](/users/data-management).

## Related pages

- [Transactions](/users/transactions)
- [Budgets](/users/budgets)
- [Dashboard and insights](/users/dashboard)
- [Export and import data](/users/data-management)
