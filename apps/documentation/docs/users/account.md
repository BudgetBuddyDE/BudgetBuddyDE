---
title: Account
description: Manage your profile, email, linked accounts, sessions, and deletion.
icon: UserRound
---

Account settings live under **Settings → Profile**. The page shows your profile header with avatar, your editable profile data, your linked accounts, your active sessions, and data management.

## Profile

- **Avatar** — upload an image via the profile header.
- **Name** — editable at any time.
- **Email** — changing your address requires confirmation: BudgetBuddy sends a verification link to your current email address, and the change only takes effect after you open it.
- **Email verification** — if your address is not verified yet, a warning with a **Verify email** button is shown. The same reminder pattern applies after registering.

Use **Edit** to unlock the fields, then **Save changes** or **Discard**.

## Linked accounts

If the operator enabled social sign-in, you can connect and disconnect GitHub and Google accounts. At least one sign-in method must remain linked; the last one cannot be removed.

## Sessions

The session list shows all devices and browsers that are currently signed in, with details about each session. Use **Revoke sessions** to sign out everywhere else. This is the recommended action after losing a device or suspecting misuse.

## Password

There is no separate change-password form inside the app. Use **Forgot password** on the sign-in page to receive a reset link. Resetting your password revokes all existing sessions.

## Delete account

The **Delete account** button starts a verified deletion:

1. Confirm the dialog with your password.
2. BudgetBuddy sends a final confirmation email to your address.
3. Open the link in that email to complete the deletion.

> **Warning:** Account deletion permanently removes your data. Export anything you want to keep first. See [Export and import data](/users/data-management).

## Reports

Under **Settings → Reports** / **Berichte** you can opt in to a monthly email report. The report covers the last completed calendar month in your profile time zone and is attached as an Excel workbook (`.xlsx`). Reports are disabled by default and require a verified email address. When the consent version changes, delivery pauses and the checkbox appears unchecked. Read the updated text and check the box again to resume.

- The monthly email contains the localized workbook and no financial data in its subject or body.
- The workbook contains the sheets `Overview` / `Übersicht`, `Transactions` / `Transaktionen`, `Recurring payments` / `Wiederkehrende Zahlungen`, `Budgets`, `Categories` / `Kategorien`, `Payment methods` / `Zahlungsmethoden`, and `Read me` / `Anleitung`.
- Report labels, dates, and currency follow your language, time zone, and currency preferences.
- The settings page shows the latest delivery status and the time of the last successful delivery. Disabling reports cancels pending deliveries. Emails already handed to the provider cannot be recalled.
- Use **Unsubscribe** in a supported mail client to stop reports without signing in. The link in the message opens **Settings → Reports**. Treat the workbook as sensitive when forwarding or sharing email.
- A report is sent at most once per user, month, and content version. If the data for the evaluated month changes during the month, an updated report is sent; a forced redelivery sends one additional report.
- Attachment files and signed URLs are not included in the workbook.

## Related pages

- [API keys](/users/api-keys)
- [Export and import data](/users/data-management)
