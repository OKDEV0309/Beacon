/**
 * Shared by scripts/upload-training.mjs and scripts/stream-training.mjs: a training video made into an HLS stream
 * (short pieces at 480p, 720p and 1080p, so the player starts at once and picks what the connection takes) and a
 * thumbnail made light (a WebP of at most 1280 wide, tens of KB in place of a half-MB PNG). Needs ffmpeg and ffprobe.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const BUCKET = "training";

// The sizes made, largest first; one taller than the video isn't (a smaller video: its own height, once).
const LADDER = [
  { name: "1080", height: 1080, maxrate: "2500k", audio: "128k" },
  { name: "720", height: 720, maxrate: "1200k", audio: "96k" },
  { name: "480", height: 480, maxrate: "600k", audio: "64k" },
];
const PIECE_SECONDS = 4;

/** Whether ffmpeg and ffprobe are there. */
export function haveFfmpeg() {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** A video's height, frame rate and whether it has sound. */
function probe(file) {
  const out = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", file], { encoding: "utf8" }));
  const video = out.streams.find((s) => s.codec_type === "video");
  if (!video) throw new Error("no picture in the video");
  const [n, d] = String(video.avg_frame_rate || video.r_frame_rate || "30/1").split("/").map(Number);
  const fps = n && d ? n / d : 30;
  return { height: Number(video.height) || 1080, fps: fps > 0 && fps < 121 ? fps : 30, sound: out.streams.some((s) => s.codec_type === "audio") };
}

/** The stream's files for a video file, in a new folder: { dir, files: [name] }. Remove dir when done. */
export function makeStream(videoFile) {
  const { height, fps, sound } = probe(videoFile);
  let rungs = LADDER.filter((r) => r.height <= height);
  if (!rungs.length) rungs = [{ ...LADDER.at(-1), name: String(height - (height % 2)), height: height - (height % 2) }];
  const dir = mkdtempSync(join(tmpdir(), "training-stream-"));
  // A key frame every 2 seconds at the same moments in every size, so the player can switch between pieces.
  const gop = String(Math.max(1, Math.round(fps * 2)));
  const split = `[0:v]split=${rungs.length}${rungs.map((_, i) => `[s${i}]`).join("")};` +
    rungs.map((r, i) => `[s${i}]scale=-2:${r.height}[v${i}]`).join(";");
  const args = ["-y", "-loglevel", "error", "-i", videoFile, "-filter_complex", split];
  rungs.forEach((_, i) => { args.push("-map", `[v${i}]`); if (sound) args.push("-map", "0:a:0"); });
  args.push("-c:v", "libx264", "-preset", "medium", "-profile:v", "high", "-pix_fmt", "yuv420p", "-crf", "23",
    "-g", gop, "-keyint_min", gop, "-sc_threshold", "0");
  rungs.forEach((r, i) => args.push(`-maxrate:v:${i}`, r.maxrate, `-bufsize:v:${i}`, `${parseInt(r.maxrate, 10) * 2}k`));
  if (sound) {
    args.push("-c:a", "aac", "-ac", "2", "-ar", "48000");
    rungs.forEach((r, i) => args.push(`-b:a:${i}`, r.audio));
  }
  args.push("-f", "hls", "-hls_time", String(PIECE_SECONDS), "-hls_playlist_type", "vod", "-hls_flags", "independent_segments",
    "-hls_segment_filename", join(dir, "%v_%03d.ts"), "-master_pl_name", "master.m3u8",
    "-var_stream_map", rungs.map((r, i) => `v:${i}${sound ? `,a:${i}` : ""},name:${r.name}`).join(" "), join(dir, "%v.m3u8"));
  try {
    execFileSync("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw new Error(`ffmpeg: ${String(err.stderr || err.message).trim().split("\n").slice(-3).join(" ")}`);
  }
  if (!existsSync(join(dir, "master.m3u8"))) throw new Error("ffmpeg made no stream");
  return { dir, files: readdirSync(dir).sort() };
}

/** A thumbnail made light: a WebP at most 1280 wide, as a Buffer. */
export function lightThumbnail(imageFile) {
  const dir = mkdtempSync(join(tmpdir(), "training-thumb-"));
  try {
    const out = join(dir, "thumb.webp");
    execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", imageFile, "-vf", "scale='min(1280,iw)':-2", "-frames:v", "1",
      "-c:v", "libwebp", "-quality", "82", out], { stdio: ["ignore", "ignore", "pipe"] });
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Some bytes to a file in a new temporary folder (for ffmpeg): { file, done() }. */
export function tempFile(bytes, name) {
  const dir = mkdtempSync(join(tmpdir(), "training-file-"));
  const file = join(dir, name);
  writeFileSync(file, bytes);
  return { file, done: () => rmSync(dir, { recursive: true, force: true }) };
}

const TYPE = (name) => (name.endsWith(".m3u8") ? "application/vnd.apple.mpegurl" : "video/mp2t");

/**
 * A video file's stream made and uploaded: streams/<uuid>/master.m3u8 and the rest beside it. Returns the master's
 * path; on a failure, whatever was uploaded is taken off again.
 */
export async function uploadStream(db, videoFile) {
  const { dir, files } = makeStream(videoFile);
  const folder = `streams/${randomUUID()}`;
  const done = [];
  try {
    // The pieces first, the lists last: a list never names a piece that isn't there.
    const order = [...files.filter((f) => f.endsWith(".ts")), ...files.filter((f) => f.endsWith(".m3u8") && f !== "master.m3u8"), "master.m3u8"];
    for (const name of order) {
      const path = `${folder}/${name}`;
      const { error } = await db.storage.from(BUCKET).upload(path, readFileSync(join(dir, name)),
        { contentType: TYPE(name), upsert: false, cacheControl: "31536000" });
      if (error) throw new Error(`${name}: ${error.message}`);
      done.push(path);
    }
    return `${folder}/master.m3u8`;
  } catch (err) {
    for (let i = 0; i < done.length; i += 100) await db.storage.from(BUCKET).remove(done.slice(i, i + 100)).catch(() => {});
    throw err;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A stream's files taken off: everything in the master's folder. */
export async function removeStream(db, streamPath) {
  const folder = String(streamPath ?? "").replace(/\/master\.m3u8$/, "");
  if (!/^streams\/[0-9a-f-]{36}$/.test(folder)) return;
  const { data } = await db.storage.from(BUCKET).list(folder, { limit: 1000 });
  const paths = (data ?? []).map((f) => `${folder}/${f.name}`);
  for (let i = 0; i < paths.length; i += 100) await db.storage.from(BUCKET).remove(paths.slice(i, i + 100)).catch(() => {});
}

/** The Supabase URL and service key: from the environment, else .env.local. */
export function supabaseKeys() {
  const env = {};
  const local = new URL("../.env.local", import.meta.url);
  if (existsSync(local)) {
    for (const line of readFileSync(local, "utf8").split("\n")) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
  return { url: process.env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY };
}
