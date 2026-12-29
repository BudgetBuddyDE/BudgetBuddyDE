---
title: Categories
description: Group transactions and recurring payments, and merge duplicates.
icon: Tags
---

Categories group transactions and recurring payments. Examples are _Groceries_, _Rent_, _Salary_, and _Subscriptions_. Every transaction and recurring payment has exactly one category.

## Manage categories

Open **Categories**. Use the search field to filter the list.

- Select **Create** to add one category or **Create multiple** to add several categories.
- Use the row menu to select **Edit** or **Delete**.
- Select a category row to view its transactions.

A category has these fields:

| Field           | Description                    |
| --------------- | ------------------------------ |
| **Name**        | Required. Up to 40 characters. |
| **Description** | Optional free-text note.       |

## Merge categories

Use the merge action to combine duplicates or restructure categories.

1. Select the source categories with the row checkboxes.
2. Select **Merge** in the selection toolbar.
3. In **Merge categories**, confirm the **Source** categories and select the **Target** category.
4. Select **Save**.

BudgetBuddyDE applies all changes in one atomic step:

- BudgetBuddyDE reassigns transactions from the source categories to the target category.
- BudgetBuddyDE reassigns recurring payments from the source categories to the target category.
- BudgetBuddyDE moves budget assignments to the target category. If a budget already includes the target category, no duplicate assignment is created.
- BudgetBuddyDE deletes the source categories after the reassignment.

**Warning:** Merging is irreversible. Source categories cannot include the target category.

## Delete a category

> **Warning:** Deleting a category also deletes **all transactions and recurring payments assigned to it**, and removes it from budgets. Every transaction requires a category, so there is no uncategorized fallback.

To keep the data, do not delete the category directly. Use **Merge** to move all entries to another category first, or edit the affected transactions manually.

## Related pages

- [Transactions](/users/transactions)
- [Recurring payments](/users/recurring-payments)
- [Budgets](/users/budgets)
