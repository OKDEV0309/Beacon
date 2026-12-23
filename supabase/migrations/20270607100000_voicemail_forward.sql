-- Voicemails forwarded in Lighthouse (Sean, Dec 2026: "I just received a voicemail for Jen. Need a way to forward
-- notifications and voicemails to other managers, admins, clients, & agents"), and the general voicemail's
-- transcript.
--
-- 1. phone_voicemail_forward(sid, users, note): an administrator or manager passes on a voicemail they were left
--    (its notice is theirs): each person picked gets the same notice, from them, with "Forwarded by <name>[: note]"
--    before its transcript, and may play it (phone_voicemail_access). Only to people they may message
--    (getMessageRecipients: an administrator anyone; a manager the administrators, the managers, and the people
--    on their projects). The number sent to.
-- 2. phone_voicemail_transcript: the general voicemail's notice too ("General voicemail from …"; it matched only
--    "Voicemail from …", so a general voicemail never had its words).
--
-- Safe to run again.

create or replace function public.phone_voicemail_transcript(p_recording text, p_text text)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer;
begin
  if p_recording !~ '^RE[0-9a-fA-F]{32}$' or nullif(btrim(p_text), '') is null then
    return 0;
  end if;
  update public.notifications
     set body = left(body || E'\nTranscript: ' || btrim(p_text), 6000)
   where kind = 'system'
     and title ~ '^(General v|V)oicemail from '
     and strpos(body, '/api/phone/recordings/' || p_recording) > 0
     and strpos(body, E'\nTranscript: ') = 0;
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.phone_voicemail_forward(p_sid text, p_users bigint[], p_note text default null)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_name  text;
  n       public.notifications;
  v_reach bigint[];
  v_to    bigint[];
  v_note  text := nullif(btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), '');
  v_line  text;
  v_body  text;
  v_at    integer;
begin
  if v_me is null or not public.is_manager() then
    raise exception 'Only administrators and managers forward voicemails' using errcode = '42501';
  end if;
  if coalesce(p_sid, '') !~ '^RE[0-9a-fA-F]{32}$' then
    raise exception 'No such voicemail' using errcode = '22023';
  end if;
  -- Their own notice of it: what they were left (or were forwarded) is theirs to pass on.
  select * into n from public.notifications
   where user_id = v_me and kind = 'system' and title ~ '^(General v|V)oicemail from '
     and strpos(body, '/api/phone/recordings/' || p_sid) > 0
   order by id limit 1;
  if not found then
    raise exception 'That voicemail isn''t yours to forward' using errcode = '42501';
  end if;

  -- Who they may message (as getMessageRecipients).
  if public.is_admin() then
    v_reach := array(select id from public.users where status = 'active' and deleted_at is null);
  else
    v_reach := array(
      select id from public.users where status = 'active' and deleted_at is null and role in ('admin', 'manager')
      union
      select (x)::bigint from jsonb_array_elements(coalesce(public.message_projects(), '[]'::jsonb)) p,
                              jsonb_array_elements_text(coalesce(p -> 'people', '[]'::jsonb)) x);
  end if;
  v_to := array(
    select distinct u.id from public.users u
     where u.id = any(coalesce(p_users, '{}')) and u.id = any(v_reach) and u.id <> v_me
       and u.status = 'active' and u.deleted_at is null);
  if cardinality(v_to) = 0 then
    return 0;
  end if;

  select coalesce(nullif(concat_ws(' ', first_name, last_name), ''), email, 'Lighthouse user') into v_name from public.users where id = v_me;
  v_line := 'Forwarded by ' || v_name || coalesce(': ' || left(v_note, 300), '');
  -- Who passed it on before is replaced; the line goes before the transcript, which stays last.
  v_body := regexp_replace(n.body, E'\\nForwarded by [^\\n]*', '', 'g');
  v_at := strpos(v_body, E'\nTranscript: ');
  v_body := case when v_at > 0 then substr(v_body, 1, v_at - 1) || E'\n' || v_line || substr(v_body, v_at)
                 else v_body || E'\n' || v_line end;

  insert into public.notifications (user_id, sender_id, kind, title, body, link)
  select x, v_me, 'system', n.title, left(v_body, 6000), n.link from unnest(v_to) x;
  insert into public.phone_voicemail_access (recording_sid, user_id)
  select p_sid, x from unnest(v_to) x on conflict do nothing;
  return cardinality(v_to);
end $$;

revoke execute on function public.phone_voicemail_forward(text, bigint[], text) from public, anon;
grant execute on function public.phone_voicemail_forward(text, bigint[], text) to authenticated;

notify pgrst, 'reload schema';
