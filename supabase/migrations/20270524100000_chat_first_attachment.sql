-- A GIF, voice message or file as the first message to someone (Dec 2026: "I can't send at first": a chat's first
-- message went out as a direct message, which carries text only, so anything else was refused with "Write them a
-- message first; voice messages, GIFs and files can follow once they reply", even after a first text of one's own).
--
--   chat_send_first(p_to, p_body, p_attachment, p_quote)   to someone who hasn't written to you yet: text, an
--                                                           attachment, or both; as send_notification() allows
--                                                           (an administrator or account manager; a manager to the
--                                                           clients and agents on their own projects, a copy to the
--                                                           administrators), the attachment as a reply's is checked
--
-- Safe to run more than once.

create or replace function public.chat_send_first(p_to bigint, p_body text, p_attachment jsonb default null, p_quote bigint default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me    bigint := public.app_user_id();
  v_admin boolean := public.app_role() = 'admin';
  v_body  text := btrim(coalesce(p_body, ''));
  v_kind  text := p_attachment ->> 'kind';
  v_att   jsonb;
  v_to    public.users;
  v_row   public.notifications;
  v_label text;
begin
  if v_me is null then
    raise exception 'Sign in to send a message' using errcode = '42501';
  end if;
  -- Who may start a conversation, as send_notification() has it.
  if not public.is_manager() then
    raise exception 'Only administrators and account managers can send notifications' using errcode = '42501';
  end if;
  if length(v_body) > 1000 then
    raise exception 'Keep a message under 1,000 characters' using errcode = '22023';
  end if;
  select * into v_to from public.users where id = p_to;
  if not found or v_to.status <> 'active' or v_to.deleted_at is not null then
    raise exception '% can no longer receive messages',
      coalesce(nullif(concat_ws(' ', v_to.first_name, v_to.last_name), ''), 'That person') using errcode = '22023';
  end if;
  if v_to.id = v_me then
    raise exception 'Pick someone else to chat with' using errcode = '22023';
  end if;
  if not v_admin and v_to.role in ('client', 'agent')
     and v_to.id not in (select public.project_people(pa.project_id) from public.project_assignments pa where pa.ae_user_id = v_me) then
    raise exception 'You can message the clients and agents on your own projects only' using errcode = '42501';
  end if;

  -- The attachment, as reply_to_notification() checks it.
  if v_kind = 'voice' then
    if coalesce(p_attachment ->> 'path', '') !~ ('^voice/' || v_me || '/[0-9a-f-]{36}\.(webm|ogg|m4a|mp4|mp3)$')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'chat-voice' and o.name = p_attachment ->> 'path') then
      raise exception 'That voice message didn''t upload. Record it again.' using errcode = '22023';
    end if;
    v_att := jsonb_build_object('kind', 'voice', 'path', p_attachment ->> 'path',
                                'seconds', least(greatest(coalesce((p_attachment ->> 'seconds')::numeric, 0), 0), 120));
  elsif v_kind = 'gif' then
    if length(coalesce(p_attachment ->> 'url', '')) > 500 or length(coalesce(p_attachment ->> 'still', '')) > 500
       or coalesce(p_attachment ->> 'url', '') !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$'
       or (p_attachment ->> 'still' is not null and p_attachment ->> 'still' !~ '^https://(media[0-9]*|i)\.giphy\.com/[A-Za-z0-9/_.?=&-]+$') then
      raise exception 'That GIF can''t be sent' using errcode = '22023';
    end if;
    v_att := jsonb_build_object('kind', 'gif', 'url', p_attachment ->> 'url', 'still', p_attachment ->> 'still',
                                'width', least(greatest(coalesce((p_attachment ->> 'width')::int, 200), 1), 2000),
                                'height', least(greatest(coalesce((p_attachment ->> 'height')::int, 200), 1), 2000),
                                'title', left(coalesce(p_attachment ->> 'title', ''), 140));
  elsif v_kind = 'file' then
    v_att := public.chat_file_attachment(p_attachment);
  elsif p_attachment is not null then
    raise exception 'That can''t be sent' using errcode = '22023';
  end if;
  if length(v_body) = 0 and v_att is null then
    raise exception 'Write a message first' using errcode = '22023';
  end if;

  -- The message it answers: one in this conversation.
  if p_quote is not null and not exists (
       select 1 from public.notifications q
        where q.id = p_quote and q.kind = 'message'
          and ((q.user_id = v_me and q.sender_id = v_to.id) or (q.user_id = v_to.id and q.sender_id = v_me))) then
    raise exception 'That message isn''t in this conversation' using errcode = '22023';
  end if;

  -- A person typing will not hit this; a script sending in a loop will.
  if (select count(*) from public.notifications
       where sender_id = v_me and kind = 'message' and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You are sending messages too quickly. Wait a moment and try again.' using errcode = '54000';
  end if;

  -- With no text, what it is, for the bell and desktop notifications.
  v_label := coalesce(nullif(v_body, ''), case v_kind when 'voice' then '🎤 Voice message' when 'gif' then 'GIF' when 'file' then '📎 ' || (v_att ->> 'name') end);
  insert into public.notifications (user_id, sender_id, batch_id, kind, title, body, quote_id, attachment)
  values (v_to.id, v_me, gen_random_uuid(), 'message', left(v_label, 80), v_label, p_quote, v_att)
  returning * into v_row;

  -- A manager's message to a client or agent: a copy to each administrator, as send_notification() sends.
  if not v_admin and v_to.role in ('client', 'agent') then
    perform public.notify_users(
      array(select u.id from public.users u where u.role = 'admin' and u.status = 'active' and u.id <> v_to.id),
      'message', left('[Copy] ' || v_row.title, 160),
      left('Sent to ' || coalesce(nullif(concat_ws(' ', v_to.first_name, v_to.last_name), ''), v_to.email) || '.'
           || E'\n\n' || v_label, 1000),
      null, null, null);
  end if;

  return public.message_json(v_row, v_me);
end $$;
revoke execute on function public.chat_send_first(bigint, text, jsonb, bigint) from public, anon;
grant execute on function public.chat_send_first(bigint, text, jsonb, bigint) to authenticated;

notify pgrst, 'reload schema';
