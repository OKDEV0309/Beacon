-- Who's online in the chat, and when the others were last on ("4h ago") (Dec 2026: "can you display in green mark
-- badged who is online and also show like '4h ago'").
--
-- user_seen: when each person last had Lighthouse open in front of them. The browser says so itself, straight to the
-- database (i_am_here(), not through the app's server, so it costs the hosting plan nothing): on opening, every two
-- minutes while the page is in sight, and on coming back to it. A row of its own, not a column on users, so the users
-- table's own triggers (updated_at, the guard) aren't run every two minutes for everyone.
-- Online: seen in the last five minutes (said by the page, from seen_at).
--
-- seen_of(ids): those people's seen_at. Signature's people see everyone's; a client sees only Signature's people's
-- (never another client's, nor its own agents').
--
-- Safe to run more than once.

create table if not exists public.user_seen (
  user_id bigint primary key references public.users(id) on delete cascade,
  seen_at timestamptz not null default now()
);
alter table public.user_seen enable row level security;
-- No policies: only through the two functions below.
revoke all on public.user_seen from anon, authenticated;

-- To begin with, from what's known already (the last 90 days' activity: sign-ins and actions).
insert into public.user_seen (user_id, seen_at)
select a.user_id, max(a.created_at)
  from public.activity_log a
  join public.users u on u.id = a.user_id
 where a.created_at > now() - interval '90 days'
 group by a.user_id
on conflict (user_id) do update set seen_at = greatest(public.user_seen.seen_at, excluded.seen_at);

/** I'm here: the signed-in person's seen_at now (written at most once a minute). */
create or replace function public.i_am_here()
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint := public.app_user_id();
begin
  if v_me is null then
    return;
  end if;
  insert into public.user_seen (user_id, seen_at) values (v_me, now())
  on conflict (user_id) do update set seen_at = excluded.seen_at
   where public.user_seen.seen_at < now() - interval '1 minute';
end $$;
revoke execute on function public.i_am_here() from public, anon;
grant execute on function public.i_am_here() to authenticated;

/** When these people were last on: { user_id, seen_at } for the ones the caller may know of. */
create or replace function public.seen_of(p_ids bigint[])
returns table (user_id bigint, seen_at timestamptz)
language sql stable security definer set search_path = public as $$
  select s.user_id, s.seen_at
    from public.user_seen s
    join public.users u on u.id = s.user_id
   where s.user_id = any (p_ids[1:500])
     and public.app_user_id() is not null
     and (public.app_role() is distinct from 'client' or u.role <> 'client');
$$;
revoke execute on function public.seen_of(bigint[]) from public, anon;
grant execute on function public.seen_of(bigint[]) to authenticated;

notify pgrst, 'reload schema';
