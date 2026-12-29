---
title: Budgets
description: Track monthly net spending across categories.
icon: Target
---

Budgets are monthly goals. Each budget pairs a target amount with a category selection and a type, so BudgetBuddy can compare your recorded transactions against it.

## Create a budget

Open the **Budget** page in the dashboard and create an entry with:

| Field       | Description                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Name        | Required, up to 32 characters.                                                                                                  |
| Type        | **Include** counts the selected categories. **Exclude** counts all other categories.                                            |
| Amount      | The target for one month.                                                                                                       |
| Categories  | An empty exclusion list counts all categories. An empty inclusion list counts none. A category can be part of multiple budgets. |
| Description | Optional free-text note.                                                                                                        |

## How budgets are evaluated

BudgetBuddy evaluates budgets for the current calendar month in the instance timezone. Progress shows net spending in the applicable categories. Expenses increase it and positive transactions reduce it. The displayed progress does not go below zero.

- Transactions dated within the current month are included, including future-dated transactions.
- Active recurring payments count with every occurrence between today and the end of the month.
- Paused recurring payments are ignored.

The Budget page shows each budget with its progress, a radar chart of your spending goals, and how much of your monthly income is still free after paid and upcoming expenses.

## Managing budgets

Budgets can be edited and deleted at any time. Deleting a budget only removes the goal; transactions and categories are not affected. Assigning or removing categories changes what is counted, so existing progress updates immediately.

## Related pages

- [Categories](/users/categories)
- [Recurring payments](/users/recurring-payments)
- [Dashboard and insights](/users/dashboard)
