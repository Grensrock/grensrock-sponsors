-- ============================================================
-- 0032 — attachments on the mail to the selected sponsors
-- ============================================================
-- A request to the server may not carry a file of more than a few MB, and
-- that mail is one request per contact person. So the browser puts the files
-- here once, and the route that sends (app/api/sponsors/send-mail) picks them
-- up for each mail. They are removed once the sending is done.
--
-- Everyone has a folder of their own, mail-attachments/{user id}/{file}, and
-- can't reach anyone else's.
-- ============================================================

-- The same 15 MB as MAX_ATTACHMENT_BYTES in lib/email/attachments.ts.
insert into storage.buckets (id, name, public, file_size_limit)
values ('mail-attachments', 'mail-attachments', false, 15728640)
on conflict (id) do nothing;

create policy "mail-attachments own read" on storage.objects for select
  using (bucket_id = 'mail-attachments' and is_team() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "mail-attachments own write" on storage.objects for insert
  with check (bucket_id = 'mail-attachments' and is_team() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "mail-attachments own delete" on storage.objects for delete
  using (bucket_id = 'mail-attachments' and is_team() and (storage.foldername(name))[1] = auth.uid()::text);
