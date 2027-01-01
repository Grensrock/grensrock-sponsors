-- ============================================================
-- 0031 — a held agreement mail knows who prepared it
-- ============================================================
-- Mails the team writes now go out from the writer's own address
-- (lib/email/gmail.ts). For an agreement mail held until an admin approves
-- the benefits (0026), the writer is not the admin whose approval sends it,
-- so the mail has to remember who it was.
--
-- The app cannot be the one to note that: whoever may change an agreement
-- may write pending_mail directly, and could put a colleague's id in it to
-- have a mail go out in their name. So the database writes it, over
-- whatever was sent along.
--
-- A mail held before this has no heldById, and goes out as the admin who
-- approves it.
-- ============================================================

create or replace function stamp_pending_mail()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- Only a write to the mail itself: saving the agreement's notes does not
  -- make someone its writer. The service role (no auth.uid()) is trusted.
  if new.pending_mail is null or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' or new.pending_mail is distinct from old.pending_mail then
    new.pending_mail := new.pending_mail || jsonb_build_object('heldById', auth.uid());
  end if;
  return new;
end;
$$;

create trigger deals_stamp_pending_mail
  before insert or update on deals
  for each row execute function stamp_pending_mail();
