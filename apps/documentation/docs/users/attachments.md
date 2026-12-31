---
title: Attachments
description: Store receipts and other images with your transactions.
icon: Paperclip
---

Attachments store receipts and other images together with a transaction. Files use S3-compatible object storage configured by the operator. Attachments require object storage on self-hosted instances.

## Supported files

| Property         | Value                                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------ |
| Content types    | PNG, JPG/JPEG, WEBP, HEIC, HEIF                                                                              |
| Maximum size     | 20 MB per file                                                                                               |
| Files per upload | 10                                                                                                           |
| Upload request   | 50 MB maximum total size                                                                                     |
| Optimization     | JPEG, PNG, and WebP images larger than 1920 px are downscaled and re-encoded when this reduces the file size |

## Upload and manage

Upload attachments from a transaction:

1. Open **Transactions**.
2. Select the attachment preview or **View attachments** in the transaction row.
3. Click or drag and drop image files into the upload area.

In the **Attachments** dialog, each attachment shows a preview. Select a preview to open the full image. Use the attachment actions to download or delete a file. The dialog loads attachments in batches and offers **Load more attachments** when more files exist.

The transaction table shows up to three attachment previews for a transaction.

The **Attachments** page lists attachment files from all transactions. Use it to view, download, or delete files, and select the load more button to show more attachments. You cannot upload files from this page.

Deleting an attachment deletes the attachment record and the stored file.

> **Limitation:** Deleting a transaction removes its attachment links, but it does not delete the stored files. Delete the attachments on the transaction first if you want to remove them.

## Export

When you export your data, select **Attachments** to download the files with attachment metadata and transaction assignments. The attachments download as a separate ZIP archive. Attachment archives cannot be imported. See [Export and import data](/users/data-management).

## Related pages

- [Transactions](/users/transactions)
- [Export and import data](/users/data-management)
