import { ATTACHMENT_BUCKET, type StoredAttachment } from "@/lib/email/attachments";
import { supabase } from "@/lib/supabase/client";

/* Files for a mail to the selected sponsors: uploaded once when the sending
   starts, removed when it ends. */

const bucket = () => supabase.storage.from(ATTACHMENT_BUCKET);

const DAY = 24 * 60 * 60 * 1000;

/** What an earlier mail left behind, because the page was closed while sending.
    Only after a day: another tab may be sending right now. */
async function removeLeftovers(folder: string) {
  const { data } = await bucket().list(folder, { limit: 1000 });
  const old = (data || []).filter((o) => Date.now() - Date.parse(o.created_at || "") > DAY);
  if (old.length) await bucket().remove(old.map((o) => `${folder}/${o.name}`));
}

/** Throws when one of them didn't arrive; none of them is then kept. */
export async function uploadAttachments(files: File[]): Promise<StoredAttachment[]> {
  if (files.length === 0) return [];
  const { data } = await supabase.auth.getSession();
  const folder = data.session?.user.id;
  if (!folder) throw new Error("Not signed in.");
  await removeLeftovers(folder);

  const stored: StoredAttachment[] = [];
  for (const file of files) {
    /* The name travels separately: a path can't hold every character. */
    const path = `${folder}/${crypto.randomUUID()}`;
    const { error } = await bucket().upload(path, file, { contentType: file.type || undefined });
    if (error) {
      await removeAttachments(stored);
      throw new Error(`${file.name}: ${error.message}`);
    }
    stored.push({ path, name: file.name });
  }
  return stored;
}

/** Never throws: what stays behind is removed before a later upload. */
export async function removeAttachments(stored: StoredAttachment[]): Promise<void> {
  if (stored.length) await bucket().remove(stored.map((a) => a.path));
}
