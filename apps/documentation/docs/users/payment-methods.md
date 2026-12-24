---
title: Payment methods
description: Track which account or card a transaction belongs to.
icon: CreditCard
---

Payment methods describe the source or target of money. Examples are a bank account, cash, or a credit card. Every transaction and recurring payment has exactly one payment method.

## Manage payment methods

Open **Payment Methods**. Use the search field to filter the list.

- Select **Create** to add one payment method or **Create multiple** to add several payment methods.
- Use the row menu to select **Edit** or **Delete**.

A payment method has these fields:

| Field           | Description                                                                                  |
| --------------- | -------------------------------------------------------------------------------------------- |
| **Name**        | Required. Up to 40 characters, for example _Checking account_.                               |
| **Provider**    | Required. Up to 32 characters, for example the bank name, _Visa_, or _PayPal_.               |
| **Address**     | Required. Up to 32 characters, for example an IBAN suffix, email address, or wallet address. |
| **Description** | Optional free-text note.                                                                     |

## Merge payment methods

Use the merge action to combine duplicates.

1. Select the source payment methods with the row checkboxes.
2. Select **Merge** in the selection toolbar.
3. In **Merge payment methods**, confirm the **Source** payment methods and select the **Target** payment method.
4. Select **Save**.

BudgetBuddyDE applies all changes in one atomic step:

- BudgetBuddyDE reassigns all transactions from the source payment methods to the target payment method.
- BudgetBuddyDE reassigns all recurring payments from the source payment methods to the target payment method.
- BudgetBuddyDE deletes the source payment methods after the reassignment.

**Warning:** Merging is irreversible. Source payment methods cannot include the target payment method.

## Delete a payment method

> **Warning:** Deleting a payment method also deletes **all transactions and recurring payments** that use it.

Before deleting, merge the payment method into another one, reassign the affected transactions and recurring payments individually, or rename the payment method instead.

## Related pages

- [Transactions](/users/transactions)
- [Recurring payments](/users/recurring-payments)
