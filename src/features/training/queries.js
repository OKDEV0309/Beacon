import "server-only";

/**
 * Training (Sean, Dec 2026): the how-to videos the signed-in person is shown (the database decides: the ones for
 * their role; every one for an administrator), with short-lived links to their files in the private 'training' bucket.
 */

import { createClient } from "@/lib/supabase/server";
import { trainingLinks } from "./links";

const COLS = "id, title, category, summary, audiences, video_path, thumbnail_path, stream_path, seconds, sort_order, published, created_at";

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
  // Streamed (HLS) once scripts/stream-training.mjs has made its pieces; the MP4 meanwhile, and to fall back on.
  stream: v.stream_path ? `/api/training/${v.id}/stream/master.m3u8` : null,
});

const links = (supabase, paths) => trainingLinks(supabase, paths);

/** The videos asked for, with every column (before 20270512100000_training_streaming.sql: without stream_path). */
async function read(supabase, narrow) {
  const r = await narrow(supabase.from("training_videos").select(COLS));
  return r.error?.code === "42703" ? narrow(supabase.from("training_videos").select(COLS.replace(", stream_path", ""))) : r;
}

/**
 * Every video the signed-in person is shown, in the order an administrator arranged them (a category sits where its
 * first video does): [video]. Empty before the table's migration.
 */
export async function getTrainingVideos() {
  const supabase = await createClient();
  const { data, error } = await read(supabase, (q) => q.order("sort_order").order("id").limit(500));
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
  const { data, error } = await read(supabase, (q) => q.eq("id", id).maybeSingle());
  if (error) {
    if (error.code === "42P01" || error.code === "PGRST205" || error.code === "22P02") return null;
    throw error;
  }
  if (!data) return null;
  const urls = await links(supabase, [data.video_path, data.thumbnail_path]);
  return { ...shape(data, urls), video: urls[data.video_path] ?? null };
}
