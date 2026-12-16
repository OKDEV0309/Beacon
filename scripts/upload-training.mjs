#!/usr/bin/env node
/**
 * Puts a folder of training videos into Lighthouse's Training (Sean, Dec 2026): each video and its thumbnail
 * uploaded to the private 'training' bucket and listed in training_videos. Needs
 * 20270510100000_training_videos.sql to have run. A video already there (same title and category) is left alone,
 * so running it again only adds what's new; with --replace (Dec 2026: the videos remade) it gets the new video,
 * thumbnail, summary, audiences and length in place, keeping its order and whether it's shown, and its old files go.
 * Each video is also made into a stream (HLS: 480p, 720p and 1080p pieces) and its thumbnail into a light WebP, so
 * needs ffmpeg, and 20270512100000_training_streaming.sql to have run.
 *
 *   node scripts/upload-training.mjs <folder> --dry-run     # say what it would do
 *   node scripts/upload-training.mjs <folder> --confirm     # do it
 *   node scripts/upload-training.mjs <folder> --confirm --replace   # and put new files in place of those already there
 *
 * The folder holds manifest.json: [{ title, category, summary, audiences: ["client"], video, thumbnail, seconds,
 * published }], `video` and `thumbnail` being file names in the folder, in the order they're to be shown (after any
 * already there; an administrator can drag them into another order in Training).
 *
 * Point it at a database with .env.local, or override:
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/upload-training.mjs <folder> --confirm
 */
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { BUCKET, haveFfmpeg, lightThumbnail, removeStream, supabaseKeys, uploadStream } from "./training-media.mjs";

const MAX_BYTES = 50 * 1024 * 1024;
const TYPES = { ".mp4": "video/mp4", ".webm": "video/webm", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const AUDIENCES = ["client", "manager", "agent"];

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
const confirm = args.includes("--confirm");
const replace = args.includes("--replace");
if (!folder || (!confirm && !args.includes("--dry-run"))) {
  console.error("Usage: node scripts/upload-training.mjs <folder> --dry-run | --confirm [--replace]");
  process.exit(1);
}

if (!haveFfmpeg()) {
  console.error("Needs ffmpeg and ffprobe (sudo apt install ffmpeg): each video is made ready to stream as it's added.");
  process.exit(1);
}
const { url: URL_, key: KEY } = supabaseKeys();
if (!URL_ || !KEY) {
  console.error("No Supabase URL or service key. Set them in .env.local, or SUPABASE_URL and SUPABASE_SERVICE_KEY.");
  process.exit(1);
}

const dir = resolve(folder);
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const typeOf = (name) => TYPES[String(name).toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? ""];
const safe = (name) => basename(String(name)).normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").slice(-120);

// Every entry checked before anything is uploaded.
const problems = [];
for (const [i, v] of manifest.entries()) {
  const at = `#${i + 1} ${v.title ?? "(no title)"}`;
  if (!v.title || !v.category) problems.push(`${at}: needs a title and a category`);
  if (!(v.audiences ?? []).length || v.audiences.some((a) => !AUDIENCES.includes(a))) problems.push(`${at}: audiences must be client, manager or agent`);
  for (const [key, kind] of [["video", "video"], ["thumbnail", "image"]]) {
    if (!v[key]) { if (key === "video") problems.push(`${at}: no video file`); continue; }
    const file = join(dir, v[key]);
    if (!existsSync(file)) problems.push(`${at}: ${v[key]} isn't in the folder`);
    else if (statSync(file).size > MAX_BYTES) problems.push(`${at}: ${v[key]} is over 50 MB`);
    if (!typeOf(v[key])?.startsWith(kind)) problems.push(`${at}: ${v[key]} isn't a ${kind === "video" ? "MP4 or WebM video" : "PNG, JPEG or WebP picture"}`);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}

const db = createClient(URL_, KEY, { auth: { persistSession: false } });
console.log(`Database: ${new URL(URL_).host}`);
const { data: existing, error: readError } = await db.from("training_videos")
  .select("id, title, category, sort_order, video_path, thumbnail_path, stream_path");
if (readError) {
  console.error(`Couldn't read training_videos (has 20270510100000_training_videos.sql run?): ${readError.message}`);
  process.exit(1);
}
const have = new Map((existing ?? []).map((r) => [`${r.category}\u0000${r.title}`, r]));

let added = 0;
let replaced = 0;
let place = Math.max(0, ...(existing ?? []).map((r) => r.sort_order ?? 0));
for (const v of manifest) {
  const old = have.get(`${v.category}\u0000${v.title}`);
  if (old && !replace) {
    console.log(`= already there: ${v.category} / ${v.title}`);
    continue;
  }
  if (!confirm) {
    console.log(`${old ? "~ would replace" : "+ would add"}: ${v.category} / ${v.title}`);
    continue;
  }
  const put = async (name, folderName, bytes = readFileSync(join(dir, name)), contentType = typeOf(name)) => {
    const path = `${folderName}/${randomUUID()}/${safe(name)}`;
    const { error } = await db.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: false, cacheControl: "31536000" });
    if (error) throw new Error(`${name}: ${error.message}`);
    return path;
  };
  const uploaded = [];
  let stream_path = null;
  try {
    const video_path = await put(v.video, "videos");
    uploaded.push(video_path);
    // The thumbnail as a light WebP; the video in pieces to stream (the MP4 kept to fall back on).
    const thumbnail_path = v.thumbnail
      ? await put(v.thumbnail.replace(/\.\w+$/, ".webp"), "thumbs", lightThumbnail(join(dir, v.thumbnail)), "image/webp")
      : null;
    if (thumbnail_path) uploaded.push(thumbnail_path);
    stream_path = await uploadStream(db, join(dir, v.video));
    const fields = { summary: v.summary ?? null, audiences: v.audiences, seconds: v.seconds ? Math.round(v.seconds) : null,
      video_path, thumbnail_path, stream_path };
    if (old) {
      // In its place (Dec 2026): the new files on the same row, its order and whether it's shown kept; the old files gone.
      const { error } = await db.from("training_videos").update(fields).eq("id", old.id);
      if (error) throw new Error(error.message);
      const gone = [old.video_path, old.thumbnail_path].filter(Boolean);
      if (gone.length) await db.storage.from(BUCKET).remove(gone).catch(() => {});
      if (old.stream_path) await removeStream(db, old.stream_path).catch(() => {});
      replaced++;
      console.log(`~ replaced: ${v.category} / ${v.title}`);
    } else {
      const { error } = await db.from("training_videos").insert({
        title: v.title, category: v.category, sort_order: (place += 10), published: v.published !== false, ...fields,
      });
      if (error) throw new Error(error.message);
      added++;
      console.log(`+ added: ${v.category} / ${v.title}`);
    }
  } catch (err) {
    if (uploaded.length) await db.storage.from(BUCKET).remove(uploaded).catch(() => {});
    if (stream_path) await removeStream(db, stream_path);
    console.error(`! ${v.title}: ${err.message}`);
    process.exitCode = 1;
  }
}
console.log(confirm ? `Done: ${added} added${replace ? `, ${replaced} replaced` : ""}.`
  : `Dry run: nothing changed. Run with --confirm to ${replace ? "add and replace" : "add"} them.`);
