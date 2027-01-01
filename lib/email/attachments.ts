/* ============================================================
   Files that go along with a mail to the selected sponsors
   ============================================================
   The limits, shared by the modal that picks the files and the route that
   sends them. The files themselves wait in a private bucket while the mails
   go out (lib/api/mail-attachments.ts, 0032_mail_attachments.sql).
   ============================================================ */

export const ATTACHMENT_BUCKET = "mail-attachments";

/** All files of one mail together. Gmail takes 25 MB, but a file grows by a
    third inside a mail, and many a company's mail server stops at 20. */
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

/** A file waiting in the bucket, and the name the sponsor sees on it. */
export interface StoredAttachment {
  path: string;
  name: string;
}

/** "340 KB" or "2.4 MB"; never "0 KB" for a file that has something in it. */
export const fileSize = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${Number((bytes / (1024 * 1024)).toFixed(1))} MB`;
