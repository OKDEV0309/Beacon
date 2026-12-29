-- Scratchpad (Sean, Dec 2026: "a feature for the callers like a notepad … The managers take notes from their calls
-- with pen/paper using scratchpads now"): each person's own pages of notes, typed or drawn (a pen, a finger, the
-- mouse), opened from the top bar by the phone and kept open from one screen to the next.
--
--   scratchpad_pages   one page: what was typed (body) and what was drawn (ink: strokes of points), in the order the
--                      person keeps them (position). Theirs alone: nobody else reads them, administrators included.
--
-- Safe to run again.

create table if not exists public.scratchpad_pages (
  id          bigint generated always as identity primary key,
  user_id     bigint not null references public.users(id) on delete cascade,
  position    integer not null default 0,
  body        text not null default '' check (length(body) <= 100000),
  -- [{ "c": colour, "w": width, "p": [[x, y], …] }, …], in the page's own pixels.
  ink         jsonb not null default '[]'::jsonb check (jsonb_typeof(ink) = 'array' and octet_length(ink::text) <= 2000000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists scratchpad_pages_user on public.scratchpad_pages (user_id, position);

-- Always the signed-in person's own, and stamped when changed.
create or replace function public.tg_scratchpad_pages_own()
returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user = 'authenticated' then
    new.user_id := public.app_user_id();
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists scratchpad_pages_own on public.scratchpad_pages;
create trigger scratchpad_pages_own
  before insert or update on public.scratchpad_pages
  for each row execute function public.tg_scratchpad_pages_own();

alter table public.scratchpad_pages enable row level security;
drop policy if exists scratchpad_pages_own on public.scratchpad_pages;
create policy scratchpad_pages_own on public.scratchpad_pages
  for all to authenticated
  using (user_id = (select public.app_user_id()))
  with check (user_id = (select public.app_user_id()));

grant select, insert, update, delete on public.scratchpad_pages to authenticated;
grant all on public.scratchpad_pages to service_role;
