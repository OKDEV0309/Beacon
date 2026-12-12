import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { BUCKET, trainingLinks } from "@/features/training/links";

export const dynamic = "force-dynamic";

const NOT_HERE = () => new NextResponse("Not found", { status: 404, headers: { "cache-control": "no-store" } });

/**
 * A training video's stream lists (HLS, Dec 2026): master.m3u8 naming each size's list, which are served from here
 * too, and each size's list naming its pieces, which go out as signed links straight to the private bucket (the
 * pieces themselves never pass through the app). The person must be one the video is shown to: the database decides,
 * as it does for the video's other files.
 */
export async function GET(request, { params }) {
  const { id, file } = await params;
  if (!/^[1-9]\d{0,17}$/.test(id) || !/^[\w-]{1,40}\.m3u8$/.test(file)) return NOT_HERE();
  const supabase = await createClient();
  const { data: video, error } = await supabase.from("training_videos").select("stream_path").eq("id", id).maybeSingle();
  if (error || !video?.stream_path) return NOT_HERE();
  const folder = video.stream_path.replace(/master\.m3u8$/, "");

  const { data: blob, error: readError } = await supabase.storage.from(BUCKET).download(folder + file);
  if (readError || !blob) return NOT_HERE();
  const lines = (await blob.text()).split(/\r?\n/);

  // Each piece named in the list, signed; another list (in the master) left as it is, to be fetched from here.
  const pieces = lines.filter((l) => l && !l.startsWith("#") && !l.endsWith(".m3u8"));
  if (pieces.some((p) => !/^[\w-]{1,60}\.ts$/.test(p))) return NOT_HERE();
  const urls = pieces.length ? await trainingLinks(supabase, pieces.map((p) => folder + p)) : {};
  if (pieces.some((p) => !urls[folder + p])) {
    return new NextResponse("The video couldn't be got ready. Try again.", { status: 502, headers: { "cache-control": "no-store" } });
  }
  const body = lines.map((l) => (l && !l.startsWith("#") && !l.endsWith(".m3u8") ? urls[folder + l] : l)).join("\n");
  return new NextResponse(body, {
    headers: {
      "content-type": "application/vnd.apple.mpegurl",
      // The links in it last hours; kept a while so going back to a video doesn't ask again.
      "cache-control": "private, max-age=900",
    },
  });
}
