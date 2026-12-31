---
title: Account
description: Manage your profile, preferences, linked accounts, sessions, and deletion.
icon: UserRound
---

Open **Settings** from the profile menu in the header. The settings page has two tabs: **Profile** and **API & MCP**. The **Profile** tab contains your profile, preferences, linked accounts, sessions, data management, and app information.

The profile header shows your avatar, name, and email address. BudgetBuddyDE generates the avatar from your user ID, unless a linked social provider supplies an image.

**Limitation:** You cannot upload a custom avatar in the web app.

## Profile

The **Profile** card shows your read-only **UUID**, **Name**, and **E-Mail**. Select **Edit** to make the fields editable. Select **Save changes** to save or **Discard** to discard your changes.

- To change your email address, enter the new address and select **Save changes**. BudgetBuddyDE sends a confirmation link to your current email address. The change takes effect after you open the link.
- If your email address is not verified, the card shows a warning with **Verify email**. Select **Verify email** to resend the verification email.

## Preferences

The **Preferences** card controls the web app language and currency.

1. Select **Edit**.
2. Select **Language**: **English (United States)** or **German (Germany)**.
3. Select **Currency**: **Euro (EUR)** or **US dollar (USD)**.
4. Select **Save preferences**, or select **Discard** to cancel.

## Linked accounts

The **Linked accounts** card lists the sign-in providers linked to your account. Use **Unlink account** to remove a linked GitHub or Google account. At least one sign-in method must remain linked. You cannot unlink the last sign-in method.

## Sessions

The **User Sessions** card lists all active sessions with **IP**, **User Agent**, **Created at**, and **Expires at**. Use **Revoke session** on a session to end it. Use **Revoke all sessions** to revoke every active session for your account.

Revoke sessions if you lose a device or suspect misuse.

## Password

The web app has no separate change-password form. Use **Forgot password?** on the sign-in page to receive a reset link. Resetting your password revokes all existing sessions.

## Delete account

The **Delete account** button starts a verified deletion:

1. In the **Attention** dialog, enter your password to confirm.
2. Select **Yes, confirm deletion!**.
3. BudgetBuddyDE sends a final confirmation email to your address.
4. Open the link in that email to complete the deletion.

> **Warning:** Account deletion permanently removes your account and database data. Export anything you want to keep first. Attachment files in object storage are not deleted automatically. Delete attachments you want to remove before you delete your account. See [Export and import data](/users/data-management).

## Reports

Open **Reports** and choose **Enable reports**. This unlocks your archive without subscribing you to email. Pick any past month or the current month in your profile time zone. The current month includes all recorded transactions for that month, including future dates. Generation runs in the background, so you can leave the page. The report uses the data available when processing starts.

Download an Excel workbook from the month’s version history. Each version retains its original totals. Changes to transactions, recurring executions, current budgets, names, language, currency or time zone can produce a new version. Identical content reuses an existing file, even if a newer version exists. Earlier emails sent before archiving began have no historical download.

Choose **Also send this report by email** for a single delivery to your verified account address. This also works for an existing version. Under **Settings → Reports** you can separately subscribe to monthly reports for the last completed calendar month. A monthly email can reuse an existing archive file. When the consent version changes, delivery pauses until you opt in again.

Turning off reports cancels the subscription and hides the archive. Enabling reports again restores access to the saved files without resubscribing. Turning off email alone keeps the archive available.

- The monthly email contains the localized workbook and no financial data in its subject or body.
- The workbook contains the sheets `Overview` / `Übersicht`, `Transactions` / `Transaktionen`, `Recurring payments` / `Wiederkehrende Zahlungen`, `Budgets`, `Categories` / `Kategorien`, `Payment methods` / `Zahlungsmethoden`, and `Read me` / `Anleitung`.
- Report labels, dates, and currency follow your language, time zone, and currency preferences.
- The settings page shows the latest delivery status and the time of the last successful delivery. Disabling reports cancels pending deliveries. Emails already handed to the provider cannot be recalled.
- Use **Unsubscribe** in a supported mail client to stop reports without signing in. The link in the message opens **Settings → Reports**. Treat the workbook as sensitive when forwarding or sharing email.
- An automatic report is sent at most once per user, month, and content version. If the data for the evaluated month changes during the month, an updated report is sent; a forced redelivery sends one additional report.
- Attachment files and signed URLs are not included in the workbook.

## Related pages

- [API keys and MCP](/users/api-keys)
- [Export and import data](/users/data-management)
