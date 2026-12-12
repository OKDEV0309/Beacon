-- Training (Sean, Dec 2026: "short videos that are archived by category available in the system - a place they can go
-- to watch how to use different features like a FAQ or training section… easy for new hires and clients that bring on
-- new agents"): how-to videos by category, each for the roles it's made for. Administrators add, change and remove them.
--
--   training_videos          a video: title, category, summary, who it's for (client, manager, agent), its file and
--                            thumbnail in storage, its length, its place in the list (categories in the order of
--                            their first video), and whether it's shown yet (a hidden one: administrators only)
--   training_reorder(items)  an administrator's new order, dragged into place: [{ id, category }] first to last
--   storage 'training'       videos/<uuid>/<name> and thumbs/<uuid>/<name>; private, 50 MB a file
--
-- Safe to run more than once.

create table if not exists public.training_videos (
  id             bigint generated always as identity primary key,
  title          text not null check (length(btrim(title)) between 1 and 120),
  category       text not null check (length(btrim(category)) between 1 and 60),
  summary        text check (summary is null or length(summary) <= 2000),
  audiences      text[] not null default array['client']::text[]
                 check (cardinality(audiences) >= 1 and audiences <@ array['client', 'manager', 'agent']::text[]),
  video_path     text not null,
  thumbnail_path text,
  seconds        integer check (seconds is null or seconds >= 0),
  sort_order     integer not null default 0,
  created_by     bigint references public.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.training_videos add column if not exists published boolean not null default true;
drop index if exists public.training_videos_category;
create index if not exists training_videos_order on public.training_videos (sort_order, id);

alter table public.training_videos enable row level security;
grant select, insert, update, delete on public.training_videos to authenticated;
-- Scripts (scripts/upload-training.mjs) use the service role.
grant all on public.training_videos to service_role;
revoke all on public.training_videos from anon;

-- Seen by the roles it's for once it's shown; administrators see every one.
drop policy if exists training_videos_read on public.training_videos;
create policy training_videos_read on public.training_videos for select to authenticated
  using (public.is_admin() or (published and public.app_role() = any (audiences)));
drop policy if exists training_videos_write on public.training_videos;
create policy training_videos_write on public.training_videos for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

create or replace function public.training_videos_touch()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then new.created_by := coalesce(new.created_by, public.app_user_id()); end if;
  return new;
end $$;
drop trigger if exists training_videos_touch on public.training_videos;
create trigger training_videos_touch before insert or update on public.training_videos
  for each row execute function public.training_videos_touch();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('training', 'training', false, 52428800, array['video/mp4', 'video/webm', 'image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

/** Whether a file in 'training' is the signed-in person's to see: a video's or thumbnail of one they're shown. */
create or replace function public.training_file_visible(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.training_videos v
     where (v.video_path = p_path or v.thumbnail_path = p_path) and v.published and public.app_role() = any (v.audiences))
$$;
revoke execute on function public.training_file_visible(text) from public, anon;
grant execute on function public.training_file_visible(text) to authenticated;

drop policy if exists training_files_read on storage.objects;
create policy training_files_read on storage.objects for select to authenticated
  using (bucket_id = 'training' and public.training_file_visible(name));
drop policy if exists training_files_insert on storage.objects;
create policy training_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'training' and public.is_admin());
drop policy if exists training_files_update on storage.objects;
create policy training_files_update on storage.objects for update to authenticated
  using (bucket_id = 'training' and public.is_admin());
drop policy if exists training_files_delete on storage.objects;
create policy training_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'training' and public.is_admin());

/**
 * An administrator's new order (Sean, Dec 2026: dragged into place): `p_items` [{ id, category }], first to last.
 * Each video takes its place, and the category it was dropped in (or renamed to). Returns how many moved.
 */
create or replace function public.training_reorder(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_n integer;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can arrange the training videos' using errcode = '42501';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'The order is a list of videos' using errcode = '22023';
  end if;
  update public.training_videos v
     set sort_order = e.ord::integer * 10,
         category = coalesce(nullif(btrim(e.item ->> 'category'), ''), v.category)
    from jsonb_array_elements(p_items) with ordinality as e(item, ord)
   where v.id = (e.item ->> 'id')::bigint;
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke execute on function public.training_reorder(jsonb) from public, anon;
grant execute on function public.training_reorder(jsonb) to authenticated;

notify pgrst, 'reload schema';
