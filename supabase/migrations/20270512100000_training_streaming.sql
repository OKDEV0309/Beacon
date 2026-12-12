-- Training videos streamed (Dec 2026: the single MP4 was slow to start and heavy on a slow connection): each video
-- also kept as HLS, short pieces at 480p, 720p and 1080p, so the player starts at once and picks the size the
-- connection and the screen can take.
--
--   training_videos.stream_path   streams/<uuid>/master.m3u8, beside it each size's list (480.m3u8…) and its
--                                 pieces (480_000.ts…); null until scripts/stream-training.mjs has made them (the
--                                 MP4 plays meanwhile)
--   storage 'training'            takes the lists and pieces too
--
-- Safe to run more than once.

alter table public.training_videos add column if not exists stream_path text
  check (stream_path is null or stream_path ~ '^streams/[0-9a-f-]{36}/master\.m3u8$');

update storage.buckets
   set allowed_mime_types = (select array_agg(distinct t order by t)
                               from unnest(coalesce(allowed_mime_types, '{}') || array['application/vnd.apple.mpegurl', 'video/mp2t']) t)
 where id = 'training';

/** Whether a file in 'training' is the signed-in person's to see: a video's, its thumbnail's or its stream's. */
create or replace function public.training_file_visible(p_path text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_admin() or exists (
    select 1 from public.training_videos v
     where (v.video_path = p_path or v.thumbnail_path = p_path
            or (v.stream_path is not null and left(p_path, length(v.stream_path) - length('master.m3u8')) = left(v.stream_path, length(v.stream_path) - length('master.m3u8'))))
       and v.published and public.app_role() = any (v.audiences))
$$;
revoke execute on function public.training_file_visible(text) from public, anon;
grant execute on function public.training_file_visible(text) to authenticated;
