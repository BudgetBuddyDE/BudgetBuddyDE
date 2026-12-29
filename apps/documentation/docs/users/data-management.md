---
title: Export and import data
description: Download a copy of your data or restore it from an archive.
icon: Database
---

Use data management under **Settings** → **Profile** to export your data or import application data. The data management card has **Export** and **Import** views.

## Export

1. Open **Settings** and select the **Profile** tab.
2. In the data management card, select **Export**, then select **Export data**.
3. Select the **Format**: **JSON** or **CSV**.
4. Under **Include**, select one or more data groups:
   - **Auth data** includes your profile, sessions, linked accounts, and API-key metadata. Secrets such as passwords or API-key values are never exported.
   - **Application data** includes **Transactions**, **Recurring payments**, **Budgets**, **Payment methods**, and **Categories**. You can select individual resources.
   - **Attachments** includes uploaded files, attachment metadata, and transaction assignments.
5. Select **Export**.

Each selected main group downloads as its own ZIP archive. The application-data archive contains one file per selected resource and a `manifest.json` file. The manifest describes the schema version, export time, format, resources, and row counts. Exports are rate limited on the backend.

**Important:** To import data later, keep the application-data archive created by the **Application data** export.

## Import

Use **Settings** → **Profile** → **Import** to restore application data from a ZIP archive created by the application export.

1. Select **Import**, then select **Import data**.
2. Select **Choose export archive** and select the ZIP archive.
3. Select **Preview files**. Review the record counts and the per-resource tables.
4. Select **Import N records** to commit the import. The button shows the number of records that are ready to import.
5. Review **Successful imports** and **Failed imports**. The tables show imported and skipped records, failed records, and failure reasons.
6. Select **Finish** or **Close**.

**Note:** The preview validates the complete archive and does not write data. The commit writes new records in one transaction. After a successful import, the web app refreshes the affected views automatically.

**Note:** Only **application data** can be imported. Auth data and attachments cannot be imported. The backend rejects archives that include attachments.

Additional limitations:

- The upload limit is 20 MB.
- Each resource file can contain up to 10,000 records.
- Records keep their IDs. Existing records with the same ID for your account are skipped. An ID that belongs to another user fails.
- Transactions and recurring payments reference categories and payment methods. Budgets reference categories. Include the referenced resources in the archive or keep them in the target account. Missing references fail with a reference error.
- Review failed records and correct the archive before you retry.

## Recurring-payment execution history

Application-data ZIP archives do **not** contain the internal execution records that prevent duplicate automatic recurring-payment bookings.

- **Import into the same database and account:** Existing execution records stay in place. Deleting and restoring a recurring payment with the same ID and payment content does not reopen dates already executed for that content.
- **Import into a fresh database:** Previously generated transactions can be restored, but no execution history is carried over. The job cannot infer which scheduled dates those transactions fulfilled and may book today's occurrences again. Coordinate the import and job schedule to avoid repeating an already booked day. Missed past dates are not caught up.
- **Full database backup and restore:** Execution records are included and their duplicate protection is preserved at the backup's point in time. Restoring an older backup does not contain executions made after that backup.

Newly created recurring payments with new IDs are independent of previous execution records. Manual extra bookings remain outside automatic duplicate protection in every case. See [Recurring payments](/users/recurring-payments) and [Self-hosting: updating](/self-hosting/updating#recurring-payment-idempotency-cutover).

## Related pages

- [Account](/users/account)
- [Attachments](/users/attachments)
- [Recurring payments](/users/recurring-payments)
