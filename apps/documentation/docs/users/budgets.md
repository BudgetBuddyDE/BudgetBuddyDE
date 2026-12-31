---
title: Budgets
description: Track monthly net spending across categories.
icon: Target
---

Budgets are monthly goals. Each budget pairs a target amount with a category selection and a type. BudgetBuddyDE compares your recorded transactions with the target for the current month.

## Create a budget

Open the **Budget** view under **Dashboard** and select **Create budget**.

| Field             | Description                                                                          |
| ----------------- | ------------------------------------------------------------------------------------ |
| **Type**          | **Include** counts the selected categories. **Exclude** counts all other categories. |
| **Name**          | Required. Up to 32 characters.                                                       |
| **Budget amount** | The target for one month. The amount cannot be negative.                             |
| **Categories**    | A category can be part of multiple budgets.                                          |
| **Description**   | Optional free-text note.                                                             |

## How BudgetBuddyDE evaluates budgets

- Progress is the net spending in the applicable categories. Expenses increase progress and income reduces it.
- An **Include** budget uses the selected categories. An **Exclude** budget uses all other categories. If the selection is empty, **Include** counts no categories and **Exclude** counts all categories.
- BudgetBuddyDE uses the instance time zone to determine the current calendar month. It counts all transactions dated in that month, including future-dated transactions.
- The displayed progress does not go below zero. The list marks a budget as over budget when progress exceeds the target.
- Select a budget row to view the matching transactions for the current month.

**Note:** Budget progress uses recorded transactions only. Upcoming occurrences of active recurring payments appear in the dashboard **Upcoming** values, not in budget progress. See [Dashboard and insights](/users/dashboard).

## Manage budgets

You can edit or delete a budget at any time. Deleting a budget removes only the goal. Transactions and categories are not affected. Assigning or removing categories changes what is counted, so existing progress updates immediately.

The **Budget** view also shows the **Spending goals** radar chart and charts for recurring payments, income, and expenses. See [Dashboard and insights](/users/dashboard).

## Related pages

- [Categories](/users/categories)
- [Recurring payments](/users/recurring-payments)
- [Dashboard and insights](/users/dashboard)
- [Transactions](/users/transactions)
