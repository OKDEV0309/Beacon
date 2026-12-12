"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Film, ImageIcon, Pencil, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field } from "@/components/ui/field";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/supabase/config";
import { reach, REACH_ERROR } from "@/lib/reach";
import { discardTrainingUploads, saveTrainingVideo } from "@/features/training/actions";
import { clockOf } from "@/features/training/format";

const BUCKET = "training";
const MAX_MB = 50;
const AUDIENCES = [["client", "Clients"], ["manager", "Managers"], ["agent", "Agents"]];
const VIDEO_TYPES = ["video/mp4", "video/webm"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

// A file's name as kept in storage: letters, digits, dots, dashes and underscores.
const safe = (name) => String(name).normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/-+/g, "-").slice(-120) || "file";
const sizeOf = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** A canvas as a light picture file: WebP where the browser can make one, else JPEG. */
function canvasPicture(canvas, name) {
  const as = (type, q) => new Promise((ok) => canvas.toBlob(ok, type, q));
  return as("image/webp", 0.82).then((b) => (b?.type === "image/webp" ? b : as("image/jpeg", 0.86)))
    .then((b) => (b ? new File([b], `${name}.${b.type === "image/webp" ? "webp" : "jpg"}`, { type: b.type }) : null));
}

/**
 * A chosen thumbnail made light for the list and the player (Dec 2026: half-MB PNGs made Training slow): at most 1280
 * wide, as WebP (or JPEG), unless it's already smaller as it is.
 */
async function lightPicture(file) {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / bitmap.width);
    const c = document.createElement("canvas");
    c.width = Math.round(bitmap.width * scale);
    c.height = Math.round(bitmap.height * scale);
    c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
    bitmap.close?.();
    const out = await canvasPicture(c, (file.name.replace(/\.[^.]+$/, "") || "thumbnail").slice(0, 80));
    return out && out.size < file.size ? out : file;
  } catch {
    return file;
  }
}

/**
 * A video file's length in seconds, and a still from it as a JPEG (a little way in, past any fade from black), both
 * read by the browser (the still as WebP, or JPEG): { seconds, frame } (null where it can't tell).
 */
function readVideo(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let seconds = null;
    const done = (frame) => { URL.revokeObjectURL(url); resolve({ seconds, frame }); };
    v.preload = "auto";
    v.muted = true;
    v.playsInline = true;
    v.onloadedmetadata = () => {
      seconds = Number.isFinite(v.duration) ? Math.round(v.duration) : null;
      v.currentTime = Math.min(Math.max(1, (v.duration || 0) * 0.15), 8);
    };
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 1280;
        c.height = Math.round(1280 * ((v.videoHeight || 720) / (v.videoWidth || 1280)));
        c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
        canvasPicture(c, "frame").then(done, () => done(null));
      } catch {
        done(null);
      }
    };
    v.onerror = () => done(null);
    setTimeout(() => done(null), 15000);
    v.src = url;
  });
}

/** A file to the 'training' bucket with its progress (0 to 1) told as it goes; its path. */
async function upload(file, folder, onProgress) {
  const path = `${folder}/${crypto.randomUUID()}/${safe(file.name)}`;
  const { data } = await createClient().auth.getSession();
  const token = data?.session?.access_token;
  if (!token) throw new Error("Your sign-in has ended: sign in again, then add the video.");
  await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${SUPABASE_URL}/storage/v1/object/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.setRequestHeader("apikey", SUPABASE_ANON_KEY);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.setRequestHeader("cache-control", "max-age=3600");
    xhr.setRequestHeader("Content-Type", file.type);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let message = `upload failed (${xhr.status})`;
      try { message = JSON.parse(xhr.responseText).message || message; } catch { /* the status will do */ }
      reject(new Error(`${file.name}: ${message}`));
    };
    xhr.onerror = () => reject(new Error(`${file.name}: ${REACH_ERROR}`));
    xhr.send(file);
  });
  return path;
}

/**
 * Add a training video, or change one (`video`): its details, who it's for, whether it's shown yet, and its files.
 * The files go straight to the private 'training' bucket from here (a video is too big to pass through the server),
 * with their progress shown, then the details are saved. With no thumbnail chosen, a still from the video is used.
 *
 *   categories  the ones already used, offered as the category is typed
 *   compact     the Edit button as an icon (on a video's tile)
 */
