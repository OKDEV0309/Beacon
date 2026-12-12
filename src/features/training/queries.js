import "server-only";

/**
 * Training (Sean, Dec 2026): the how-to videos the signed-in person is shown (the database decides: the ones for
 * their role; every one for an administrator), with short-lived links to their files in the private 'training' bucket.
 */

import { createClient } from "@/lib/supabase/server";

const BUCKET = "training";
const COLS = "id, title, category, summary, audiences, video_path, thumbnail_path, seconds, sort_order, published, created_at";
// A link lasts long enough to watch the longest video with time to spare.
const LINK_SECONDS = 4 * 3600;

const shape = (v, urls = {}) => ({
  id: v.id,
  title: v.title,
  category: v.category,
  summary: v.summary ?? "",
  audiences: v.audiences ?? [],
  seconds: v.seconds ?? null,
  sortOrder: v.sort_order ?? 0,
  published: v.published !== false,
  videoPath: v.video_path,
  thumbnailPath: v.thumbnail_path ?? null,
  thumbnail: v.thumbnail_path ? urls[v.thumbnail_path] ?? null : null,
  createdAt: v.created_at,
});

/** Signed links for some files: { path: url }. A file that can't be read is left out. */
async function links(supabase, paths) {
  const want = [...new Set(paths.filter(Boolean))];
  if (!want.length) return {};
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(want, LINK_SECONDS);
  if (error) {
    console.warn("[training] links:", error.message);
    return {};
  }
  return Object.fromEntries((data ?? []).filter((d) => d.signedUrl && !d.error).map((d) => [d.path, d.signedUrl]));
}

/**
 * Every video the signed-in person is shown, in the order an administrator arranged them (a category sits where its
 * first video does): [video]. Empty before the table's migration.
 */
export async function getTrainingVideos() {
  const supabase = await createClient();
  const { data, error } = await supabase.from("training_videos").select(COLS)
    .order("sort_order").order("id").limit(500);
  if (error) {
    // Before 20270510100000_training_videos.sql has run: nothing to show yet.
    if (error.code === "42P01" || error.code === "PGRST205") return [];
    throw error;
  }
  const urls = await links(supabase, (data ?? []).map((v) => v.thumbnail_path));
  // Each category's videos together, where its first one is (as they're shown, and as they're dragged).
  const cats = [...new Set((data ?? []).map((v) => v.category))];
  return cats.flatMap((c) => (data ?? []).filter((v) => v.category === c)).map((v) => shape(v, urls));
}

/** One video with a link to play it, or null (not there, or not theirs to see). */
export async function getTrainingVideo(id) {
  const supabase = await createClient();
  const { data, error } = await supabase.from("training_videos").select(COLS).eq("id", id).maybeSingle();
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205" || error.code === "22P02") return null;
    throw error;
  }
  if (!data) return null;
  const urls = await links(supabase, [data.video_path, data.thumbnail_path]);
  return { ...shape(data, urls), video: urls[data.video_path] ?? null };
}
