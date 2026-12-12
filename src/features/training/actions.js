"use server";

/**
 * Training videos (Sean, Dec 2026): an administrator adds one (its files already uploaded to the 'training' bucket
 * from the browser, too big to pass through here), changes its details, or takes it off with its files.
 */

import { revalidatePath } from "next/cache";
import { currentAppUser, fail, idFrom, logActivity, ok, s } from "@/lib/server/action-helpers";
import { createClient } from "@/lib/supabase/server";

const BUCKET = "training";
const AUDIENCES = ["client", "manager", "agent"];
// A file of ours in the bucket: videos/<uuid>/<name>, thumbs/<uuid>/<name>.
const OWN_PATH = /^(videos|thumbs)\/[0-9a-f-]{36}\/[\w.-]{1,200}$/i;

function readForm(formData) {
  const audiences = formData.getAll("audiences").map(String).filter((a) => AUDIENCES.includes(a));
  const seconds = Number(formData.get("seconds"));
  return {
    title: s(formData, "title") ?? "",
    category: s(formData, "category") ?? "",
    summary: s(formData, "summary"),
    audiences: [...new Set(audiences)],
    video_path: s(formData, "video_path"),
    thumbnail_path: s(formData, "thumbnail_path"),
    seconds: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : null,
    published: formData.get("published") === "on",
  };
}

function problems(v, { needsVideo }) {
  const fe = {};
  if (!v.title) fe.title = "Give it a title.";
  else if (v.title.length > 120) fe.title = "At most 120 characters.";
  if (!v.category) fe.category = "Choose or type a category.";
  else if (v.category.length > 60) fe.category = "At most 60 characters.";
  if (v.summary && v.summary.length > 2000) fe.summary = "At most 2,000 characters.";
  if (!v.audiences.length) fe.audiences = "Choose who it's for.";
  if (needsVideo && !v.video_path) fe.video = "Choose the video file.";
  if (v.video_path && !(OWN_PATH.test(v.video_path) && v.video_path.startsWith("videos/"))) fe.video = "Upload the video again.";
  if (v.thumbnail_path && !(OWN_PATH.test(v.thumbnail_path) && v.thumbnail_path.startsWith("thumbs/"))) fe.thumbnail = "Upload the thumbnail again.";
  return fe;
}

/** Add a video, or (with an id) change one; a new file in place of the old takes the old one off. */
export async function saveTrainingVideo(prevState, formData) {
  const id = idFrom(formData);
  const v = readForm(formData);
  const fieldErrors = problems(v, { needsVideo: !id });
  if (Object.keys(fieldErrors).length) return fail("Check the highlighted fields.", fieldErrors);

  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (me?.role !== "admin") return fail("Only an administrator can add training videos.");

  let before = null;
  if (id) {
    // Every column: stream_path only once 20270512100000_training_streaming.sql has run.
    const { data } = await supabase.from("training_videos").select("*").eq("id", id).maybeSingle();
    if (!data) return fail("That video isn't there any more.");
    before = data;
  }
  const row = { ...v };
  // Changing details only: the files stay as they are.
  if (id && !row.video_path) delete row.video_path;
  if (id && !row.thumbnail_path && formData.get("remove_thumbnail") !== "on") delete row.thumbnail_path;
  if (id && !row.seconds) delete row.seconds;

  // A new file: its old stream no longer it (the new one plays as an MP4 until scripts/stream-training.mjs streams it).
  const oldStream = before && row.video_path && before.video_path !== row.video_path && before.stream_path ? before.stream_path : null;
  if (oldStream) row.stream_path = null;

  if (!id) row.sort_order = 2147483000;
  const { data, error } = id
    ? await supabase.from("training_videos").update(row).eq("id", id).select("id").maybeSingle()
    : await supabase.from("training_videos").insert(row).select("id").single();
  if (error) return fail(error);
  if (!data) return fail("That video couldn't be saved.");
  // A new one goes at the end of its category; one moved to another category, too.
  if (!id || before.category !== v.category) await placeAtEndOfCategory(supabase, data.id, v.category);

  // Files replaced: the old ones off the bucket.
  const gone = before ? [row.video_path && before.video_path !== row.video_path ? before.video_path : null,
    "thumbnail_path" in row && before.thumbnail_path && before.thumbnail_path !== row.thumbnail_path ? before.thumbnail_path : null].filter(Boolean) : [];
  if (gone.length) await supabase.storage.from(BUCKET).remove(gone).catch(() => {});
  if (oldStream) await removeStream(supabase, oldStream);

  await logActivity(supabase, id ? "training.update" : "training.create", { entity: "training_video", entityId: data.id, detail: v.title });
  revalidatePath("/training");
  return ok({ id: data.id });
}

