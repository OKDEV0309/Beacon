-- Chat: deleting and marking read (Sean, Dec 2026: Jen asked "if there's a way to delete messages from Chat and how
-- to mark 'read'. Some stay showing a 1 … if you haven't replied to the chat, but did open it").
--
--   chat_delete_message(id)        a message I sent, in a conversation, deleted for both of us: "Message deleted" in
--                                  its place (notifications.unsent_at)
--   chat_group_delete_message(id)  the same in a group (chat_group_messages.deleted_at)
--   chat_clear(person | group)     a conversation's or a group's history cleared from my own chat only (the others
--                                  keep theirs): chat_cleared, chat_group_members.cleared_id; what was unread in it, read
--   chat_mark_all_read()           every conversation and group read, whatever it is (a message from someone whose
--                                  account has gone, which couldn't be opened to read it, kept the 1 on the chat button)
--
-- chat_with() now opens a conversation with someone whose account has gone, to read it, and the chat's functions leave
-- out what was cleared and say what was deleted. Safe to run more than once.

alter table public.notifications add column if not exists unsent_at timestamptz;
alter table public.chat_group_messages add column if not exists deleted_at timestamptz;
alter table public.chat_group_members add column if not exists cleared_id bigint not null default 0;

create table if not exists public.chat_cleared (
  user_id     bigint not null references public.users(id) on delete cascade,
  person_id   bigint not null references public.users(id) on delete cascade,
  cleared_id  bigint not null,
  primary key (user_id, person_id)
);
alter table public.chat_cleared enable row level security;
-- Read and written only by the chat's functions (security definer).
revoke all on public.chat_cleared from anon, authenticated;
grant all on public.chat_cleared to service_role;

-- Up to where my conversation with someone is cleared (0: not cleared).
create or replace function public.chat_cleared_id(p_me bigint, p_person bigint)
returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce((select c.cleared_id from public.chat_cleared c where c.user_id = p_me and c.person_id = p_person), 0);
$$;
revoke execute on function public.chat_cleared_id(bigint, bigint) from public, anon, authenticated;

create or replace function public.message_json(m public.notifications, p_me bigint)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', m.id, 'mine', m.sender_id = p_me, 'title', m.title, 'body', m.body, 'link', m.link, 'reply_to', m.reply_to,
    'read_at', m.read_at, 'created_at', m.created_at, 'quote_id', m.quote_id, 'attachment', m.attachment,
    'deleted', m.unsent_at is not null,
    'quote', (select jsonb_build_object('id', q.id, 'mine', q.sender_id = p_me, 'body', q.body, 'title', q.title, 'kind', q.attachment ->> 'kind')
                from public.notifications q where q.id = m.quote_id),
    'reactions', coalesce((select jsonb_agg(jsonb_build_object('emoji', r.emoji, 'user_id', r.user_id) order by r.created_at)
                             from public.message_reactions r where r.message_id = m.id), '[]'::jsonb))
$$;

create or replace function public.chat_conversations(p_limit integer default 50)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if v_me is null then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(c order by (c -> 'last' ->> 'created_at') desc)
      from (
        select jsonb_build_object(
                 'person', jsonb_build_object(
                    'id', u.id,
                    'name', coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user'),
                    'role', u.role,
                    'active', u.status = 'active' and u.deleted_at is null),
                 'last', jsonb_build_object('body', coalesce(nullif(l.body, ''), l.title), 'created_at', l.created_at, 'mine', l.sender_id = v_me),
                 'unread', (select count(*) from public.notifications r
                             where r.user_id = v_me and r.sender_id = p.other and r.kind = 'message' and r.read_at is null),
                 'anchor', (select max(a.id) from public.notifications a
                             where a.user_id = v_me and a.sender_id = p.other and a.kind = 'message')) as c
          from (
            select case when m.user_id = v_me then m.sender_id else m.user_id end as other, max(m.id) as last_id
              from public.notifications m
             where m.kind = 'message' and m.sender_id is not null
               and (m.user_id = v_me or m.sender_id = v_me)
               and m.user_id <> m.sender_id
               -- Not what I cleared.
               and m.id > public.chat_cleared_id(v_me, case when m.user_id = v_me then m.sender_id else m.user_id end)
             group by 1
             order by 2 desc
             limit least(greatest(coalesce(p_limit, 50), 1), 200)
          ) p
          join public.notifications l on l.id = p.last_id
          join public.users u on u.id = p.other
      ) x
  ), '[]'::jsonb);