export default function TrainingVideoForm({ video = null, categories = [], compact = false }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null); // { label, progress }
  const [errors, setErrors] = useState({});
  const [videoFile, setVideoFile] = useState(null); // { file, seconds, frame, frameUrl }
  const [thumbFile, setThumbFile] = useState(null); // { file, url }
  const [removeThumb, setRemoveThumb] = useState(false);
  const form = useRef(null);
  const editing = Boolean(video);

  // Previews' object URLs let go of when they're replaced or the form closes.
  useEffect(() => () => videoFile?.frameUrl && URL.revokeObjectURL(videoFile.frameUrl), [videoFile]);
  useEffect(() => () => thumbFile?.url && URL.revokeObjectURL(thumbFile.url), [thumbFile]);

  const reset = () => {
    setErrors({});
    setVideoFile(null);
    setThumbFile(null);
    setRemoveThumb(false);
  };
  const openForm = () => { reset(); setOpen(true); };

  const chooseVideo = async (e) => {
    const file = e.target.files?.[0];
    setErrors((x) => ({ ...x, video: undefined }));
    if (!file) return setVideoFile(null);
    if (!VIDEO_TYPES.includes(file.type)) { e.target.value = ""; setVideoFile(null); return setErrors((x) => ({ ...x, video: "An MP4 or WebM video, please." })); }
    if (file.size > MAX_MB * 1024 * 1024) { e.target.value = ""; setVideoFile(null); return setErrors((x) => ({ ...x, video: `${sizeOf(file.size)}: ${MAX_MB} MB at most. Export it smaller, then choose it again.` })); }
    setVideoFile({ file, reading: true });
    const { seconds, frame } = await readVideo(file);
    setVideoFile({ file, seconds, frame, frameUrl: frame ? URL.createObjectURL(frame) : null });
  };
  const chooseThumb = (e) => {
    const file = e.target.files?.[0];
    setErrors((x) => ({ ...x, thumbnail: undefined }));
    if (!file) return setThumbFile(null);
    if (!IMAGE_TYPES.includes(file.type)) { e.target.value = ""; setThumbFile(null); return setErrors((x) => ({ ...x, thumbnail: "A PNG, JPEG or WebP picture, please." })); }
    if (file.size > 10 * 1024 * 1024) { e.target.value = ""; setThumbFile(null); return setErrors((x) => ({ ...x, thumbnail: "10 MB at most." })); }
    setThumbFile({ file, url: URL.createObjectURL(file) });
    setRemoveThumb(false);
  };

  // The thumbnail it will have: one chosen, the one it has, or a still from a new video.
  const keepsOld = editing && video.thumbnail && !removeThumb;
  const preview = thumbFile?.url ?? (keepsOld ? video.thumbnail : videoFile?.frameUrl ?? null);
  const previewNote = thumbFile ? "The picture you chose" : keepsOld ? "Its thumbnail now" : videoFile?.frameUrl ? "A still from the video (choose a picture to use your own)" : null;

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(form.current);
    data.delete("video_file");
    data.delete("thumbnail_file");
    if (!editing && !videoFile?.file) return setErrors({ video: "Choose the video file." });
    if (videoFile?.reading) return toast.message("Still reading the video: a moment, then save again.");
    const uploaded = [];
    setErrors({});
    try {
      if (videoFile?.file) {
        setBusy({ label: "Uploading the video", progress: 0 });
        const path = await upload(videoFile.file, "videos", (p) => setBusy({ label: "Uploading the video", progress: p }));
        uploaded.push(path);
        data.set("video_path", path);
        if (videoFile.seconds) data.set("seconds", String(videoFile.seconds));
      }
      const thumb = thumbFile?.file ? await lightPicture(thumbFile.file) : (!keepsOld && videoFile?.frame ? videoFile.frame : null);
      if (thumb) {
        setBusy({ label: "Uploading the thumbnail", progress: 0 });
        const path = await upload(thumb, "thumbs", (p) => setBusy({ label: "Uploading the thumbnail", progress: p }));
        uploaded.push(path);
        data.set("thumbnail_path", path);
      } else if (removeThumb) data.set("remove_thumbnail", "on");
      setBusy({ label: "Saving", progress: null });
      const result = await reach(() => saveTrainingVideo(null, data));
      if (!result.ok) {
        setErrors(result.fieldErrors ?? {});
        toast.error(result.error);
        if (uploaded.length) discardTrainingUploads(uploaded).catch(() => {});
        return;
      }
      toast.success(editing ? "Video updated" : data.get("published") === "on" ? "Video added to Training" : "Video added, hidden for now");
      setOpen(false);
      reset();
      router.refresh();
    } catch (err) {
      toast.error(err.message);
      if (uploaded.length) discardTrainingUploads(uploaded).catch(() => {});
    } finally {
      setBusy(null);
    }
  };

  const pct = busy?.progress != null ? Math.round(busy.progress * 100) : null;

  return (
    <>
      {editing ? (
        compact ? (
          <Button type="button" size="icon" variant="ghost" className="size-8" onClick={openForm} aria-label={`Edit ${video.title}`} title="Edit" data-training-edit={video.id}>
            <Pencil />
          </Button>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={openForm} data-training-edit={video.id}><Pencil /> Edit</Button>
        )
      ) : (
        <Button type="button" onClick={openForm} data-training-add>
          <Plus /> Add video
        </Button>
      )}
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-2xl" onInteractOutside={(e) => busy && e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{editing ? "Edit training video" : "Add a training video"}</DialogTitle>
            <DialogDescription>
              Shown in Training to the roles it&apos;s for. A new video goes at the end of its category; drag it into place afterwards.
            </DialogDescription>
          </DialogHeader>
          <form ref={form} onSubmit={submit} className="flex flex-col gap-4" data-training-form noValidate>
            {editing ? <input type="hidden" name="id" value={video.id} /> : null}
            <Field label="Title" error={errors.title} required>
              <Input name="title" defaultValue={video?.title ?? ""} maxLength={120} placeholder="What the video shows" autoFocus={!editing} data-training-title />
            </Field>
            <Field label="Category" error={errors.category} required hint="Pick one already used, or type a new one.">
              <Input name="category" defaultValue={video?.category ?? ""} maxLength={60} list="training-categories" placeholder="Category" autoComplete="off" data-training-category />
            </Field>
            <datalist id="training-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
            <Field label="Summary" error={errors.summary} hint="A line or two on what it covers, shown under the video.">
              <Textarea name="summary" rows={3} maxLength={2000} defaultValue={video?.summary ?? ""} data-training-summary />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Who it&apos;s for</legend>
                <div className="flex flex-wrap gap-4 pt-1">
                  {AUDIENCES.map(([k, label]) => (
                    <label key={k} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" name="audiences" value={k} defaultChecked={video ? video.audiences.includes(k) : k !== "agent"}
                        className="size-4 accent-[var(--primary)]" data-training-audience={k} />
                      {label}
                    </label>
                  ))}
                </div>
                {errors.audiences ? <p className="text-xs text-destructive">{errors.audiences}</p> : <p className="text-xs text-muted-foreground">Administrators see every video.</p>}
              </fieldset>
              <fieldset className="space-y-1.5">
                <legend className="text-sm font-medium">Shown</legend>
                <label className="flex items-center gap-2 pt-1 text-sm">
                  <input type="checkbox" name="published" defaultChecked={video ? video.published : true} className="size-4 accent-[var(--primary)]" data-training-published />
                  Show it in Training now
                </label>
                <p className="text-xs text-muted-foreground">Unticked, it stays hidden (only administrators see it) until you show it.</p>
              </fieldset>
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_15rem]">
              <div className="flex flex-col gap-4">
                <Field label={editing ? "Replace the video" : "Video file"} error={errors.video} required={!editing}
                  hint={videoFile?.file
                    ? `${videoFile.file.name} · ${sizeOf(videoFile.file.size)}${videoFile.seconds ? ` · ${clockOf(videoFile.seconds)}` : videoFile.reading ? " · reading…" : ""}`
                    : `MP4 or WebM, ${MAX_MB} MB at most.${editing && video.seconds ? ` Now: ${clockOf(video.seconds)}.` : ""}`}>
                  <Input name="video_file" type="file" accept={VIDEO_TYPES.join(",")} onChange={chooseVideo} disabled={Boolean(busy)} data-training-video-file />
                </Field>
                <Field label={editing && video.thumbnailPath ? "Replace the thumbnail" : "Thumbnail"} error={errors.thumbnail}
                  hint="PNG, JPEG or WebP; 16:9 works best, such as 1280 × 720. None chosen: a still from the video.">
                  <Input name="thumbnail_file" type="file" accept={IMAGE_TYPES.join(",")} onChange={chooseThumb} disabled={Boolean(busy)} data-training-thumb-file />
                </Field>
                {editing && video.thumbnailPath && !thumbFile ? (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={removeThumb} onChange={(e) => setRemoveThumb(e.target.checked)} className="size-4 accent-[var(--primary)]" data-training-remove-thumb />
                    {videoFile?.frame ? "Use a still from the new video instead" : "Take the thumbnail off"}
                  </label>
                ) : null}
              </div>
              <figure className="space-y-1.5">
                <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg border border-[var(--panel-border)] bg-muted" data-training-thumb-preview>
                  {preview
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={preview} alt="" className="size-full object-cover" />
                    : videoFile?.reading ? <Film className="size-7 animate-pulse text-muted-foreground" aria-hidden /> : <ImageIcon className="size-7 text-muted-foreground" aria-hidden />}
                </div>
                <figcaption className="text-xs text-muted-foreground">{previewNote ?? "The thumbnail shows here."}</figcaption>
              </figure>
            </div>

            {busy ? (
              <div className="space-y-1.5" role="status" aria-live="polite" data-training-progress>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{busy.label}…</span>
                  {pct != null ? <span className="tabular-nums">{pct}%</span> : null}
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div className={pct == null ? "h-full w-1/3 animate-pulse rounded-full bg-primary" : "h-full rounded-full bg-primary transition-[width]"} style={pct == null ? undefined : { width: `${pct}%` }} />
                </div>
              </div>
            ) : null}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={Boolean(busy)}>Cancel</Button>
              <Button type="submit" disabled={Boolean(busy)} data-training-save>{busy ? `${busy.label}…` : editing ? "Save changes" : "Add video"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
