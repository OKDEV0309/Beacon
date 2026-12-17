-- The phone says it can take calls straight to the database (Dec 2026: the hosting plan's CPU; "find more way").
--
-- A browser registered with Twilio is counted in (phone_presence, which the voice webhook rings: those seen in the
-- last 12 minutes). It said so through the app's server (POST /api/phone/token) with every new calling token, every
-- 10 minutes, all day, from every open phone, a background tab's too. Now it says so here, every few minutes, without
-- the app's server; the calling token lasts an hour. The server's way stays, for a page opened before.
--
-- phone_here(): the signed-in person counted in now, when they may take calls (an active administrator, account
-- manager or agent: lib/server/twilio.js CALLS_ROLES). Written at most once a minute.
--
-- Safe to run more than once.

create or replace function public.phone_here()
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_me bigint;
begin
  select u.id into v_me from public.users u
   where u.id = public.app_user_id() and u.status = 'active' and u.role in ('admin', 'manager', 'agent');
  if v_me is null then
    raise exception 'Calls in aren''t yours to take' using errcode = '42501';
  end if;
  insert into public.phone_presence (user_id, seen_at) values (v_me, now())
  on conflict (user_id) do update set seen_at = excluded.seen_at
   where public.phone_presence.seen_at < now() - interval '1 minute';
end $$;
revoke execute on function public.phone_here() from public, anon;
grant execute on function public.phone_here() to authenticated;

notify pgrst, 'reload schema';