/** A stream's files taken off the bucket: everything in its folder (streams/<uuid>/). */
async function removeStream(supabase, streamPath) {
  const folder = String(streamPath ?? "").replace(/\/master\.m3u8$/, "");
  if (!/^streams\/[0-9a-f-]{36}$/.test(folder)) return;
  const { data } = await supabase.storage.from(BUCKET).list(folder, { limit: 1000 });
  const paths = (data ?? []).map((f) => `${folder}/${f.name}`);
  for (let i = 0; i < paths.length; i += 100) await supabase.storage.from(BUCKET).remove(paths.slice(i, i + 100)).catch(() => {});
}

/** A new video moved to just after the last one of its category (a new category: the end of the list). */
async function placeAtEndOfCategory(supabase, id, category) {
  const { data } = await supabase.from("training_videos").select("id, category").order("sort_order").order("id").limit(500);
  const all = (data ?? []).filter((v) => v.id !== id);
  const rest = [...new Set(all.map((v) => v.category))].flatMap((c) => all.filter((v) => v.category === c));
  let at = rest.length;
  for (let i = rest.length - 1; i >= 0; i--) if (rest[i].category === category) { at = i + 1; break; }
  rest.splice(at, 0, { id, category });
  await supabase.rpc("training_reorder", { p_items: rest });
}

/**
 * An administrator's new order, dragged into place: `items` [{ id, category }] first to last, every video. A video
 * dropped in another category moves to it.
 */
export async function reorderTrainingVideos(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, 500)
    .map((i) => ({ id: Number(i?.id), category: String(i?.category ?? "").trim().slice(0, 60) }))
    .filter((i) => Number.isInteger(i.id) && i.id > 0 && i.category);
  if (!list.length) return fail("Nothing to arrange.");
  if (new Set(list.map((i) => i.id)).size !== list.length) return fail("Each video once, please.");
  const supabase = await createClient();
  const { error } = await supabase.rpc("training_reorder", { p_items: list });
  if (error) return fail(error.code === "42501" ? "Only an administrator can arrange the training videos." : error);
  await logActivity(supabase, "training.reorder", { entity: "training_video", detail: `${list.length} videos` });
  revalidatePath("/training");
  return ok();
}

/** Show a video to the people it's for, or hide it (administrators still see it) while it's being got ready. */
export async function setTrainingVideoShown(id, shown) {
  const vid = Number(id);
  if (!Number.isInteger(vid) || vid <= 0) return fail("Missing video.");
  const supabase = await createClient();
  const { data, error } = await supabase.from("training_videos").update({ published: !!shown }).eq("id", vid).select("title");
  if (error) return fail(error);
  if (!data?.length) return fail("Only an administrator can change that.");
  await logActivity(supabase, shown ? "training.show" : "training.hide", { entity: "training_video", entityId: vid, detail: data[0].title });
  revalidatePath("/training");
  return ok({ id: vid, published: !!shown });
}

/** Take a video off, with its files. */
export async function deleteTrainingVideo(formData) {
  const id = idFrom(formData);
  if (!id) return fail("Missing video.");
  const supabase = await createClient();
  const { data: row } = await supabase.from("training_videos").select("*").eq("id", id).maybeSingle();
  const { data, error } = await supabase.from("training_videos").delete().eq("id", id).select("title, video_path, thumbnail_path");
  if (error) return fail(error);
  if (!data?.length) return fail("That video couldn't be removed.");
  const [v] = data;
  await supabase.storage.from(BUCKET).remove([v.video_path, v.thumbnail_path].filter(Boolean)).catch(() => {});
  if (row?.stream_path) await removeStream(supabase, row.stream_path);
  await logActivity(supabase, "training.delete", { entity: "training_video", entityId: id, detail: v.title });
  revalidatePath("/training");
  return ok({ id });
}

/** Files uploaded for a video that was then not saved: taken off again (an administrator's own uploads only). */
export async function discardTrainingUploads(paths) {
  const own = (Array.isArray(paths) ? paths : []).map(String).filter((p) => OWN_PATH.test(p)).slice(0, 4);
  if (!own.length) return ok();
  const supabase = await createClient();
  const me = await currentAppUser(supabase);
  if (me?.role !== "admin") return ok();
  // Only ones no video uses.
  const { data } = await supabase.from("training_videos").select("video_path, thumbnail_path")
    .or(own.map((p) => `video_path.eq.${p},thumbnail_path.eq.${p}`).join(","));
  const used = new Set((data ?? []).flatMap((r) => [r.video_path, r.thumbnail_path]));
  const loose = own.filter((p) => !used.has(p));
  if (loose.length) await supabase.storage.from(BUCKET).remove(loose).catch(() => {});
  return ok();
}
