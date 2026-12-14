-- ---------------------------------------------------------------------------
-- Lighthouse CRM — a manager's or administrator's own calendar, synced with
-- Outlook (Sean, Dec 2026: "setting up calendar sync for managers & admins
-- for their main lighthouse calendar … some might only want outlook to
-- Lighthouse and some might want both"). Each way is turned on by itself:
--
--   Outlook → Lighthouse   personal_calendar_feeds: the private link to their
--                          own calendar (Google, Outlook or iCloud), read by
--                          the server; personal_busy: when they are busy on
--                          it, and nothing else, shown on their main calendar.
--                          Theirs alone: nobody else reads either, an
--                          administrator included.
--   Lighthouse → Outlook   calendar_subscriptions: a private link
--                          (app/api/calendar-feed/[token]) their calendar
--                          subscribes to: the appointments they set or follow
--                          up, and their call-back reminders. A new link ends
--                          the old one; stopping ends it.
--
-- Safe to run more than once.
-- ---------------------------------------------------------------------------

create table if not exists public.personal_calendar_feeds (
  id              bigint generated always as identity primary key,
  user_id         bigint not null unique references public.users(id) on delete cascade,
  url             text not null check (url ~ '^https://' and length(url) <= 1000),
  provider        text not null check (length(provider) <= 40),
  busy_count      int not null default 0,
  last_synced_at  timestamptz,
  last_error      text check (length(last_error) <= 300),
  created_at      timestamptz not null default now()
);

create table if not exists public.personal_busy (
  id          bigint generated always as identity primary key,
  feed_id     bigint not null references public.personal_calendar_feeds(id) on delete cascade,
  user_id     bigint not null references public.users(id) on delete cascade,
  starts_on   date not null,
  ends_on     date not null,
  start_time  time,
  end_time    time,
  check (ends_on >= starts_on and ends_on - starts_on <= 366),
  check ((start_time is null and end_time is null) or (start_time is not null and end_time is not null and end_time > start_time))
);
create index if not exists personal_busy_user on public.personal_busy (user_id, starts_on, ends_on);
create index if not exists personal_busy_feed on public.personal_busy (feed_id);

create table if not exists public.calendar_subscriptions (
  user_id          bigint primary key references public.users(id) on delete cascade,
  token            text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
                     check (token ~ '^[0-9a-f]{64}$'),
  created_at       timestamptz not null default now(),
  last_fetched_at  timestamptz
);

-- Kept as their own: whoever signed in is its owner, and a subscription's link is always made here, never given.
create or replace function public.tg_personal_calendar_own()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' then
    new.user_id := public.app_user_id();
    if tg_table_name = 'calendar_subscriptions' then
      new.token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      new.created_at := now();
      new.last_fetched_at := null;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists personal_calendar_feeds_own on public.personal_calendar_feeds;
create trigger personal_calendar_feeds_own before insert or update on public.personal_calendar_feeds
  for each row execute function public.tg_personal_calendar_own();
drop trigger if exists calendar_subscriptions_own on public.calendar_subscriptions;
create trigger calendar_subscriptions_own before insert or update on public.calendar_subscriptions
  for each row execute function public.tg_personal_calendar_own();

alter table public.personal_calendar_feeds enable row level security;
alter table public.personal_busy enable row level security;
alter table public.calendar_subscriptions enable row level security;

-- One's own, and staff only (managers, administrators, agents): clients connect to a project's calendar instead.
drop policy if exists personal_calendar_feeds_own on public.personal_calendar_feeds;
create policy personal_calendar_feeds_own on public.personal_calendar_feeds
  for all to authenticated
  using (user_id = (select public.app_user_id()))
  with check (user_id = (select public.app_user_id()) and (select public.is_staff()));
drop policy if exists personal_busy_own on public.personal_busy;
create policy personal_busy_own on public.personal_busy
  for select to authenticated
  using (user_id = (select public.app_user_id()));
drop policy if exists calendar_subscriptions_own on public.calendar_subscriptions;
create policy calendar_subscriptions_own on public.calendar_subscriptions
  for all to authenticated
  using (user_id = (select public.app_user_id()))
  with check (user_id = (select public.app_user_id()) and (select public.is_staff()));

do $$
declare t text;
begin
  foreach t in array array['personal_calendar_feeds', 'personal_busy', 'calendar_subscriptions'] loop
    execute format('drop policy if exists mfa_required on public.%I', t);
    execute format('create policy mfa_required on public.%I as restrictive for all to authenticated
      using ((select public.mfa_satisfied())) with check ((select public.mfa_satisfied()))', t);
    execute format('drop policy if exists active_account_required on public.%I', t);
    execute format('create policy active_account_required on public.%I as restrictive for all to authenticated
      using ((select public.app_user_id()) is not null) with check ((select public.app_user_id()) is not null)', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant select, insert, update, delete on public.personal_calendar_feeds to authenticated;
-- The busy times are the server's to write (the service role): read here, never changed.
revoke insert, update, delete on public.personal_busy from authenticated;
grant select on public.personal_busy to authenticated;
grant select, insert, delete on public.calendar_subscriptions to authenticated;
revoke update on public.calendar_subscriptions from authenticated;

-- The subscribe link is read by the server (the service role), with no one signed in: it reads the call-back
-- reminders of the link's owner, which it couldn't before.
grant select on public.reminders to service_role;

notify pgrst, 'reload schema';