end $$;

create or replace function public.chat_with(p_person bigint, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_me      bigint := public.app_user_id();
  v_limit   int := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_person  jsonb;
  v_anchor  public.notifications;
  v_cleared bigint;
begin
  if v_me is null or p_person is null or p_person = v_me then
    return null;
  end if;
  -- Someone whose account has gone too: their messages are still there to read (and to mark read).
  select jsonb_build_object(
           'id', u.id,
           'name', coalesce(nullif(concat_ws(' ', u.first_name, u.last_name), ''), 'Lighthouse user'),
           'role', u.role,
           'active', u.status = 'active' and u.deleted_at is null)
    into v_person
    from public.users u where u.id = p_person;
  if v_person is null then
    return null;
  end if;
  v_cleared := public.chat_cleared_id(v_me, p_person);
  select * into v_anchor from public.notifications a
   where a.user_id = v_me and a.sender_id = p_person and a.kind = 'message'
   order by a.id desc limit 1;

  return jsonb_build_object(
    'person', v_person,
    'anchor', v_anchor.id,
    'anchor_unread', v_anchor.id is not null and v_anchor.read_at is null,
    'messages', coalesce((
      select jsonb_agg(public.message_json(t, v_me) order by t.created_at, t.id)
        from (select m.* from public.notifications m
               where m.kind = 'message' and m.id > v_cleared
                 and ((m.user_id = v_me and m.sender_id = p_person) or (m.user_id = p_person and m.sender_id = v_me))
               order by m.created_at desc, m.id desc
               limit v_limit) t), '[]'::jsonb));
end $$;

create or replace function public.chat_group_open(p_group bigint, p_after bigint default 0)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_me      bigint := public.app_user_id();
  v_msgs    jsonb;
  v_max     bigint;
  v_cleared bigint;
begin
  select m.cleared_id into v_cleared from public.chat_group_members m where m.group_id = p_group and m.user_id = v_me;
  if v_me is null or v_cleared is null then
    return null;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'body', t.body, 'attachment', t.attachment, 'created_at', t.created_at, 'mine', t.sender_id = v_me,
           'deleted', t.deleted_at is not null,
           'sender', jsonb_build_object('id', t.sender_id, 'name', case when u.id is null then 'Someone who left' else public.chat_name(u) end))
           order by t.id), '[]'::jsonb),
         max(t.id)
    into v_msgs, v_max
    from (select m.* from public.chat_group_messages m
           where m.group_id = p_group and m.id > greatest(coalesce(p_after, 0), v_cleared)
           order by m.id desc limit 300) t
    left join public.users u on u.id = t.sender_id;
  if v_max is not null then
    update public.chat_group_members set last_read_id = v_max
     where group_id = p_group and user_id = v_me and last_read_id < v_max;
  end if;
  return jsonb_build_object(
    'group', (select jsonb_build_object('id', g.id, 'name', g.name,
                       'mayAdd', (g.created_by = v_me or public.app_role() = 'admin') and public.is_manager())
                from public.chat_groups g where g.id = p_group),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'name', public.chat_name(u), 'active', u.status = 'active')
                                order by u.first_name, u.last_name), '[]'::jsonb)
                  from public.chat_group_members m join public.users u on u.id = m.user_id
                 where m.group_id = p_group and u.deleted_at is null),
    'messages', v_msgs);
end $$;

create or replace function public.chat_groups()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'group', jsonb_build_object('id', g.id, 'name', g.name,
                      'members', (select count(*) from public.chat_group_members x where x.group_id = g.id)),
           'last', (select jsonb_build_object('body', case when l.deleted_at is not null then 'Message deleted'
                                                else coalesce(nullif(l.body, ''),
                                                  case when l.attachment ->> 'kind' = 'file' then '📎 ' || (l.attachment ->> 'name') else 'GIF' end) end,
                             'created_at', l.created_at, 'mine', l.sender_id = me.id,
                             'sender', (select split_part(public.chat_name(u), ' ', 1) from public.users u where u.id = l.sender_id))
                      from public.chat_group_messages l where l.group_id = g.id and l.id > m.cleared_id order by l.id desc limit 1),
           'created_at', g.created_at,
           'unread', (select count(*) from public.chat_group_messages r
                       where r.group_id = g.id and r.id > m.last_read_id and r.sender_id is distinct from me.id))
           order by g.last_at desc), '[]'::jsonb)
    from (select public.app_user_id() as id) me
    join public.chat_group_members m on m.user_id = me.id
    join public.chat_groups g on g.id = m.group_id;
