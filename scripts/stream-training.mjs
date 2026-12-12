/**
 * Gets the training videos already in Lighthouse ready to stream (Dec 2026): each one without a stream yet made into
 * HLS (480p, 720p and 1080p in 4-second pieces, uploaded beside it in the 'training' bucket), and each heavy thumbnail
 * (a PNG, or over 200 KB) swapped for a light WebP. Run it after videos are added in Training, which plays their MP4
 * until then. Needs 20270512100000_training_streaming.sql to have run, and ffmpeg.
 *
 *   node scripts/stream-training.mjs --dry-run     # say what it would do
 *   node scripts/stream-training.mjs --confirm     # do it
 *   node scripts/stream-training.mjs --confirm --again   # remake every stream too
 *
 * Point it at a database with .env.local, or override:
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/stream-training.mjs --confirm
 */
import { createClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { BUCKET, haveFfmpeg, lightThumbnail, removeStream, supabaseKeys, tempFile, uploadStream } from "./training-media.mjs";

const args = process.argv.slice(2);
const confirm = args.includes("--confirm");
const again = args.includes("--again");
if (!confirm && !args.includes("--dry-run")) {
  console.error("Usage: node scripts/stream-training.mjs --dry-run | --confirm [--again]");
  process.exit(1);
}
if (!haveFfmpeg()) {
  console.error("Needs ffmpeg and ffprobe (sudo apt install ffmpeg).");
  process.exit(1);
}
const { url, key } = supabaseKeys();
if (!url || !key) {
  console.error("No Supabase URL or service key. Set them in .env.local, or SUPABASE_URL and SUPABASE_SERVICE_KEY.");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false } });
console.log(`Database: ${new URL(url).host}`);
const { data: videos, error } = await db.from("training_videos").select("id, title, category, video_path, thumbnail_path, stream_path")
  .order("sort_order").order("id");
if (error) {
  console.error(`Couldn't read training_videos (has 20270512100000_training_streaming.sql run?): ${error.message}`);
  process.exit(1);
}

const LIGHT_BYTES = 200 * 1024;
const download = async (path) => {
  const { data, error: e } = await db.storage.from(BUCKET).download(path);
  if (e) throw new Error(`${path}: ${e.message}`);
  return Buffer.from(await data.arrayBuffer());
};

let streamed = 0;
let lightened = 0;
for (const v of videos ?? []) {
  const name = `${v.category} / ${v.title}`;
  try {
    if (!v.stream_path || again) {
      if (!confirm) console.log(`+ would stream: ${name}`);
      else {
        const src = tempFile(await download(v.video_path), "video" + (v.video_path.match(/\.\w+$/)?.[0] ?? ".mp4"));
        let path;
        try {
          path = await uploadStream(db, src.file);
        } finally {
          src.done();
        }
        const { error: e } = await db.from("training_videos").update({ stream_path: path }).eq("id", v.id);
        if (e) {
          await removeStream(db, path);
          throw new Error(e.message);
        }
        if (v.stream_path) await removeStream(db, v.stream_path);
        streamed++;
        console.log(`+ streamed: ${name}`);
      }
    } else console.log(`= streams already: ${name}`);

    if (v.thumbnail_path && !v.thumbnail_path.endsWith(".webp")) {
      const bytes = await download(v.thumbnail_path);
      if (bytes.length > LIGHT_BYTES || v.thumbnail_path.endsWith(".png")) {
        if (!confirm) console.log(`+ would lighten the thumbnail (${Math.round(bytes.length / 1024)} KB): ${name}`);
        else {
          const src = tempFile(bytes, "thumb" + (v.thumbnail_path.match(/\.\w+$/)?.[0] ?? ".png"));
          let webp;
          try {
            webp = lightThumbnail(src.file);
          } finally {
            src.done();
          }
          const base = v.thumbnail_path.split("/").pop().replace(/\.\w+$/, "") || "thumbnail";
          const path = `thumbs/${randomUUID()}/${base}.webp`;
          const { error: up } = await db.storage.from(BUCKET).upload(path, webp, { contentType: "image/webp", upsert: false, cacheControl: "31536000" });
          if (up) throw new Error(`thumbnail: ${up.message}`);
          const { error: e } = await db.from("training_videos").update({ thumbnail_path: path }).eq("id", v.id);
          if (e) {
            await db.storage.from(BUCKET).remove([path]).catch(() => {});
            throw new Error(e.message);
          }
          await db.storage.from(BUCKET).remove([v.thumbnail_path]).catch(() => {});
          lightened++;
          console.log(`+ thumbnail ${Math.round(bytes.length / 1024)} KB -> ${Math.round(webp.length / 1024)} KB: ${name}`);
        }
      }
    }
  } catch (err) {
    console.error(`! ${name}: ${err.message}`);
    process.exitCode = 1;
  }
}
console.log(confirm ? `Done: ${streamed} streamed, ${lightened} thumbnails lightened.` : "Dry run: nothing changed. Run with --confirm to do it.");