$$;

/** A message I sent, deleted for us both: "Message deleted" in its place, its file and reactions gone. */
create or replace function public.chat_delete_message(p_id bigint)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  update public.notifications
     set title = 'Message deleted', body = '', attachment = null, link = null, unsent_at = now(),
         read_at = coalesce(read_at, now())
   where id = p_id and kind = 'message' and sender_id = v_me and v_me is not null and unsent_at is null;
  if not found then
    raise exception 'Only a message you sent can be deleted' using errcode = '42501';
  end if;
  delete from public.message_reactions where message_id = p_id;
  return true;
end $$;

/** A message I sent in a group, deleted for everyone in it. */
create or replace function public.chat_group_delete_message(p_id bigint)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  update public.chat_group_messages
     set body = 'Message deleted', attachment = null, deleted_at = now()
   where id = p_id and sender_id = v_me and v_me is not null and deleted_at is null;
  if not found then
    raise exception 'Only a message you sent can be deleted' using errcode = '42501';
  end if;
  return true;
end $$;

/** A conversation (`p_person`) or a group (`p_group`) cleared from my own chat; the others keep theirs. */
create or replace function public.chat_clear(p_person bigint default null, p_group bigint default null)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_me  bigint := public.app_user_id();
  v_max bigint;
begin
  if v_me is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if p_group is not null then
    select max(id) into v_max from public.chat_group_messages where group_id = p_group;
    update public.chat_group_members set cleared_id = coalesce(v_max, 0), last_read_id = greatest(last_read_id, coalesce(v_max, 0))
     where group_id = p_group and user_id = v_me;
    if not found then
      raise exception 'That group is not yours' using errcode = '42501';
    end if;
    return true;
  end if;
  if p_person is null or p_person = v_me then
    raise exception 'Pick a conversation' using errcode = '22023';
  end if;
  select max(id) into v_max from public.notifications m
   where m.kind = 'message' and ((m.user_id = v_me and m.sender_id = p_person) or (m.user_id = p_person and m.sender_id = v_me));
  if v_max is null then
    return true;
  end if;
  insert into public.chat_cleared (user_id, person_id, cleared_id) values (v_me, p_person, v_max)
  on conflict (user_id, person_id) do update set cleared_id = greatest(public.chat_cleared.cleared_id, excluded.cleared_id);
  update public.notifications set read_at = now()
   where user_id = v_me and sender_id = p_person and kind = 'message' and read_at is null;
  return true;
end $$;

/** Every conversation and group read. Returns how many were unread. */
create or replace function public.chat_mark_all_read()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
  v_n  integer := 0;
  v_g  integer := 0;
begin
  if v_me is null then
    return 0;
  end if;
  update public.notifications set read_at = now() where user_id = v_me and kind = 'message' and read_at is null;
  get diagnostics v_n = row_count;
  update public.chat_group_members m
     set last_read_id = x.max_id
    from (select group_id, max(id) as max_id from public.chat_group_messages group by group_id) x
   where m.user_id = v_me and x.group_id = m.group_id and m.last_read_id < x.max_id;
  get diagnostics v_g = row_count;
  return v_n + v_g;
end $$;

revoke execute on function public.chat_delete_message(bigint) from public, anon;
revoke execute on function public.chat_group_delete_message(bigint) from public, anon;
revoke execute on function public.chat_clear(bigint, bigint) from public, anon;
revoke execute on function public.chat_mark_all_read() from public, anon;
grant execute on function public.chat_delete_message(bigint) to authenticated;
grant execute on function public.chat_group_delete_message(bigint) to authenticated;
grant execute on function public.chat_clear(bigint, bigint) to authenticated;
grant execute on function public.chat_mark_all_read() to authenticated;

notify pgrst, 'reload schema';
